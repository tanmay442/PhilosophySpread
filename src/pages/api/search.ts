export const prerender = false;

import type { APIContext } from 'astro';
import { env } from 'cloudflare:workers';
import {
  createBudgetBlockedResponse,
  isolateBudgetGuard,
  type BudgetEnvLike,
} from '../../utils/cf-budget';
import {
  BudgetExceededError,
  resolveCacheVersion,
  searchD1Content,
} from '../../utils/d1-content';
import {
  buildBrowserCacheControlHeader,
  getWaitUntil,
  matchEdgeCache,
  storeEdgeCache,
  type EdgeCacheOptions,
} from '../../utils/edge-cache';
import { buildFts5MatchQuery } from '../../utils/fts-query';
import type { SearchTypeFilter } from '../../utils/search';

const VALID_TYPES = new Set<SearchTypeFilter>(['all', 'essay', 'bit', 'logic-module']);
const DEFAULT_LIMIT = 50;
const THIRTY_DAYS_SECONDS = 30 * 86_400;
const DEPLOY_RACE_TTL_SECONDS = 30;

const parseClampedLimit = (raw: string | null): number => {
  const parsed = Number.parseInt(raw ?? String(DEFAULT_LIMIT), 10);
  return Number.isFinite(parsed) ? Math.min(Math.max(1, parsed), 50) : DEFAULT_LIMIT;
};

const buildSearchCacheOptions = (cacheVersion: string, locked: boolean): EdgeCacheOptions => ({
  browserMaxAge: 120,
  browserStaleWhileRevalidate: 1800,
  browserStaleIfError: 86400,
  edgeTtlSeconds: locked ? THIRTY_DAYS_SECONDS : DEPLOY_RACE_TTL_SECONDS,
  cacheVersion,
  varyQueryParams: ['q', 'type', 'limit'],
  normalizeParam: (key, value) => {
    if (key === 'q') {
      const trimmed = value.trim();
      return trimmed ? trimmed.toLowerCase().replace(/\s+/g, ' ') : null;
    }
    if (key === 'type') {
      return VALID_TYPES.has(value as SearchTypeFilter) && value !== 'all' ? value : null;
    }
    if (key === 'limit') {
      const clamped = parseClampedLimit(value);
      return clamped === DEFAULT_LIMIT ? null : String(clamped);
    }
    return null;
  },
});

const getClientKey = (request: Request): string =>
  request.headers.get('cf-connecting-ip') ??
  request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ??
  'local';

export async function GET({ request, url, locals }: APIContext) {
  const query = (url.searchParams.get('q') ?? '').trim();
  const rawType = url.searchParams.get('type') ?? 'all';
  const typeFilter: SearchTypeFilter = VALID_TYPES.has(rawType as SearchTypeFilter)
    ? (rawType as SearchTypeFilter)
    : 'all';
  const limit = parseClampedLimit(url.searchParams.get('limit'));

  // Reject blank or <2-char queries immediately with 0 D1 reads and 0 cache entries.
  const { matchQuery, tooShort } = buildFts5MatchQuery(query);
  if (!matchQuery) {
    return new Response(
      JSON.stringify({
        query,
        type: typeFilter,
        counts: { all: 0, essay: 0, bit: 0, 'logic-module': 0 },
        results: [],
        totalMatches: 0,
        source: 'd1',
        ...(tooShort ? { tooShort: true } : {}),
      }),
      {
        status: 200,
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'public, max-age=300',
          'X-Search-Source': 'd1',
        },
      },
    );
  }

  const { version, locked } = await resolveCacheVersion();
  const cacheOptions = buildSearchCacheOptions(version, locked);

  const cached = await matchEdgeCache(url, cacheOptions);
  if (cached) {
    return cached;
  }

  let workerEnv: BudgetEnvLike | undefined;
  try {
    workerEnv = env as unknown as BudgetEnvLike;
  } catch {
    workerEnv = undefined;
  }

  const rateCheck = isolateBudgetGuard.checkSearchRateLimit(getClientKey(request), workerEnv);
  if (!rateCheck.allowed) {
    return createBudgetBlockedResponse(rateCheck, true);
  }

  try {
    const payload = await searchD1Content(query, typeFilter, limit);
    const response = new Response(JSON.stringify(payload), {
      status: 200,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': buildBrowserCacheControlHeader(cacheOptions),
        'X-Search-Source': payload.source,
      },
    });

    storeEdgeCache(url, response, cacheOptions, getWaitUntil(locals));
    return response;
  } catch (error) {
    if (error instanceof BudgetExceededError) {
      return createBudgetBlockedResponse(error.check, true);
    }
    return new Response(JSON.stringify({ error: 'Search is temporarily unavailable.' }), {
      status: 503,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
      },
    });
  }
}
