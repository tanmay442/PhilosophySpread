/**
 * Cloudflare Cache API (caches.default) helper for D1-backed SSR routes & APIs.
 *
 * - Normalizes URLs (drops tracking parameters, sorts query keys) to maximize cache hits.
 * - Never caches responses that contain Set-Cookie or non-200 status codes.
 * - Writes to cache asynchronously via cfContext.waitUntil() so TTFB stays minimal.
 */

const TRACKING_PARAM_PREFIXES = ['utm_', 'fbclid', 'gclid', 'ref', 'mc_'];

export interface EdgeCacheOptions {
  /** Browser max-age in seconds */
  maxAge: number;
  /** Cloudflare edge s-maxage in seconds */
  sMaxAge: number;
  /** Stale-while-revalidate window in seconds */
  staleWhileRevalidate: number;
  /** Query parameters that affect response output (all others stripped from cache key) */
  varyQueryParams?: readonly string[];
}

export function buildNormalizedCacheUrl(
  rawUrl: URL,
  varyQueryParams: readonly string[] = [],
): string {
  const normalized = new URL(rawUrl.pathname, rawUrl.origin);
  if (varyQueryParams.length > 0) {
    const allowed = new Set(varyQueryParams);
    const pairs: Array<[string, string]> = [];
    for (const [key, value] of rawUrl.searchParams.entries()) {
      const lowerKey = key.toLowerCase();
      if (TRACKING_PARAM_PREFIXES.some((prefix) => lowerKey.startsWith(prefix))) continue;
      if (!allowed.has(key)) continue;
      const trimmed = value.trim();
      if (trimmed) {
        pairs.push([key, key === 'q' ? trimmed.toLowerCase().replace(/\s+/g, ' ') : trimmed]);
      }
    }
    pairs.sort(([a], [b]) => a.localeCompare(b));
    for (const [key, value] of pairs) {
      normalized.searchParams.append(key, value);
    }
  }
  return normalized.toString();
}

export function buildCacheControlHeader(options: EdgeCacheOptions): string {
  return `public, max-age=${options.maxAge}, s-maxage=${options.sMaxAge}, stale-while-revalidate=${options.staleWhileRevalidate}`;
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
  varyQueryParams: readonly string[] = [],
): Promise<Response | undefined> {
  const cache = getDefaultCache();
  if (!cache) return undefined;
  const cacheKey = new Request(buildNormalizedCacheUrl(url, varyQueryParams), { method: 'GET' });
  const hit = await cache.match(cacheKey);
  if (!hit) return undefined;
  const cloned = new Response(hit.body, hit);
  cloned.headers.set('X-Edge-Cache', 'HIT');
  return cloned;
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
  if (response.status !== 200 || response.headers.has('set-cookie')) {
    return;
  }
  const cache = getDefaultCache();
  if (!cache) return;

  const cacheKey = new Request(buildNormalizedCacheUrl(url, options.varyQueryParams), {
    method: 'GET',
  });
  const toStore = response.clone();
  toStore.headers.set('Cache-Control', buildCacheControlHeader(options));
  toStore.headers.set('X-Edge-Cache', 'MISS');

  const putPromise = cache.put(cacheKey, toStore).catch(() => {});
  if (waitUntil) {
    waitUntil(putPromise);
  } else {
    void putPromise;
  }
}
