type SearchItemType = 'essay' | 'bit' | 'logic-module';

export type SearchTypeFilter = SearchItemType | 'all';

export interface SearchIndexEntry {
  id: string;
  type: SearchItemType;
  url: string;
  title: string;
  description: string;
  category: string;
  tags: string[];
  meta: string;
  author?: string;
  pubDate?: string;
  headings: string[];
  excerpt: string;
}

export interface SearchResult {
  entry: SearchIndexEntry;
  score: number;
  snippet: string;
  matchedTokens: string[];
}

interface HighlightSegment {
  text: string;
  match: boolean;
}

export const SEARCH_TYPE_LABELS: Readonly<Record<SearchTypeFilter, string>> = {
  all: 'All',
  essay: 'Essays',
  bit: 'Idea-Bits',
  'logic-module': 'Logic and Reasoning',
};

const foldText = (value: string): string =>
  value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

const normalizeSearchQuery = (query: string): string =>
  foldText(query).trim().replace(/\s+/g, ' ');

const tokenizeQuery = (query: string): string[] => {
  const normalized = normalizeSearchQuery(query);
  if (!normalized) {
    return [];
  }
  const tokens = normalized
    .split(/[^\p{L}\p{N}\p{S}-]+/u)
    .map((token) => token.trim())
    .filter((token) => token.length > 0);
  return [...new Set(tokens)];
};

const WORD_BOUNDARY_RE = /[\s\p{P}]/u;

const findWordPrefixIndex = (haystack: string, token: string): number => {
  let offset = 0;
  while (offset <= haystack.length) {
    const index = haystack.indexOf(token, offset);
    if (index === -1) return -1;
    if (index === 0 || WORD_BOUNDARY_RE.test(haystack[index - 1])) {
      return index;
    }
    offset = index + 1;
  }
  return -1;
};

const containsWordPrefix = (haystack: string, token: string): boolean =>
  findWordPrefixIndex(haystack, token) !== -1;

interface FoldedEntryFields {
  title: string;
  desc: string;
  category: string;
  meta: string;
  author: string;
  tags: string[];
  headings: string[];
  excerpt: string;
}

const foldEntryFields = (entry: SearchIndexEntry): FoldedEntryFields => ({
  title: foldText(entry.title),
  desc: foldText(entry.description),
  category: foldText(entry.category),
  meta: foldText(entry.meta),
  author: foldText(entry.author ?? ''),
  tags: entry.tags.map(foldText),
  headings: entry.headings.map(foldText),
  excerpt: foldText(entry.excerpt),
});

const scorePhraseMatches = (fields: FoldedEntryFields, normalizedQuery: string): number => {
  let score = 0;
  if (fields.title === normalizedQuery || fields.meta === normalizedQuery) {
    score += 140;
  } else if (fields.title.includes(normalizedQuery)) {
    score += 80;
  }
  if (fields.desc.includes(normalizedQuery)) score += 35;
  if (fields.headings.some((heading) => heading.includes(normalizedQuery))) score += 40;
  return score;
};

const scoreTokenMatch = (fields: FoldedEntryFields, token: string): number => {
  let score = 0;
  if (fields.title.includes(token)) {
    score += containsWordPrefix(fields.title, token) ? 38 : 28;
  }
  if (fields.tags.some((tag) => tag === token || tag.includes(token))) score += 28;
  if (fields.category.includes(token) || fields.meta.includes(token)) score += 26;
  if (fields.author && fields.author.includes(token)) score += 20;
  if (fields.headings.some((heading) => heading.includes(token))) score += 22;
  if (fields.desc.includes(token)) score += 16;
  if (containsWordPrefix(fields.excerpt, token)) score += 10;
  return score;
};

const scoreEntry = (
  entry: SearchIndexEntry,
  normalizedQuery: string,
  tokens: readonly string[],
): { score: number; matchedTokens: string[] } => {
  const fields = foldEntryFields(entry);
  let score = scorePhraseMatches(fields, normalizedQuery);
  const matchedTokens: string[] = [];

  for (const token of tokens) {
    const tokenScore = scoreTokenMatch(fields, token);
    if (tokenScore > 0) {
      matchedTokens.push(token);
      score += tokenScore;
    }
  }

  if (tokens.length > 1 && matchedTokens.length === tokens.length) {
    score += 35;
  }

  return { score, matchedTokens };
};

