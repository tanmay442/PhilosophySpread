import { getCollection, type CollectionEntry } from 'astro:content';
import {
  sortByDateDesc,
  sortByDateDescThenNumericDesc,
  sortByNumericStringAsc,
  sortByNumericStringDesc,
} from './content-order';

type LatestContent = {
  latestLogic?: CollectionEntry<'logicModules'>;
  latestBit?: CollectionEntry<'bits'>;
  latestEssay?: CollectionEntry<'essays'>;
};

const sortBits = (bits: CollectionEntry<'bits'>[]) =>
  sortByDateDescThenNumericDesc(
    bits,
    (bit) => bit.data.pubDate,
    (bit) => bit.data.bitNumber,
  );

export async function getLatestContent(
  logicModules: CollectionEntry<'logicModules'>[],
  bits: CollectionEntry<'bits'>[],
  essays: CollectionEntry<'essays'>[],
): Promise<LatestContent> {
  const latestLogic = sortByNumericStringDesc<CollectionEntry<'logicModules'>>(
    logicModules,
    (module) => module.data.moduleNumber,
  )[0];
  const latestBit = sortBits(bits)[0];
  const latestEssay = sortByDateDesc<CollectionEntry<'essays'>>(
    essays,
    (essay) => essay.data.pubDate,
  )[0];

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
  return sortBits(bits);
}

export async function getSortedEssays() {
  const essays = await getCollection('essays');
  return sortByDateDesc<CollectionEntry<'essays'>>(essays, (essay) => essay.data.pubDate);
}
