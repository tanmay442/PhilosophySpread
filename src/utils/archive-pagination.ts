import type { PaginateFunction } from 'astro';

export const formatArchivePageUrl = (basePath: string, url: string): string =>
  url === `${basePath}/page/1/` ? `${basePath}/` : url;

export const paginateArchive = <T>(
  paginate: PaginateFunction,
  items: T[],
  pageSize: number,
  basePath: string,
) =>
  paginate(items, {
    pageSize,
    format: (url) => formatArchivePageUrl(basePath, url),
  });