const buildSnippet = (entry: SearchIndexEntry, tokens: readonly string[]): string => {
  const maxSnippetLength = 190;
  const descLower = foldText(entry.description);

  if (tokens.some((token) => descLower.includes(token)) || !entry.excerpt) {
    return entry.description;
  }

  const excerptLower = foldText(entry.excerpt);
  let earliestMatch = -1;
  for (const token of tokens) {
    const idx = findWordPrefixIndex(excerptLower, token);
    if (idx !== -1 && (earliestMatch === -1 || idx < earliestMatch)) {
      earliestMatch = idx;
    }
  }

  if (earliestMatch === -1) {
    return entry.description;
  }

  const start = Math.max(0, earliestMatch - 60);
  const end = Math.min(entry.excerpt.length, start + maxSnippetLength);
  const rawSlice = entry.excerpt.slice(start, end).trim();
  const prefix = start > 0 ? '…' : '';
  const suffix = end < entry.excerpt.length ? '…' : '';
  return `${prefix}${rawSlice}${suffix}`;
};

export function searchEntries(
  entries: readonly SearchIndexEntry[],
  query: string,
  typeFilter: SearchTypeFilter = 'all',
): SearchResult[] {
  const normalizedQuery = normalizeSearchQuery(query);
  const tokens = tokenizeQuery(normalizedQuery);
  const filteredEntries =
    typeFilter === 'all' ? entries : entries.filter((entry) => entry.type === typeFilter);

  if (tokens.length === 0) {
    return [];
  }

  const results: SearchResult[] = [];
  for (const entry of filteredEntries) {
    const { score, matchedTokens } = scoreEntry(entry, normalizedQuery, tokens);
    // For multi-word queries, require at least half the tokens (rounded up) to match so noise stays low.
    const requiredMatches = Math.ceil(tokens.length / 2);
    if (score > 0 && matchedTokens.length >= requiredMatches) {
      results.push({
        entry,
        score,
        snippet: buildSnippet(entry, matchedTokens),
        matchedTokens,
      });
    }
  }

  return results.sort((a, b) => b.score - a.score || a.entry.title.localeCompare(b.entry.title));
}

export function countResultsByType(
  entries: readonly SearchIndexEntry[],
  query: string,
): Record<SearchTypeFilter, number> {
  const allResults = searchEntries(entries, query, 'all');
  const counts: Record<SearchTypeFilter, number> = {
    all: allResults.length,
    essay: 0,
    bit: 0,
    'logic-module': 0,
  };

  for (const result of allResults) {
    counts[result.entry.type] += 1;
  }

  return counts;
}

const buildFoldedIndexMap = (text: string): { folded: string; indexMap: number[] } => {
  let folded = '';
  const indexMap: number[] = [];

  for (let i = 0; i < text.length; ) {
    const cp = text.codePointAt(i)!;
    const rawChar = String.fromCodePoint(cp);
    const charLen = rawChar.length;
    const foldedChar = foldText(rawChar);
    for (let k = 0; k < foldedChar.length; k++) {
      folded += foldedChar[k];
      indexMap.push(i);
    }
    i += charLen;
  }
  indexMap.push(text.length);

  return { folded, indexMap };
};

export function splitHighlightSegments(
  text: string,
  tokens: readonly string[],
): HighlightSegment[] {
  const validTokens = [...new Set(tokens.map((token) => foldText(token).trim()).filter((token) => token.length >= 2))]
    .sort((a, b) => b.length - a.length);

  if (!text || validTokens.length === 0) {
    return [{ text, match: false }];
  }

  const { folded, indexMap } = buildFoldedIndexMap(text);
  const escaped = validTokens.map((token) => token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  const regex = new RegExp(`(${escaped.join('|')})`, 'gi');
  const segments: HighlightSegment[] = [];
  let lastOrigIndex = 0;

  for (const match of folded.matchAll(regex)) {
    const foldedStart = match.index ?? 0;
    const foldedEnd = foldedStart + match[0].length;
    const origStart = indexMap[foldedStart] ?? text.length;
    const origEnd = indexMap[foldedEnd] ?? text.length;

    if (origStart > lastOrigIndex) {
      segments.push({ text: text.slice(lastOrigIndex, origStart), match: false });
    }
    if (origEnd > origStart) {
      segments.push({ text: text.slice(origStart, origEnd), match: true });
      lastOrigIndex = origEnd;
    }
  }

  if (lastOrigIndex < text.length) {
    segments.push({ text: text.slice(lastOrigIndex), match: false });
  }

  return segments.length > 0 ? segments : [{ text, match: false }];
}
