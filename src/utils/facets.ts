const FACET_SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export const slugifyTag = (tag: string): string => {
  const slug = tag
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  if (!FACET_SLUG_PATTERN.test(slug)) {
    throw new Error(`Cannot derive a URL slug from tag "${tag}".`);
  }
  return slug;
};

export const createTagSlugMap = (tags: readonly string[]): ReadonlyMap<string, string> => {
  const slugByTag = new Map<string, string>();
  const tagBySlug = new Map<string, string>();

  for (const tag of tags) {
    const slug = slugifyTag(tag);
    const existingTag = tagBySlug.get(slug);
    if (existingTag !== undefined && existingTag !== tag) {
      throw new Error(`Tags "${existingTag}" and "${tag}" collide on slug "${slug}".`);
    }
    slugByTag.set(tag, slug);
    tagBySlug.set(slug, tag);
  }

  return slugByTag;
};

export interface TagCount {
  tag: string;
  slug: string;
  count: number;
}

export const groupByFacet = <T, K extends string>(
  entries: readonly T[],
  getFacetValue: (entry: T) => K,
): Map<K, T[]> => {
  const grouped = new Map<K, T[]>();
  for (const entry of entries) {
    const facetValue = getFacetValue(entry);
    const bucket = grouped.get(facetValue);
    if (bucket) {
      bucket.push(entry);
    } else {
      grouped.set(facetValue, [entry]);
    }
  }
  return grouped;
};

export const groupEntriesByTag = <T extends { data: { tags: readonly string[] } }>(
  entries: readonly T[],
): Map<string, T[]> => {
  const grouped = new Map<string, T[]>();
  for (const entry of entries) {
    for (const tag of entry.data.tags) {
      const bucket = grouped.get(tag);
      if (bucket) {
        bucket.push(entry);
      } else {
        grouped.set(tag, [entry]);
      }
    }
  }
  return grouped;
};

export const getTagCounts = <T extends { data: { tags: readonly string[] } }>(
  entries: readonly T[],
): TagCount[] => {
  const counts = new Map<string, number>();
  for (const entry of entries) {
    for (const tag of entry.data.tags) {
      counts.set(tag, (counts.get(tag) ?? 0) + 1);
    }
  }

  return [...counts.entries()]
    .map(([tag, count]) => ({ tag, slug: slugifyTag(tag), count }))
    .sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag));
};
