/**
 * Cloudflare Cache API (caches.default) helper for D1-backed SSR routes & APIs.
 *
 * - Normalizes URLs (drops unknown/tracking parameters, deduplicates keys, sorts query keys)
 *   and embeds an internal deploy/sync cache version (`__v`) to enable 30-day edge TTLs
 *   with automatic global invalidation on every deployment/D1 sync.
 * - Separates browser `Cache-Control` (with stale-while-revalidate + stale-if-error) from
 *   the internal `caches.default` storage TTL (avoiding RFC 9111 s-maxage/proxy-revalidate conflicts).
 * - Never caches responses with Set-Cookie, private/no-store Cache-Control, or non-200 status.
 */

const PRIVATE_OR_NO_STORE_RE = /\b(?:private|no-store)\b/i;

export interface EdgeCacheOptions {
  /** Browser max-age in seconds */
  browserMaxAge: number;
  /** Browser stale-while-revalidate window in seconds */
  browserStaleWhileRevalidate: number;
  /** Browser stale-if-error window in seconds */
  browserStaleIfError: number;
  /** Internal caches.default edge TTL in seconds */
  edgeTtlSeconds: number;
  /** Query parameters that affect response output (all others stripped from cache key) */
  varyQueryParams?: readonly string[];
  /** Optional canonicalizer per varied query param; return null to omit from key */
  normalizeParam?: (key: string, value: string) => string | null;
  /** Internal deploy/sync version embedded into cache key (never exposed to users) */
  cacheVersion?: string;
}

export function buildNormalizedCacheUrl(
  rawUrl: URL,
  varyQueryParams: readonly string[] = [],
  normalizeParam?: (key: string, value: string) => string | null,
  cacheVersion?: string,
): string {
  const normalized = new URL(rawUrl.pathname, rawUrl.origin);
  if (varyQueryParams.length > 0) {
    const sortedKeys = [...new Set(varyQueryParams)]
      .filter((key) => key !== '__v')
      .sort((a, b) => a.localeCompare(b));
    for (const key of sortedKeys) {
      const rawValue = rawUrl.searchParams.get(key);
      if (rawValue === null) continue;
      if (normalizeParam) {
        const canonical = normalizeParam(key, rawValue);
        if (canonical !== null && canonical !== '') {
          normalized.searchParams.set(key, canonical);
        }
        continue;
      }
      const trimmed = rawValue.trim();
      if (!trimmed) continue;
      const canonical = key === 'q' ? trimmed.toLowerCase().replace(/\s+/g, ' ') : trimmed;
      normalized.searchParams.set(key, canonical);
    }
  }
  if (cacheVersion) {
    normalized.searchParams.set('__v', cacheVersion);
  }
  return normalized.toString();
}

export function buildBrowserCacheControlHeader(
  options: Pick<
    EdgeCacheOptions,
    'browserMaxAge' | 'browserStaleWhileRevalidate' | 'browserStaleIfError'
  >,
): string {
  return `public, max-age=${options.browserMaxAge}, stale-while-revalidate=${options.browserStaleWhileRevalidate}, stale-if-error=${options.browserStaleIfError}`;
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
  options: Pick<EdgeCacheOptions, 'varyQueryParams' | 'normalizeParam' | 'cacheVersion'> &
    Partial<
      Pick<
        EdgeCacheOptions,
        'browserMaxAge' | 'browserStaleWhileRevalidate' | 'browserStaleIfError'
      >
    > = {},
): Promise<Response | undefined> {
  const cache = getDefaultCache();
  if (!cache) return undefined;
  try {
    const cacheKey = new Request(
      buildNormalizedCacheUrl(
        url,
        options.varyQueryParams,
        options.normalizeParam,
        options.cacheVersion,
      ),
      { method: 'GET' },
    );
    const hit = await cache.match(cacheKey);
    if (!hit) return undefined;
    const cloned = new Response(hit.body, hit);
    cloned.headers.set('X-Edge-Cache', 'HIT');
    if (
      options.browserMaxAge !== undefined &&
      options.browserStaleWhileRevalidate !== undefined &&
      options.browserStaleIfError !== undefined
    ) {
      cloned.headers.set(
        'Cache-Control',
        buildBrowserCacheControlHeader({
          browserMaxAge: options.browserMaxAge,
          browserStaleWhileRevalidate: options.browserStaleWhileRevalidate,
          browserStaleIfError: options.browserStaleIfError,
        }),
      );
    }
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
  response.headers.set('Cache-Control', buildBrowserCacheControlHeader(options));

  const cache = getDefaultCache();
  if (!cache) return;

  const cacheKey = new Request(
    buildNormalizedCacheUrl(
      url,
      options.varyQueryParams,
      options.normalizeParam,
      options.cacheVersion,
    ),
    { method: 'GET' },
  );
  const toStore = response.clone();
  toStore.headers.set('Cache-Control', `public, max-age=${options.edgeTtlSeconds}`);

  const putPromise = cache.put(cacheKey, toStore).catch(() => {});
  if (waitUntil) {
    waitUntil(putPromise);
  } else {
    void putPromise;
  }
}
