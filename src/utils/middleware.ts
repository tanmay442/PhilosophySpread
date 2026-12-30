const PUBLIC_EDGE_CACHE_ROUTE_RE =
  /^\/(?:essays|bits)\/(?:page\/[1-9]\d*\/|tag\/[a-z0-9-]+\/(?:page\/[1-9]\d*\/)?)?$|^\/authors\/(?:[a-z0-9-]+\/(?:page\/[1-9]\d*\/)?)?$/;

const AUTHOR_PROFILE_ROUTE_RE = /^\/authors\/[a-z0-9-]+\/(?:page\/[1-9]\d*\/)?$/;
const FILE_EXTENSION_RE = /\.[a-z0-9]{1,8}$/i;

export const isPublicEdgeCachedRoute = (pathname: string): boolean =>
  PUBLIC_EDGE_CACHE_ROUTE_RE.test(pathname);

export const isAuthorProfileRoute = (pathname: string): boolean =>
  AUTHOR_PROFILE_ROUTE_RE.test(pathname);

export const needsTrailingSlashRedirect = (pathname: string): boolean =>
  pathname.length > 1 &&
  !pathname.endsWith('/') &&
  !pathname.startsWith('/_astro/') &&
  !pathname.startsWith('/_image/') &&
  !FILE_EXTENSION_RE.test(pathname);
