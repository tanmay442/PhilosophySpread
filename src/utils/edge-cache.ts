/**
 * Cloudflare Cache API (caches.default) helper for D1-backed SSR routes & APIs.
 *
 * - Normalizes URLs (drops tracking/unknown parameters, deduplicates keys, sorts query keys)
 *   to maximize cache hits and prevent trivial cache-busting attacks.
 * - Never caches responses that contain Set-Cookie, private/no-store Cache-Control, or non-200 status.
 * - Writes to cache asynchronously via cfContext.waitUntil() so TTFB stays minimal.
 */

const PRIVATE_OR_NO_STORE_RE = /\b(?:private|no-store)\b/i;

export interface EdgeCacheOptions {
  /** Browser max-age in seconds */
  maxAge: number;
  /** Cloudflare edge s-maxage in seconds */
  sMaxAge: number;
  /** Stale-while-revalidate window in seconds */
  staleWhileRevalidate: number;
  /** Query parameters that affect response output (all others stripped from cache key) */
  varyQueryParams?: readonly string[];
  /** Optional canonicalizer per varied query param; return null to omit from key */
  normalizeParam?: (key: string, value: string) => string | null;
}

export function buildNormalizedCacheUrl(
  rawUrl: URL,
  varyQueryParams: readonly string[] = [],
  normalizeParam?: (key: string, value: string) => string | null,
): string {
  const normalized = new URL(rawUrl.pathname, rawUrl.origin);
  if (varyQueryParams.length > 0) {
    const sortedKeys = [...new Set(varyQueryParams)].sort((a, b) => a.localeCompare(b));
    for (const key of sortedKeys) {
      const rawValue = rawUrl.searchParams.get(key);
      if (rawValue === null) continue;
      const trimmed = rawValue.trim();
      if (!trimmed) continue;
      const canonical = normalizeParam
        ? normalizeParam(key, trimmed)
        : key === 'q'
          ? trimmed.toLowerCase().replace(/\s+/g, ' ')
          : trimmed;
      if (canonical !== null && canonical !== '') {
        normalized.searchParams.set(key, canonical);
      }
    }
  }
  return normalized.toString();
}

export function buildCacheControlHeader(options: EdgeCacheOptions): string {
  return `public, max-age=${options.maxAge}, s-maxage=${options.sMaxAge}, stale-while-revalidate=${options.staleWhileRevalidate}`;
}

export function isResponseCacheable(response: Response): boolean {
  if (response.status !== 200) return false;
  if (response.headers.has('set-cookie')) return false;
  const cc = response.headers.get('cache-control');
  if (cc && PRIVATE_OR_NO_STORE_RE.test(cc)) return false;
  return true;
}

const getDefaultCache = (): Cache | null => {
  try {
    const cacheStorage = (globalThis as { caches?: { default?: Cache } }).caches;
    return cacheStorage?.default ?? null;
  } catch {
    return null;
  }
};

export async function matchEdgeCache(
  url: URL,
  options: Pick<EdgeCacheOptions, 'varyQueryParams' | 'normalizeParam'> = {},
): Promise<Response | undefined> {
  const cache = getDefaultCache();
  if (!cache) return undefined;
  try {
    const cacheKey = new Request(
      buildNormalizedCacheUrl(url, options.varyQueryParams, options.normalizeParam),
      { method: 'GET' },
    );
    const hit = await cache.match(cacheKey);
    if (!hit) return undefined;
    const cloned = new Response(hit.body, hit);
    cloned.headers.set('X-Edge-Cache', 'HIT');
    return cloned;
  } catch {
    return undefined;
  }
}

export function getWaitUntil(
  locals: unknown,
): ((promise: Promise<unknown>) => void) | undefined {
  if (!locals || typeof locals !== 'object' || !('cfContext' in locals)) {
    return undefined;
  }
  const cfContext = (locals as { cfContext?: { waitUntil?: (promise: Promise<unknown>) => void } })
    .cfContext;
  return typeof cfContext?.waitUntil === 'function'
    ? cfContext.waitUntil.bind(cfContext)
    : undefined;
}

export function storeEdgeCache(
  url: URL,
  response: Response,
  options: EdgeCacheOptions,
  waitUntil?: (promise: Promise<unknown>) => void,
): void {
  if (!isResponseCacheable(response)) {
    return;
  }
  response.headers.set('X-Edge-Cache', 'MISS');

  const cache = getDefaultCache();
  if (!cache) return;

  const cacheKey = new Request(
    buildNormalizedCacheUrl(url, options.varyQueryParams, options.normalizeParam),
    { method: 'GET' },
  );
  const toStore = response.clone();
  toStore.headers.set('Cache-Control', buildCacheControlHeader(options));

  const putPromise = cache.put(cacheKey, toStore).catch(() => {});
  if (waitUntil) {
    waitUntil(putPromise);
  } else {
    void putPromise;
  }
}
