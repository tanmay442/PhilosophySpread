import { getCollection, type CollectionEntry } from 'astro:content';
import {
  sortBitsByPubDateDesc,
  sortEssaysByPubDateDesc,
  sortByNumericStringAsc,
  sortByNumericStringDesc,
} from './content-order';
import { groupByFacet, groupEntriesByTag } from './facets';
import { getLogicSectionLabel, type LogicSectionId } from '../constants/logic-modules';
import type { ContentGraphNode } from './related-content';

type LatestContent = {
  latestLogic?: CollectionEntry<'logicModules'>;
  latestBit?: CollectionEntry<'bits'>;
  latestEssay?: CollectionEntry<'essays'>;
};

export async function getLatestContent(
  logicModules: CollectionEntry<'logicModules'>[],
  bits: CollectionEntry<'bits'>[],
  essays: CollectionEntry<'essays'>[],
): Promise<LatestContent> {
  const latestLogic = sortByNumericStringDesc<CollectionEntry<'logicModules'>>(
    logicModules,
    (module) => module.data.moduleNumber,
  )[0];
  const latestBit = sortBitsByPubDateDesc(bits)[0];
  const latestEssay = sortEssaysByPubDateDesc(essays)[0];

  return { latestLogic, latestBit, latestEssay };
}

export async function getSortedLogicModules(): Promise<CollectionEntry<'logicModules'>[]> {
  const modules = await getCollection(
    'logicModules',
    (entry: CollectionEntry<'logicModules'>) => !entry.data.draft,
  );
  return sortByNumericStringAsc<CollectionEntry<'logicModules'>>(
    modules,
    (module) => module.data.moduleNumber,
  );
}

export async function getSortedBits(): Promise<CollectionEntry<'bits'>[]> {
  const bits = await getCollection('bits', (entry: CollectionEntry<'bits'>) => !entry.data.draft);
  return sortBitsByPubDateDesc(bits);
}

export async function getSortedEssays(): Promise<CollectionEntry<'essays'>[]> {
  const essays = await getCollection(
    'essays',
    (entry: CollectionEntry<'essays'>) => !entry.data.draft,
  );
  return sortEssaysByPubDateDesc(essays);
}

export async function getEssaysByTag() {
  return groupEntriesByTag(await getSortedEssays());
}

export async function getBitsByTag() {
  return groupEntriesByTag(await getSortedBits());
}

export async function getLogicModulesBySection() {
  return groupByFacet(await getSortedLogicModules(), (module) => module.data.section as LogicSectionId);
}

export async function getAllContentGraphNodes(): Promise<ContentGraphNode[]> {
  const [essays, bits, logicModules] = await Promise.all([
    getSortedEssays(),
    getSortedBits(),
    getSortedLogicModules(),
  ]);

  return [
    ...essays.map((essay): ContentGraphNode => ({
      type: 'essay',
      id: essay.id,
      url: `/essays/${essay.id}/`,
      title: essay.data.title,
      description: essay.data.description,
      meta: `Essay · ${essay.data.category}`,
      category: essay.data.category,
      tags: essay.data.tags,
      related: essay.data.related,
      body: essay.body,
    })),
    ...bits.map((bit): ContentGraphNode => ({
      type: 'bit',
      id: bit.id,
      url: `/bits/${bit.id}/`,
      title: bit.data.title,
      description: bit.data.description,
      meta: `Bit ${bit.data.bitNumber} · ${bit.data.category}`,
      category: bit.data.category,
      tags: bit.data.tags,
      related: bit.data.related,
      body: bit.body,
    })),
    ...logicModules.map((module): ContentGraphNode => ({
      type: 'logic-module',
      id: module.id,
      url: `/logic-modules/${module.id}/`,
      title: module.data.title,
      description: module.data.description,
      meta: `${module.data.moduleNumber} · ${getLogicSectionLabel(module.data.section)}`,
      category: getLogicSectionLabel(module.data.section),
      tags: [getLogicSectionLabel(module.data.section)],
      section: module.data.section,
      related: module.data.related,
      body: module.body,
    })),
  ];
}
