import type { MiddlewareHandler } from 'astro';
import { resolveCacheVersion } from './utils/d1-content';
import {
  getWaitUntil,
  isResponseCacheable,
  matchEdgeCache,
  storeEdgeCache,
  type EdgeCacheOptions,
} from './utils/edge-cache';
import {
  isAuthorProfileRoute,
  isPublicEdgeCachedRoute,
  needsTrailingSlashRedirect,
} from './utils/middleware';

const THIRTY_DAYS_SECONDS = 30 * 86_400;
const DEPLOY_RACE_TTL_SECONDS = 30;

const SECURITY_HEADERS: Readonly<Record<string, string>> = {
  'Strict-Transport-Security': 'max-age=31536000; includeSubDomains',
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'SAMEORIGIN',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
};

const addSecurityHeaders = (response: Response): Response => {
  const headers = new Headers(response.headers);
  for (const [name, value] of Object.entries(SECURITY_HEADERS)) {
    if (!headers.has(name)) {
      headers.set(name, value);
    }
  }

  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
};

const isLocalHost = (hostname: string): boolean =>
  hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '[::1]';

const redirectHttpToHttps = (context: Parameters<MiddlewareHandler>[0]): Response | undefined => {
  if (context.isPrerendered) {
    return undefined;
  }

  const forwardedProto = context.request.headers.get('x-forwarded-proto');
  if (forwardedProto !== 'http' || isLocalHost(context.url.hostname)) {
    return undefined;
  }

  const location = new URL(context.request.url);
  location.protocol = 'https:';
  return Response.redirect(location, 308);
};

const redirectMissingTrailingSlash = (
  context: Parameters<MiddlewareHandler>[0],
): Response | undefined => {
  if (
    context.isPrerendered ||
    (context.request.method !== 'GET' && context.request.method !== 'HEAD') ||
    !needsTrailingSlashRedirect(context.url.pathname)
  ) {
    return undefined;
  }

  const location = new URL(context.request.url);
  location.pathname = `${location.pathname}/`;
  return Response.redirect(location, 308);
};

const buildArchiveCacheOptions = (
  pathname: string,
  cacheVersion: string,
  locked: boolean,
): EdgeCacheOptions => ({
  browserMaxAge: 300,
  browserStaleWhileRevalidate: 3600,
  browserStaleIfError: 86400,
  edgeTtlSeconds: locked ? THIRTY_DAYS_SECONDS : DEPLOY_RACE_TTL_SECONDS,
  cacheVersion,
  ...(isAuthorProfileRoute(pathname)
    ? {
        varyQueryParams: ['tab'],
        normalizeParam: (_key: string, value: string) =>
          value === 'essays' || value === 'bits' ? value : null,
      }
    : { varyQueryParams: [] }),
});

/**
 * Zero-auth-overhead middleware:
 * - Clerk is used exclusively client-side (`<Show isStatic={true}>` + modal `<SignInButton>`)
 *   for mailing-list signup, so server-side `clerkMiddleware()` is intentionally omitted
 *   across all routes (0 auth latency, 0 risk of leaking session data into edge caches).
 * - Public SSR archive/tag/author routes use deploy-versioned `caches.default` (30-day TTL).
 */
export const onRequest: MiddlewareHandler = async (context, next) => {
  const httpsRedirect = redirectHttpToHttps(context);
  if (httpsRedirect) {
    return addSecurityHeaders(httpsRedirect);
  }

  const slashRedirect = redirectMissingTrailingSlash(context);
  if (slashRedirect) {
    return addSecurityHeaders(slashRedirect);
  }

  const canEdgeCache =
    !context.isPrerendered &&
    context.request.method === 'GET' &&
    isPublicEdgeCachedRoute(context.url.pathname);

  let cacheOptions: EdgeCacheOptions | undefined;
  if (canEdgeCache) {
    const { version, locked } = await resolveCacheVersion();
    cacheOptions = buildArchiveCacheOptions(context.url.pathname, version, locked);
    const cached = await matchEdgeCache(context.url, cacheOptions);
    if (cached) {
      return addSecurityHeaders(cached);
    }
  }

  const response = await next();
  const secured = addSecurityHeaders(response);

  if (canEdgeCache && cacheOptions && isResponseCacheable(secured)) {
    storeEdgeCache(context.url, secured, cacheOptions, getWaitUntil(context.locals));
  }

  return secured;
};
