import type { PaginateFunction } from 'astro';

export const formatArchivePageUrl = (basePath: string, url: string): string =>
  url === `${basePath}/page/1/` ? `${basePath}/` : url;

export const paginateArchive = <T>(
  paginate: PaginateFunction,
  items: T[],
  pageSize: number,
  basePath: string,
  params?: Record<string, string>,
) =>
  paginate(items, {
    pageSize,
    ...(params ? { params } : {}),
    format: (url) => formatArchivePageUrl(basePath, url),
  });
