const MAX_QUERY_TOKENS = 8;
const MAX_QUERY_LENGTH = 120;
export const MIN_SEARCH_QUERY_LENGTH = 2;

const foldForFts = (value: string): string =>
  value
    .slice(0, MAX_QUERY_LENGTH)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();

/**
 * Converts untrusted user input into a safe SQLite FTS5 MATCH expression.
 * Enforces a minimum query length of 2 characters to prevent full-corpus 1-letter scans,
 * strips FTS5 metacharacters, quotes every token, and appends `*` for prefix search.
 */
export function buildFts5MatchQuery(rawQuery: string): {
  matchQuery: string;
  tokens: string[];
  tooShort: boolean;
} {
  const folded = foldForFts(rawQuery).trim();
  if (!folded) {
    return { matchQuery: '', tokens: [], tooShort: false };
  }

  const tokens = [
    ...new Set(
      folded
        .split(/[^\p{L}\p{N}]+/u)
        .map((token) => token.trim())
        .filter((token) => token.length > 0),
    ),
  ].slice(0, MAX_QUERY_TOKENS);

  if (tokens.length === 0) {
    return { matchQuery: '', tokens: [], tooShort: false };
  }

  const totalTokenChars = tokens.reduce((sum, token) => sum + token.length, 0);
  if (totalTokenChars < MIN_SEARCH_QUERY_LENGTH) {
    return { matchQuery: '', tokens: [], tooShort: true };
  }

  const terms = tokens.map((token) => `"${token.replaceAll('"', '')}"*`).join(' ');
  // Scope user terms to the 7 content columns so internal `type_token` values
  // ('essay', 'bit', 'logic_module') never cause false-positive matches (e.g. "mo", "lo", "es", "bi").
  const matchQuery = `{author_name title description category tags headings body_text} : (${terms})`;
  return { matchQuery, tokens, tooShort: false };
}

/**
 * Intersects a safe FTS5 query with the indexed `type_token` column inside FTS5
 * so filtered searches never scan unrelated content types.
 */
export function buildTypedFts5MatchQuery(
  matchQuery: string,
  typeFilter: 'essay' | 'bit' | 'logic-module',
): string {
  const token = typeFilter === 'logic-module' ? 'logic_module' : typeFilter;
  return `type_token : "${token}" AND (${matchQuery})`;
}
