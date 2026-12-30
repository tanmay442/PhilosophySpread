export const prerender = true;

import type { APIContext } from 'astro';
import { getSortedBits, getSortedEssays, getSortedLogicModules } from '../utils/latest';
import { getSiteUrl } from '../utils/site';
import { buildLlmsTxt } from '../utils/feeds';

const MAX_LLMS_ITEMS = 50;

export async function GET({ site }: APIContext) {
  const siteUrl = getSiteUrl(site);
  const [logicModules, essays, bits] = await Promise.all([
    getSortedLogicModules(),
    getSortedEssays(),
    getSortedBits(),
  ]);

  const text = buildLlmsTxt({
    siteUrl,
    logicModules: logicModules.map((module) => ({
      meta: module.data.moduleNumber,
      title: module.data.title,
      url: `/logic-modules/${module.id}/`,
      description: module.data.description,
    })),
    essays: essays.slice(0, MAX_LLMS_ITEMS).map((essay) => ({
      title: essay.data.title,
      url: `/essays/${essay.id}/`,
      description: essay.data.description,
    })),
    bits: bits.slice(0, MAX_LLMS_ITEMS).map((bit) => ({
      meta: `Bit ${bit.data.bitNumber}`,
      title: bit.data.title,
      url: `/bits/${bit.id}/`,
      description: bit.data.description,
    })),
  });

  return new Response(text, {
    headers: {
      'Content-Type': 'text/plain; charset=utf-8',
      'Cache-Control': 'public, max-age=300, s-maxage=3600, stale-while-revalidate=86400',
    },
  });
}
