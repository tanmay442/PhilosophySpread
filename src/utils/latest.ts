import { getCollection, type CollectionEntry } from 'astro:content';
import {
  sortBitsByPubDateDesc,
  sortEssaysByPubDateDesc,
  sortByNumericStringAsc,
  sortByNumericStringDesc,
} from './content-order';
import { groupByFacet, groupEntriesByTag } from './facets';
import type { LogicSectionId } from '../constants/logic-modules';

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
