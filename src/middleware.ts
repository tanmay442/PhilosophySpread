import { clerkMiddleware } from '@clerk/astro/server';
import type { MiddlewareHandler } from 'astro';
import {
  buildCacheControlHeader,
  getWaitUntil,
  isResponseCacheable,
  matchEdgeCache,
  storeEdgeCache,
  type EdgeCacheOptions,
} from './utils/edge-cache';
import {
  isAuthorProfileRoute,
  isPublicEdgeCachedRoute,
  shouldSkipClerkMiddleware,
} from './utils/middleware';

const ARCHIVE_EDGE_CACHE_OPTIONS: EdgeCacheOptions = {
  maxAge: 300,
  sMaxAge: 3600,
  staleWhileRevalidate: 86400,
  varyQueryParams: [],
};

const AUTHOR_EDGE_CACHE_OPTIONS: EdgeCacheOptions = {
  maxAge: 300,
  sMaxAge: 3600,
  staleWhileRevalidate: 86400,
  varyQueryParams: ['tab'],
  normalizeParam: (_key, value) => (value === 'essays' || value === 'bits' ? value : null),
};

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
  // Cloudflare forwards the original protocol in this header. Only redirect
  // explicit production HTTP requests; absent headers and local development
  // must remain usable over plain HTTP.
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

// Astro has no middleware matcher export, so static/non-HTML routes skip
// Clerk inline.
const clerk = clerkMiddleware();

export const onRequest: MiddlewareHandler = async (context, next) => {
  const httpsRedirect = redirectHttpToHttps(context);
  if (httpsRedirect) {
    return addSecurityHeaders(httpsRedirect);
  }

  const canEdgeCache =
    !context.isPrerendered &&
    context.request.method === 'GET' &&
    isPublicEdgeCachedRoute(context.url.pathname) &&
    !context.request.headers.has('authorization') &&
    ![...context.url.searchParams.keys()].some((key) => key.startsWith('__clerk'));

  const cacheOptions = isAuthorProfileRoute(context.url.pathname)
    ? AUTHOR_EDGE_CACHE_OPTIONS
    : ARCHIVE_EDGE_CACHE_OPTIONS;

  if (canEdgeCache) {
    const cached = await matchEdgeCache(context.url, cacheOptions);
    if (cached) {
      return addSecurityHeaders(cached);
    }
  }

  let nextResponse: Response | undefined;
  const runNext = async (): Promise<Response> => {
    nextResponse ??= await next();
    return nextResponse;
  };

  const skipClerkInLocalDevWithoutSecret =
    import.meta.env.DEV && !import.meta.env.CLERK_SECRET_KEY;

  // Public edge-cached SSR archives/authors use client-side <Show isStatic={true}>
  // in Header.astro (identical to prerendered pages). Skipping Clerk middleware on
  // those routes guarantees user session payloads (<meta name="clerk-astro-data">)
  // can never be injected into shared edge-cached HTML or duplicated on Astro.rewrite().
  let response: Response;
  if (
    canEdgeCache ||
    shouldSkipClerkMiddleware(context.url.pathname) ||
    skipClerkInLocalDevWithoutSecret
  ) {
    response = await runNext();
  } else {
    // Clerk may invoke next() instead of returning a response; cache it so
    // rendering runs once.
    const result = await clerk(context, runNext);
    response = result instanceof Response ? result : await runNext();
  }

  const secured = addSecurityHeaders(response);
  if (canEdgeCache && isResponseCacheable(secured)) {
    secured.headers.set('Cache-Control', buildCacheControlHeader(cacheOptions));
    storeEdgeCache(context.url, secured, cacheOptions, getWaitUntil(context.locals));
  }

  return secured;
};
