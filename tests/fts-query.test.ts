import assert from 'node:assert/strict';
import test from 'node:test';
import { buildFts5MatchQuery } from '../src/utils/fts-query.ts';

test('buildFts5MatchQuery quotes and prefixes safe tokens', () => {
  const result = buildFts5MatchQuery('Logical Fallacies');
  assert.equal(result.matchQuery, '"logical"* "fallacies"*');
  assert.deepEqual(result.tokens, ['logical', 'fallacies']);
});

test('buildFts5MatchQuery folds diacritics and strips FTS5 operators/punctuation', () => {
  const result = buildFts5MatchQuery('Gödel: NOT ("incompleteness" OR NEAR/2) ^title');
  assert.deepEqual(result.tokens, ['godel', 'not', 'incompleteness', 'or', 'near', '2', 'title']);
  assert.equal(
    result.matchQuery,
    '"godel"* "not"* "incompleteness"* "or"* "near"* "2"* "title"*',
  );
});

test('buildFts5MatchQuery deduplicates tokens and enforces max 8 tokens', () => {
  const result = buildFts5MatchQuery('one two three four five six seven eight nine ten one');
  assert.equal(result.tokens.length, 8);
  assert.deepEqual(result.tokens, ['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight']);
});

test('buildFts5MatchQuery returns empty output for blank or symbol-only input', () => {
  assert.deepEqual(buildFts5MatchQuery('   '), { matchQuery: '', tokens: [] });
  assert.deepEqual(buildFts5MatchQuery('*** "" () : ^'), { matchQuery: '', tokens: [] });
});
