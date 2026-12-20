import { getCollection, type CollectionEntry } from 'astro:content';
import type { APIContext } from 'astro';
import { BITS_PAGE_SIZE, ESSAYS_PAGE_SIZE, MODULES_PAGE_SIZE } from '../constants/pagination';
import { getSiteUrl } from '../utils/site';
import { absoluteSiteUrl } from '../utils/seo';
import { AUTHORS } from '../constants/authors';
import { LOGIC_SECTIONS } from '../constants/logic-modules';
import { getAuthorProfilePath, groupContentByAuthor } from '../utils/authors';
import { groupByFacet } from '../utils/facets';

type SitemapEntry = {
  loc: string;
  lastmod?: string;
};

type EssayEntry = CollectionEntry<'essays'>;
type BitEntry = CollectionEntry<'bits'>;
type LogicModuleEntry = CollectionEntry<'logicModules'>;
type PageEntry = CollectionEntry<'pages'>;

const escapeXml = (value: string) =>
  value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;');

const buildUrlTag = ({ loc, lastmod }: SitemapEntry) => {
  const lines = ['  <url>', `    <loc>${escapeXml(loc)}</loc>`];
  if (lastmod) {
    lines.push(`    <lastmod>${escapeXml(lastmod)}</lastmod>`);
  }
  lines.push('  </url>');

  return lines.join('\n');
};

const latestDate = (values: string[]): string | undefined => {
  if (!values.length) {
    return undefined;
  }

  return values.reduce((latest, current) =>
    new Date(current).valueOf() > new Date(latest).valueOf() ? current : latest,
  );
};

const buildPaginationEntries = (
  basePath: string,
  totalItems: number,
  pageSize: number,
  siteUrl: URL,
  lastmod?: string,
): SitemapEntry[] => {
  const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));

  // Page one is rendered at the archive root. The legacy `/page/1/` route
  // remains available for old links but is canonicalized to that root, so it
  // should not create a second sitemap entry for the same document.
  return Array.from({ length: Math.max(0, totalPages - 1) }, (_, index) => ({
    loc: absoluteSiteUrl(`${basePath}/page/${index + 2}`, siteUrl),
    lastmod,
  }));
};

export async function GET({ site }: APIContext) {
  const siteUrl = getSiteUrl(site);
  const [essays, bits, modules, pages] = await Promise.all([
    getCollection('essays'),
    getCollection('bits'),
    getCollection('logicModules'),
    getCollection('pages'),
  ]);

  const essayDates = essays.map((entry: EssayEntry) => entry.data.pubDate.toISOString());
  const bitDates = bits.map((entry: BitEntry) => entry.data.pubDate.toISOString());
  const groupedByAuthor = groupContentByAuthor(essays, bits);
  const modulesBySection = groupByFacet<LogicModuleEntry, LogicModuleEntry['data']['section']>(
    modules,
    (module) => module.data.section,
  );

  const entries: SitemapEntry[] = [
    // 1. The Home Page
    { loc: absoluteSiteUrl('/', siteUrl) },
    
    // 2. All Static Pages (Dynamic mapping instead of hardcoding terms/authors/etc)
    ...pages.map((entry: PageEntry) => ({
      loc: absoluteSiteUrl(`/${entry.id}`, siteUrl),
      lastmod: entry.data.lastUpdated.toISOString(),
    })),

    // 3. Archive roots (page one) and subsequent pagination routes
    { loc: absoluteSiteUrl('/essays', siteUrl), lastmod: latestDate(essayDates) },
    { loc: absoluteSiteUrl('/bits', siteUrl), lastmod: latestDate(bitDates) },
    { loc: absoluteSiteUrl('/logic-modules', siteUrl) },
    ...buildPaginationEntries('/essays', essays.length, ESSAYS_PAGE_SIZE, siteUrl, latestDate(essayDates)),
    ...buildPaginationEntries('/bits', bits.length, BITS_PAGE_SIZE, siteUrl, latestDate(bitDates)),
    ...buildPaginationEntries('/logic-modules', modules.length, MODULES_PAGE_SIZE, siteUrl),
    ...LOGIC_SECTIONS.filter(
      (section) => (modulesBySection.get(section.id)?.length ?? 0) >= 2,
    ).map((section) => ({
      loc: absoluteSiteUrl(`/logic-modules/section/${section.id}`, siteUrl),
    })),
    
    { loc: absoluteSiteUrl('/authors', siteUrl), lastmod: latestDate([...essayDates, ...bitDates]) },
    ...AUTHORS.map((author) => {
      const authored = groupedByAuthor.get(author.id);
      const authorDates = [
        ...(authored?.essays.map((entry) => entry.data.pubDate.toISOString()) ?? []),
        ...(authored?.bits.map((entry) => entry.data.pubDate.toISOString()) ?? []),
      ];
      return {
        loc: absoluteSiteUrl(getAuthorProfilePath(author.id), siteUrl),
        lastmod: latestDate(authorDates),
      };
    }),

    // 4. Individual Content Entries
    ...essays.map((entry: EssayEntry) => ({
      loc: absoluteSiteUrl(`/essays/${entry.id}`, siteUrl),
      lastmod: entry.data.pubDate.toISOString(),
    })),
    ...bits.map((entry: BitEntry) => ({
      loc: absoluteSiteUrl(`/bits/${entry.id}`, siteUrl),
      lastmod: entry.data.pubDate.toISOString(),
    })),
    ...modules.map((entry: LogicModuleEntry) => ({
      loc: absoluteSiteUrl(`/logic-modules/${entry.id}`, siteUrl),
    })),
  ];

  const xml =[
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    ...entries.map(buildUrlTag),
    '</urlset>',
  ].join('\n');

  return new Response(xml, {
    headers: {
      'Content-Type': 'application/xml; charset=utf-8',
      'Cache-Control': 'public, max-age=60, s-maxage=3600, stale-while-revalidate=86400',
    },
  });
}
