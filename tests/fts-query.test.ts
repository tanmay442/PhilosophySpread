import assert from 'node:assert/strict';
import test from 'node:test';
import { buildFts5MatchQuery, buildTypedFts5MatchQuery } from '../src/utils/fts-query.ts';

const CONTENT_COLS = '{author_name title description category tags headings body_text}';

test('buildFts5MatchQuery quotes, prefixes, and scopes tokens to content columns', () => {
  const result = buildFts5MatchQuery('Logical Fallacies');
  assert.equal(result.matchQuery, `${CONTENT_COLS} : ("logical"* "fallacies"*)`);
  assert.deepEqual(result.tokens, ['logical', 'fallacies']);
  assert.equal(result.tooShort, false);
});

test('buildFts5MatchQuery folds diacritics and strips FTS5 operators/punctuation', () => {
  const result = buildFts5MatchQuery('Gödel: NOT ("incompleteness" OR NEAR/2) ^title');
  assert.deepEqual(result.tokens, ['godel', 'not', 'incompleteness', 'or', 'near', '2', 'title']);
  assert.equal(
    result.matchQuery,
    `${CONTENT_COLS} : ("godel"* "not"* "incompleteness"* "or"* "near"* "2"* "title"*)`,
  );
  assert.equal(result.tooShort, false);
});

test('buildFts5MatchQuery deduplicates tokens and enforces max 8 tokens', () => {
  const result = buildFts5MatchQuery('one two three four five six seven eight nine ten one');
  assert.equal(result.tokens.length, 8);
  assert.deepEqual(result.tokens, ['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight']);
});

test('buildFts5MatchQuery rejects blank, symbol-only, and 1-char queries to avoid full-corpus scans', () => {
  assert.deepEqual(buildFts5MatchQuery('   '), { matchQuery: '', tokens: [], tooShort: false });
  assert.deepEqual(buildFts5MatchQuery('*** "" () : ^'), { matchQuery: '', tokens: [], tooShort: false });
  assert.deepEqual(buildFts5MatchQuery('a'), { matchQuery: '', tokens: [], tooShort: true });
  assert.deepEqual(buildFts5MatchQuery('  z  '), { matchQuery: '', tokens: [], tooShort: true });
  assert.equal(buildFts5MatchQuery('ai').tooShort, false);
});

test('buildTypedFts5MatchQuery intersects with indexed type_token column', () => {
  const base = buildFts5MatchQuery('logic').matchQuery;
  assert.equal(buildTypedFts5MatchQuery(base, 'essay'), `type_token : "essay" AND (${base})`);
  assert.equal(buildTypedFts5MatchQuery(base, 'bit'), `type_token : "bit" AND (${base})`);
  assert.equal(
    buildTypedFts5MatchQuery(base, 'logic-module'),
    `type_token : "logic_module" AND (${base})`,
  );
});
