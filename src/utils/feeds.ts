import { absoluteSiteUrl, SITE_DESCRIPTION, SITE_NAME } from './seo';

export const escapeXml = (value: string): string =>
  value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;');

export interface RssFeedItem {
  title: string;
  url: string;
  description: string;
  pubDate: Date;
  author: string;
  categories: readonly string[];
}

export function buildRssFeedXml(siteUrl: URL, items: readonly RssFeedItem[]): string {
  const channelUrl = absoluteSiteUrl('/', siteUrl);
  const selfUrl = new URL('/rss.xml', siteUrl).toString();
  const latestPubDate = items.reduce<Date | undefined>(
    (latest, item) => (!latest || item.pubDate > latest ? item.pubDate : latest),
    undefined,
  );

  const itemXml = items.map((item) => {
    const link = absoluteSiteUrl(item.url, siteUrl);
    const categories = [...new Set(item.categories.filter(Boolean))];
    return [
      '    <item>',
      `      <title>${escapeXml(item.title)}</title>`,
      `      <link>${escapeXml(link)}</link>`,
      `      <guid isPermaLink="true">${escapeXml(link)}</guid>`,
      `      <description>${escapeXml(item.description)}</description>`,
      `      <pubDate>${item.pubDate.toUTCString()}</pubDate>`,
      `      <dc:creator>${escapeXml(item.author)}</dc:creator>`,
      ...categories.map((category) => `      <category>${escapeXml(category)}</category>`),
      '    </item>',
    ].join('\n');
  });

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom" xmlns:dc="http://purl.org/dc/elements/1.1/">',
    '  <channel>',
    `    <title>${escapeXml(SITE_NAME)}</title>`,
    `    <link>${escapeXml(channelUrl)}</link>`,
    `    <description>${escapeXml(SITE_DESCRIPTION)}</description>`,
    '    <language>en-us</language>',
    `    <atom:link href="${escapeXml(selfUrl)}" rel="self" type="application/rss+xml" />`,
    ...(latestPubDate ? [`    <lastBuildDate>${latestPubDate.toUTCString()}</lastBuildDate>`] : []),
    ...itemXml,
    '  </channel>',
    '</rss>',
  ].join('\n');
}

interface LlmsTxtEntry {
  title: string;
  url: string;
  description: string;
  meta?: string;
}

export function buildLlmsTxt(input: {
  siteUrl: URL;
  logicModules: readonly LlmsTxtEntry[];
  essays: readonly LlmsTxtEntry[];
  bits: readonly LlmsTxtEntry[];
}): string {
  const { siteUrl, logicModules, essays, bits } = input;
  const formatLine = (entry: LlmsTxtEntry): string => {
    const label = entry.meta ? `${entry.meta}: ${entry.title}` : entry.title;
    return `- [${label}](${absoluteSiteUrl(entry.url, siteUrl)}): ${entry.description}`;
  };

  return [
    `# ${SITE_NAME}`,
    '',
    `> ${SITE_DESCRIPTION}`,
    '',
    'Philosophy Spread is an open editorial platform dedicated to philosophy, formal and informal logic, and critical thinking.',
    '',
    '## Key Indexes',
    `- [Home](${absoluteSiteUrl('/', siteUrl)}): Overview of Logic and Reasoning, Idea-Bits, and Essays.`,
    `- [Logic and Reasoning](${absoluteSiteUrl('/logic-modules/', siteUrl)}): Structured curriculum in formal logic and informal reasoning.`,
    `- [Essays](${absoluteSiteUrl('/essays/', siteUrl)}): Long-form philosophical essays.`,
    `- [Idea-Bits](${absoluteSiteUrl('/bits/', siteUrl)}): Concise philosophical fragments, paradoxes, and thought experiments.`,
    `- [Contributors](${absoluteSiteUrl('/authors/', siteUrl)}): Contributors and their published works.`,
    `- [RSS Feed](${new URL('/rss.xml', siteUrl).toString()}): Syndication feed for Essays and Idea-Bits.`,
    `- [Sitemap](${new URL('/sitemap.xml', siteUrl).toString()}): Complete XML sitemap.`,
    '',
    '## Logic and Reasoning',
    ...logicModules.map(formatLine),
    '',
    '## Essays',
    ...essays.map(formatLine),
    '',
    '## Idea-Bits',
    ...bits.map(formatLine),
    '',
  ].join('\n');
}
