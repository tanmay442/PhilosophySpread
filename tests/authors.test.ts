import assert from 'node:assert/strict';
import test from 'node:test';
import { z } from 'astro/zod';
import { AUTHOR_IDS, AUTHORS, createAuthorRegistry } from '../src/constants/authors.ts';
import { getAuthorById, getAuthorProfilePath, groupContentByAuthor } from '../src/utils/authors.ts';

const makeEssay = (author: string, title: string) => ({
  id: title,
  data: { author, title },
});

const makeBit = (author: string, bitNumber: string) => ({
  id: `bit-${bitNumber}`,
  data: { author, bitNumber },
});

test('registry accepts zero through four links', () => {
  const registry = createAuthorRegistry([
    { id: 'no-links', name: 'No Links', links: [] },
    { id: 'one-link', name: 'One Link', links: [{ label: 'X', url: 'https://x.com/one' }] },
    {
      id: 'two-links',
      name: 'Two Links',
      links: [
        { label: 'X', url: 'https://x.com/two' },
        { label: 'Web', url: 'https://example.com/two' },
      ],
    },
    {
      id: 'three-links',
      name: 'Three Links',
      links: [
        { label: 'X', url: 'https://x.com/three' },
        { label: 'GitHub', url: 'https://github.com/three' },
        { label: 'Web', url: 'https://example.com/three' },
      ],
    },
    {
      id: 'four-links',
      name: 'Four Links',
      links: [
        { label: 'X', url: 'https://x.com/four' },
        { label: 'GitHub', url: 'https://github.com/four' },
        { label: 'Web', url: 'https://example.com/four' },
        { label: 'Buy Me a Coffee', url: 'https://buymeacoffee.com/four' },
      ],
    },
  ]);

  assert.equal(registry.get('no-links')?.links.length, 0);
  assert.equal(registry.get('one-link')?.links.length, 1);
  assert.equal(registry.get('two-links')?.links.length, 2);
  assert.equal(registry.get('three-links')?.links.length, 3);
  assert.equal(registry.get('four-links')?.links.length, 4);
});

test('registry rejects duplicate ids, a fifth link, bad slugs, and non-http urls', () => {
  assert.throws(
    () =>
      createAuthorRegistry([
        { id: 'dup', name: 'First', links: [] },
        { id: 'dup', name: 'Second', links: [] },
      ]),
    /Duplicate author id/,
  );
  assert.throws(
    () =>
      createAuthorRegistry([
        {
          id: 'five-links',
          name: 'Five Links',
          // @ts-expect-error runtime limit is under test
          links: [
            { label: 'A', url: 'https://a.example.com' },
            { label: 'B', url: 'https://b.example.com' },
            { label: 'C', url: 'https://c.example.com' },
            { label: 'D', url: 'https://d.example.com' },
            { label: 'E', url: 'https://e.example.com' },
          ],
        },
      ]),
  );
  assert.throws(
    () => createAuthorRegistry([{ id: 'Not A Slug', name: 'Bad', links: [] }]),
  );
  assert.throws(
    () =>
      createAuthorRegistry([
        { id: 'bad-url', name: 'Bad Url', links: [{ label: 'X', url: 'javascript:alert(1)' }] },
      ]),
  );
});

test('author id enum accepts registry ids and rejects unknown ids', () => {
  const authorIdSchema = z.enum(AUTHOR_IDS);
  assert.equal(authorIdSchema.safeParse(AUTHORS[0]?.id).success, true);
  assert.equal(authorIdSchema.safeParse('guest-writer').success, false);
  assert.equal(authorIdSchema.safeParse('Tanmay Goel').success, false);
  assert.equal(authorIdSchema.safeParse('toString').success, false);
});

test('getAuthorById resolves names and rejects unknown ids', () => {
  assert.equal(getAuthorById('tanmay-goel').name, 'Tanmay Goel');
  assert.throws(() => getAuthorById('guest-writer'), /Unknown author id/);
});

test('getAuthorProfilePath uses the trailing-slash policy', () => {
  assert.equal(getAuthorProfilePath('tanmay-goel'), '/authors/tanmay-goel/');
});

test('groupContentByAuthor buckets entries by author and preserves input order', () => {
  const grouped = groupContentByAuthor(
    [makeEssay('tanmay-goel', 'newer'), makeEssay('tanmay-goel', 'older')] as never,
    [makeBit('tanmay-goel', '02'), makeBit('tanmay-goel', '01')] as never,
  );

  const authored = grouped.get('tanmay-goel');
  assert.deepEqual(
    authored?.essays.map((essay) => essay.data.title),
    ['newer', 'older'],
  );
  assert.deepEqual(
    authored?.bits.map((bit) => bit.data.bitNumber),
    ['02', '01'],
  );
});
