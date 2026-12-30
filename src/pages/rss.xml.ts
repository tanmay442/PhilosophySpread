export const prerender = true;

import type { APIContext } from 'astro';
import { getSortedBits, getSortedEssays } from '../utils/latest';
import { getAuthorById } from '../utils/authors';
import { getSiteUrl } from '../utils/site';
import { buildRssFeedXml, type RssFeedItem } from '../utils/feeds';

const MAX_RSS_ITEMS = 50;

export async function GET({ site }: APIContext) {
  const siteUrl = getSiteUrl(site);
  const [essays, bits] = await Promise.all([getSortedEssays(), getSortedBits()]);

  const items: RssFeedItem[] = [
    ...essays.map((essay) => ({
      title: essay.data.title,
      url: `/essays/${essay.id}/`,
      description: essay.data.description,
      pubDate: essay.data.pubDate,
      author: getAuthorById(essay.data.author).name,
      categories: ['Essays', essay.data.category, ...essay.data.tags],
    })),
    ...bits.map((bit) => ({
      title: `Bit ${bit.data.bitNumber}: ${bit.data.title}`,
      url: `/bits/${bit.id}/`,
      description: bit.data.description,
      pubDate: bit.data.pubDate,
      author: getAuthorById(bit.data.author).name,
      categories: ['Idea-Bits', bit.data.category, ...bit.data.tags],
    })),
  ]
    .sort((a, b) => b.pubDate.valueOf() - a.pubDate.valueOf())
    .slice(0, MAX_RSS_ITEMS);

  const xml = buildRssFeedXml(siteUrl, items);

  return new Response(xml, {
    headers: {
      'Content-Type': 'application/rss+xml; charset=utf-8',
      'Cache-Control': 'public, max-age=300, s-maxage=3600, stale-while-revalidate=86400',
    },
  });
}
