import { getCollection, type CollectionEntry } from 'astro:content';
import {
  sortBitsByPubDateDesc,
  sortEssaysByPubDateDesc,
  sortByNumericStringAsc,
  sortByNumericStringDesc,
} from './content-order';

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

export async function getSortedLogicModules() {
  const modules = await getCollection('logicModules');
  return sortByNumericStringAsc<CollectionEntry<'logicModules'>>(
    modules,
    (module) => module.data.moduleNumber,
  );
}

export async function getSortedBits() {
  const bits = await getCollection('bits');
  return sortBitsByPubDateDesc(bits);
}

export async function getSortedEssays() {
  const essays = await getCollection('essays');
  return sortEssaysByPubDateDesc(essays);
}
