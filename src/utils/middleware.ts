const SKIP_PREFIXES = ['/_astro/', '/_image/'] as const;
const SKIP_EXACT = new Set([
  '/sitemap.xml',
  '/rss.xml',
  '/llms.txt',
  '/api/search',
  '/api/search/',
  '/robots.txt',
  '/favicon.svg',
]);
const SKIP_EXTENSION = /\.(?:png|jpe?g|gif|svg|webp|avif|ico|css|js|map|woff2?|ttf|eot|mp4|webm|mp3|wav)$/i;

const PUBLIC_EDGE_CACHE_ROUTE_RE =
  /^\/(?:essays|bits)\/(?:page\/[1-9]\d*\/|tag\/[a-z0-9-]+\/(?:page\/[1-9]\d*\/)?)?$|^\/authors\/(?:[a-z0-9-]+\/(?:page\/[1-9]\d*\/)?)?$/;

const AUTHOR_PROFILE_ROUTE_RE = /^\/authors\/[a-z0-9-]+\/(?:page\/[1-9]\d*\/)?$/;

export const shouldSkipClerkMiddleware = (pathname: string): boolean => {
  if (SKIP_EXACT.has(pathname)) {
    return true;
  }
  if (SKIP_PREFIXES.some((prefix) => pathname.startsWith(prefix))) {
    return true;
  }
  return SKIP_EXTENSION.test(pathname);
};

export const isPublicEdgeCachedRoute = (pathname: string): boolean =>
  PUBLIC_EDGE_CACHE_ROUTE_RE.test(pathname);

export const isAuthorProfileRoute = (pathname: string): boolean =>
  AUTHOR_PROFILE_ROUTE_RE.test(pathname);
