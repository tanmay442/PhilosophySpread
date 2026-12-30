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
    .split(/[\s,.;:!?()[\]{}"'/\\|]+/)
    .map((token) => token.trim())
    .filter((token) => token.length > 0);
  return [...new Set(tokens)];
};

const findWordPrefixIndex = (haystack: string, token: string): number => {
  let offset = 0;
  while (offset <= haystack.length) {
    const index = haystack.indexOf(token, offset);
    if (index === -1) return -1;
    if (index === 0 || /[\s,.;:!?()[\]{}"'/\\|-]/.test(haystack[index - 1])) {
      return index;
    }
    offset = index + 1;
  }
  return -1;
};

const containsWordPrefix = (haystack: string, token: string): boolean =>
  findWordPrefixIndex(haystack, token) !== -1;

const scoreEntry = (
  entry: SearchIndexEntry,
  normalizedQuery: string,
  tokens: readonly string[],
): { score: number; matchedTokens: string[] } => {
  const titleLower = foldText(entry.title);
  const descLower = foldText(entry.description);
  const categoryLower = foldText(entry.category);
  const metaLower = foldText(entry.meta);
  const authorLower = foldText(entry.author ?? '');
  const tagsLower = entry.tags.map((tag) => foldText(tag));
  const headingsLower = entry.headings.map((heading) => foldText(heading));
  const excerptLower = foldText(entry.excerpt);

  let score = 0;
  const matchedTokens: string[] = [];

  if (titleLower === normalizedQuery || metaLower === normalizedQuery) {
    score += 140;
  } else if (titleLower.includes(normalizedQuery)) {
    score += 80;
  }

  if (descLower.includes(normalizedQuery)) {
    score += 35;
  }

  if (headingsLower.some((heading) => heading.includes(normalizedQuery))) {
    score += 40;
  }

  for (const token of tokens) {
    let tokenScore = 0;

    if (titleLower.includes(token)) {
      tokenScore += containsWordPrefix(titleLower, token) ? 38 : 28;
    }
    if (tagsLower.some((tag) => tag === token || tag.includes(token))) {
      tokenScore += 28;
    }
    if (categoryLower.includes(token) || metaLower.includes(token)) {
      tokenScore += 26;
    }
    if (authorLower && authorLower.includes(token)) {
      tokenScore += 20;
    }
    if (headingsLower.some((heading) => heading.includes(token))) {
      tokenScore += 22;
    }
    if (descLower.includes(token)) {
      tokenScore += 16;
    }
    if (containsWordPrefix(excerptLower, token)) {
      tokenScore += 10;
    }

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

export function splitHighlightSegments(
  text: string,
  tokens: readonly string[],
): HighlightSegment[] {
  const validTokens = tokens
    .map((token) => token.trim())
    .filter((token) => token.length >= 2)
    .sort((a, b) => b.length - a.length);

  if (!text || validTokens.length === 0) {
    return [{ text, match: false }];
  }

  const escaped = validTokens.map((token) => token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  const regex = new RegExp(`(${escaped.join('|')})`, 'gi');
  const segments: HighlightSegment[] = [];
  let lastIndex = 0;

  for (const match of text.matchAll(regex)) {
    const index = match.index ?? 0;
    if (index > lastIndex) {
      segments.push({ text: text.slice(lastIndex, index), match: false });
    }
    segments.push({ text: match[0], match: true });
    lastIndex = index + match[0].length;
  }

  if (lastIndex < text.length) {
    segments.push({ text: text.slice(lastIndex), match: false });
  }

  return segments.length > 0 ? segments : [{ text, match: false }];
}
