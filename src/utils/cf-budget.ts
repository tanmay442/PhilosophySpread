/**
 * Free-tier runtime guardrails for Cloudflare Workers + D1.
 *
 * Cloudflare Workers Free enforces hard caps (100k req/day, 5M D1 rows_read/day,
 * 100k D1 rows_written/day). This module adds an earlier application-level
 * circuit breaker + per-IP search rate limiter so runaway traffic or bots trip
 * cleanly into 429/503 responses before approaching platform ceilings, while
 * cached edge responses and static assets keep serving.
 */

export interface BudgetEnvLike {
  FREE_TIER_GUARD_ENABLED?: string;
  FREE_TIER_GUARD_SHUTOFF?: string;
  D1_ISOLATE_ROW_READ_CAP?: string;
  SEARCH_RATE_LIMIT_PER_MIN?: string;
}

export interface BudgetCheckResult {
  allowed: boolean;
  status: 200 | 429 | 503;
  reason?: string;
  retryAfterSeconds?: number;
}

const DEFAULT_ISOLATE_ROW_READ_CAP = 250_000;
const DEFAULT_SEARCH_RATE_LIMIT_PER_MIN = 30;
const RATE_WINDOW_MS = 60_000;
const MAX_TRACKED_IPS = 2_000;
const QUOTA_COOLDOWN_MS = 15 * 60_000;

interface IsolateBudgetState {
  utcDay: string;
  rowsRead: number;
  trippedUntilMs: number;
  trippedReason: string | null;
  searchHitsByIp: Map<string, { count: number; resetAtMs: number }>;
}

const getUtcDay = (nowMs: number): string => new Date(nowMs).toISOString().slice(0, 10);

export function createBudgetGuard() {
  const state: IsolateBudgetState = {
    utcDay: getUtcDay(Date.now()),
    rowsRead: 0,
    trippedUntilMs: 0,
    trippedReason: null,
    searchHitsByIp: new Map(),
  };

  const rollDayIfNeeded = (nowMs: number): void => {
    const today = getUtcDay(nowMs);
    if (today !== state.utcDay) {
      state.utcDay = today;
      state.rowsRead = 0;
      state.trippedUntilMs = 0;
      state.trippedReason = null;
      state.searchHitsByIp.clear();
    }
  };

  const parsePositiveInt = (raw: string | undefined, fallback: number): number => {
    const parsed = Number(raw);
    return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : fallback;
  };

  const checkD1Budget = (env: BudgetEnvLike | undefined, nowMs = Date.now()): BudgetCheckResult => {
    if (env?.FREE_TIER_GUARD_SHUTOFF === 'true') {
      return {
        allowed: false,
        status: 503,
        reason: 'Service paused by free-tier shutoff switch.',
        retryAfterSeconds: 3600,
      };
    }
    if (env?.FREE_TIER_GUARD_ENABLED === 'false') {
      return { allowed: true, status: 200 };
    }

    rollDayIfNeeded(nowMs);

    if (state.trippedUntilMs > nowMs) {
      const retryAfterSeconds = Math.max(60, Math.ceil((state.trippedUntilMs - nowMs) / 1000));
      return {
        allowed: false,
        status: 503,
        reason: state.trippedReason ?? 'Service temporarily paused to protect free-tier limits.',
        retryAfterSeconds,
      };
    }

    const cap = parsePositiveInt(env?.D1_ISOLATE_ROW_READ_CAP, DEFAULT_ISOLATE_ROW_READ_CAP);
    if (state.rowsRead >= cap) {
      return {
        allowed: false,
        status: 503,
        reason: 'Daily D1 read safety cap reached for this edge instance.',
        retryAfterSeconds: 3600,
      };
    }

    return { allowed: true, status: 200 };
  };

  const checkSearchRateLimit = (
    clientKey: string,
    env: BudgetEnvLike | undefined,
    nowMs = Date.now(),
  ): BudgetCheckResult => {
    if (env?.FREE_TIER_GUARD_ENABLED === 'false') {
      return { allowed: true, status: 200 };
    }

    const limit = parsePositiveInt(env?.SEARCH_RATE_LIMIT_PER_MIN, DEFAULT_SEARCH_RATE_LIMIT_PER_MIN);
    const normalizedKey = clientKey.trim() || 'anonymous';
    const existing = state.searchHitsByIp.get(normalizedKey);

    if (!existing || existing.resetAtMs <= nowMs) {
      if (state.searchHitsByIp.size >= MAX_TRACKED_IPS) {
        // First sweep expired windows; if still above threshold, evict oldest entries down to 75%.
        for (const [key, entry] of state.searchHitsByIp) {
          if (entry.resetAtMs <= nowMs) {
            state.searchHitsByIp.delete(key);
          }
        }
        const targetSize = Math.floor(MAX_TRACKED_IPS * 0.75);
        if (state.searchHitsByIp.size >= MAX_TRACKED_IPS) {
          for (const key of state.searchHitsByIp.keys()) {
            state.searchHitsByIp.delete(key);
            if (state.searchHitsByIp.size <= targetSize) break;
          }
        }
      }
      state.searchHitsByIp.set(normalizedKey, { count: 1, resetAtMs: nowMs + RATE_WINDOW_MS });
      return { allowed: true, status: 200 };
    }

    if (existing.count >= limit) {
      const retryAfterSeconds = Math.max(1, Math.ceil((existing.resetAtMs - nowMs) / 1000));
      return {
        allowed: false,
        status: 429,
        reason: 'Too many search requests. Please wait a moment and try again.',
        retryAfterSeconds,
      };
    }

    existing.count += 1;
    return { allowed: true, status: 200 };
  };

  const recordD1RowsRead = (rowsRead: number, nowMs = Date.now()): void => {
    if (!Number.isFinite(rowsRead) || rowsRead <= 0) return;
    rollDayIfNeeded(nowMs);
    state.rowsRead += Math.floor(rowsRead);
  };

  const tripOnQuotaError = (error: unknown, nowMs = Date.now()): boolean => {
    const message = error instanceof Error ? error.message : String(error ?? '');
    if (/quota|limit exceeded|too many (?:api )?requests|overload|rate limit/i.test(message)) {
      rollDayIfNeeded(nowMs);
      state.trippedUntilMs = nowMs + QUOTA_COOLDOWN_MS;
      state.trippedReason = 'Database temporarily paused after approaching platform limits.';
      return true;
    }
    return false;
  };

  const getSnapshot = () => ({
    utcDay: state.utcDay,
    rowsRead: state.rowsRead,
    trippedUntilMs: state.trippedUntilMs,
  });

  return {
    checkD1Budget,
    checkSearchRateLimit,
    recordD1RowsRead,
    tripOnQuotaError,
    getSnapshot,
  };
}

export const isolateBudgetGuard = createBudgetGuard();

export function createBudgetBlockedResponse(check: BudgetCheckResult, isJson: boolean): Response {
  const headers: Record<string, string> = {
    'Cache-Control': 'no-store',
    'Retry-After': String(check.retryAfterSeconds ?? 60),
    'X-Free-Tier-Guard': check.status === 429 ? 'rate-limited' : 'circuit-open',
  };

  if (isJson) {
    headers['Content-Type'] = 'application/json; charset=utf-8';
    return new Response(
      JSON.stringify({ error: check.reason ?? 'Temporarily unavailable.' }),
      { status: check.status, headers },
    );
  }

  headers['Content-Type'] = 'text/plain; charset=utf-8';
  return new Response(check.reason ?? 'Temporarily unavailable.', {
    status: check.status,
    headers,
  });
}
