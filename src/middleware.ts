import { clerkMiddleware } from '@clerk/astro/server';
import type { MiddlewareHandler } from 'astro';
import {
  buildCacheControlHeader,
  getWaitUntil,
  matchEdgeCache,
  storeEdgeCache,
  type EdgeCacheOptions,
} from './utils/edge-cache';
import { isPublicEdgeCachedRoute, shouldSkipClerkMiddleware } from './utils/middleware';

const ARCHIVE_EDGE_CACHE_OPTIONS: EdgeCacheOptions = {
  maxAge: 300,
  sMaxAge: 3600,
  staleWhileRevalidate: 86400,
  varyQueryParams: ['tab'],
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

  if (canEdgeCache) {
    const cached = await matchEdgeCache(context.url, ARCHIVE_EDGE_CACHE_OPTIONS.varyQueryParams);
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

  let response: Response;
  if (shouldSkipClerkMiddleware(context.url.pathname) || skipClerkInLocalDevWithoutSecret) {
    response = await runNext();
  } else {
    // Clerk may invoke next() instead of returning a response; cache it so
    // rendering runs once.
    const result = await clerk(context, runNext);
    response = result instanceof Response ? result : await runNext();
  }

  const secured = addSecurityHeaders(response);
  if (canEdgeCache && secured.status === 200 && !secured.headers.has('set-cookie')) {
    secured.headers.set('Cache-Control', buildCacheControlHeader(ARCHIVE_EDGE_CACHE_OPTIONS));
    storeEdgeCache(context.url, secured, ARCHIVE_EDGE_CACHE_OPTIONS, getWaitUntil(context.locals));
  }

  return secured;
};
