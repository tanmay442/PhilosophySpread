const MAX_QUERY_TOKENS = 8;
const MAX_QUERY_LENGTH = 120;

const foldForFts = (value: string): string =>
  value
    .slice(0, MAX_QUERY_LENGTH)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();

/**
 * Converts untrusted user input into a safe SQLite FTS5 MATCH expression.
 * Strips FTS5 syntax metacharacters, quotes every token, and appends `*` for prefix search.
 */
export function buildFts5MatchQuery(rawQuery: string): { matchQuery: string; tokens: string[] } {
  const folded = foldForFts(rawQuery).trim();
  if (!folded) {
    return { matchQuery: '', tokens: [] };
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
    return { matchQuery: '', tokens: [] };
  }

  const matchQuery = tokens.map((token) => `"${token.replaceAll('"', '')}"*`).join(' ');
  return { matchQuery, tokens };
}
