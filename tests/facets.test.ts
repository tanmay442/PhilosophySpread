import assert from 'node:assert/strict';
import test from 'node:test';
import { CONTENT_TAGS } from '../src/constants/content-tags.ts';
import {
  createTagSlugMap,
  getTagCounts,
  groupByFacet,
  groupEntriesByTag,
  slugifyTag,
} from '../src/utils/facets.ts';

test('slugifyTag produces lowercase hyphenated slugs', () => {
  assert.equal(slugifyTag('Philosophy of Mind'), 'philosophy-of-mind');
  assert.equal(slugifyTag('Political Philosophy'), 'political-philosophy');
  assert.equal(slugifyTag('Logic'), 'logic');
  assert.equal(slugifyTag('  Ethics  '), 'ethics');
});

test('slugifyTag rejects tags with no slug-safe characters', () => {
  assert.throws(() => slugifyTag('---'), /URL slug/);
  assert.throws(() => slugifyTag(''), /URL slug/);
});

test('createTagSlugMap maps every configured tag without collisions', () => {
  const slugByTag = createTagSlugMap(CONTENT_TAGS);
  assert.equal(slugByTag.size, CONTENT_TAGS.length);
  assert.equal(slugByTag.get('Philosophy of Mind'), 'philosophy-of-mind');
  assert.equal(slugByTag.get('East Asian Philosophy'), 'east-asian-philosophy');
  assert.equal(slugByTag.get('Ontology'), 'ontology');
});

test('createTagSlugMap rejects colliding tag names', () => {
  assert.throws(() => createTagSlugMap(['Ethics', 'ethics']), /collide/);
});

test('getTagCounts orders by count desc then tag name asc', () => {
  const counts = getTagCounts([
    { data: { tags: ['Logic', 'Ethics'] } },
    { data: { tags: ['Ethics'] } },
    { data: { tags: ['Logic', 'Stoicism'] } },
  ]);

  assert.deepEqual(counts, [
    { tag: 'Ethics', slug: 'ethics', count: 2 },
    { tag: 'Logic', slug: 'logic', count: 2 },
    { tag: 'Stoicism', slug: 'stoicism', count: 1 },
  ]);
});

test('groupEntriesByTag buckets entries preserving input order', () => {
  const grouped = groupEntriesByTag([
    { id: 'newer', data: { tags: ['Ethics'] } },
    { id: 'older', data: { tags: ['Ethics', 'Logic'] } },
    { id: 'other', data: { tags: ['Logic'] } },
  ]);

  assert.deepEqual(
    grouped.get('Ethics')?.map((entry) => entry.id),
    ['newer', 'older'],
  );
  assert.deepEqual(
    grouped.get('Logic')?.map((entry) => entry.id),
    ['older', 'other'],
  );
});

test('groupByFacet buckets logic modules preserving input order', () => {
  const grouped = groupByFacet(
    [
      { id: 'l02', data: { difficulty: 'Beginner', section: 'formal-logic' } },
      { id: 'l01', data: { difficulty: 'Beginner', section: 'formal-logic' } },
      { id: 'l05', data: { difficulty: 'Intermediate', section: 'informal-reasoning' } },
    ],
    (module) => module.data.difficulty,
  );

  assert.deepEqual(
    grouped.get('Beginner')?.map((module) => module.id),
    ['l02', 'l01'],
  );
  assert.deepEqual(
    grouped.get('Intermediate')?.map((module) => module.id),
    ['l05'],
  );
});
