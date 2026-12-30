export const prerender = true;

import type { APIContext } from 'astro';
import { getSortedBits, getSortedEssays, getSortedLogicModules } from '../utils/latest';
import { getAuthorById } from '../utils/authors';
import { getLogicSectionLabel } from '../constants/logic-modules';
import {
  estimateReadingTime,
  extractHeadingsFromMdx,
  stripMdxToPlainText,
} from '../utils/reading';
import type { SearchIndexEntry } from '../utils/search';

const MAX_EXCERPT_CHARS = 2400;

const capExcerpt = (plainText: string): string =>
  plainText.length <= MAX_EXCERPT_CHARS
    ? plainText
    : `${plainText.slice(0, MAX_EXCERPT_CHARS).trimEnd()}…`;

export async function GET(_context: APIContext) {
  const [essays, bits, logicModules] = await Promise.all([
    getSortedEssays(),
    getSortedBits(),
    getSortedLogicModules(),
  ]);

  const entries: SearchIndexEntry[] = [
    ...essays.map((essay): SearchIndexEntry => {
      const reading = estimateReadingTime(essay.body);
      const author = getAuthorById(essay.data.author);
      return {
        id: `essay:${essay.id}`,
        type: 'essay',
        url: `/essays/${essay.id}/`,
        title: essay.data.title,
        description: essay.data.description,
        category: essay.data.category,
        tags: [...essay.data.tags],
        meta: `Essay · ${essay.data.category}`,
        author: author.name,
        pubDate: essay.data.pubDate.toISOString(),
        headings: extractHeadingsFromMdx(essay.body),
        excerpt: capExcerpt(stripMdxToPlainText(essay.body)),
        readingTimeLabel: reading.label,
      };
    }),
    ...bits.map((bit): SearchIndexEntry => {
      const reading = estimateReadingTime(bit.body);
      const author = getAuthorById(bit.data.author);
      return {
        id: `bit:${bit.id}`,
        type: 'bit',
        url: `/bits/${bit.id}/`,
        title: bit.data.title,
        description: bit.data.description,
        category: bit.data.category,
        tags: [...bit.data.tags],
        meta: `Bit ${bit.data.bitNumber} · ${bit.data.category}`,
        author: author.name,
        pubDate: bit.data.pubDate.toISOString(),
        headings: extractHeadingsFromMdx(bit.body),
        excerpt: capExcerpt(stripMdxToPlainText(bit.body)),
        readingTimeLabel: reading.label,
      };
    }),
    ...logicModules.map((module): SearchIndexEntry => {
      const reading = estimateReadingTime(module.body);
      const sectionLabel = getLogicSectionLabel(module.data.section);
      return {
        id: `logic-module:${module.id}`,
        type: 'logic-module',
        url: `/logic-modules/${module.id}/`,
        title: module.data.title,
        description: module.data.description,
        category: sectionLabel,
        tags: [sectionLabel, module.data.difficulty, module.data.moduleNumber],
        meta: `${module.data.moduleNumber} · ${sectionLabel}`,
        headings: extractHeadingsFromMdx(module.body),
        excerpt: capExcerpt(stripMdxToPlainText(module.body)),
        readingTimeLabel: reading.label,
      };
    }),
  ];

  return new Response(JSON.stringify(entries), {
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'public, max-age=300, s-maxage=3600, stale-while-revalidate=86400',
    },
  });
}
