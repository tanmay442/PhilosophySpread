import assert from 'node:assert/strict';
import test from 'node:test';
import {
  countResultsByType,
  searchEntries,
  splitHighlightSegments,
  type SearchIndexEntry,
} from '../src/utils/search.ts';

const SAMPLE_ENTRIES: SearchIndexEntry[] = [
  {
    id: 'logic-module:module04-logicalfallacies',
    type: 'logic-module',
    url: '/logic-modules/module04-logicalfallacies/',
    title: 'A Guide to Logical Fallacies',
    description: 'Identify common errors in reasoning and strengthen your arguments.',
    category: 'Informal & Critical Reasoning',
    tags: ['Informal & Critical Reasoning', 'Beginner', 'L-04'],
    meta: 'L-04 · Informal & Critical Reasoning',
    headings: ['What is a Fallacy?', 'Formal Fallacies', 'Straw Man'],
    excerpt: 'An ad hominem attacks the speaker instead of the argument itself.',
  },
  {
    id: 'essay:architecture-of-thought',
    type: 'essay',
    url: '/essays/architecture-of-thought/',
    title: 'The Architecture of Thought: Why to Use Logic',
    description: 'Propositional form strips away ambiguity to reveal hidden argument structure.',
    category: 'Logic',
    tags: ['Logic'],
    meta: 'Essay · Logic',
    author: 'Tanmay Goel',
    headings: ['Why Logic Matters'],
    excerpt: 'Careful reasoning helps avoid fallacies and emotional manipulation.',
  },
  {
    id: 'bit:trolley-problem',
    type: 'bit',
    url: '/bits/trolley-problem/',
    title: 'The Trolley Problem',
    description: 'Is a life saved by turning a wheel different from pushing someone?',
    category: 'Trolley Problem',
    tags: ['Ethics', 'Utilitarianism'],
    meta: 'Bit 01 · Trolley Problem',
    author: 'Tanmay Goel',
    headings: [],
    excerpt: 'Utilitarianism clashes with deontological moral constraints.',
  },
];

test('searchEntries ranks direct title matches ahead of body mentions', () => {
  const results = searchEntries(SAMPLE_ENTRIES, 'fallacies');
  assert.equal(results.length, 2);
  assert.equal(results[0]?.entry.id, 'logic-module:module04-logicalfallacies');
  assert.equal(results[1]?.entry.id, 'essay:architecture-of-thought');
});

test('searchEntries supports module numbers, body excerpts, and type filters', () => {
  assert.equal(searchEntries(SAMPLE_ENTRIES, 'L-04')[0]?.entry.type, 'logic-module');

  const bodyMatch = searchEntries(SAMPLE_ENTRIES, 'deontological');
  assert.equal(bodyMatch.length, 1);
  assert.equal(bodyMatch[0]?.entry.id, 'bit:trolley-problem');
  assert.equal(bodyMatch[0]?.snippet.toLowerCase().includes('deontological'), true);

  assert.equal(searchEntries(SAMPLE_ENTRIES, 'logic', 'essay').length, 1);
  assert.equal(searchEntries(SAMPLE_ENTRIES, 'logic', 'bit').length, 0);
  assert.deepEqual(searchEntries(SAMPLE_ENTRIES, '   '), []);
});

test('countResultsByType aggregates counts across all content types', () => {
  const counts = countResultsByType(SAMPLE_ENTRIES, 'logic');
  assert.deepEqual(counts, {
    all: 2,
    essay: 1,
    bit: 0,
    'logic-module': 1,
  });
});

test('splitHighlightSegments splits text without losing characters', () => {
  const segments = splitHighlightSegments('Formal Fallacies and logic', ['fallacies', 'logic']);
  assert.deepEqual(segments, [
    { text: 'Formal ', match: false },
    { text: 'Fallacies', match: true },
    { text: ' and ', match: false },
    { text: 'logic', match: true },
  ]);
});

test('searchEntries matches diacritic-folded names and Unicode punctuation boundaries', () => {
  const entries: SearchIndexEntry[] = [
    {
      id: 'essay:godel',
      type: 'essay',
      url: '/essays/godel/',
      title: 'Gödel and Completeness',
      description: 'Formal systems and incompleteness.',
      category: 'Logic',
      tags: ['Logic'],
      meta: 'Essay · Logic',
      headings: [],
      excerpt: 'Kurt Gödel proved incompleteness across variables—genre and axioms.',
    },
  ];
  assert.equal(searchEntries(entries, 'godel').length, 1);
  assert.equal(searchEntries(entries, 'Gödel').length, 1);
  assert.equal(searchEntries(entries, 'genre').length, 1);
  assert.deepEqual(splitHighlightSegments('Gödel and Completeness', ['godel']), [
    { text: 'Gödel', match: true },
    { text: ' and Completeness', match: false },
  ]);
});
