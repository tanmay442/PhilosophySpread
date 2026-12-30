import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { AUTHORS_BY_ID } from '../src/constants/authors.ts';
import { CONTENT_TAGS } from '../src/constants/content-tags.ts';
import { LOGIC_SECTION_IDS } from '../src/constants/logic-modules.ts';
import { extractInternalLinks } from '../src/utils/reading.ts';
import { extractImageStem } from '../src/utils/seo.ts';

const ROOT = process.cwd();
const CONTENT_DIR = path.join(ROOT, 'src', 'content');
const EDITORIAL_ASSETS_DIR = path.join(ROOT, 'src', 'assets', 'editorial');

interface ParsedEntry {
  id: string;
  collection: 'essays' | 'bits' | 'logic-modules';
  frontmatter: Record<string, string | string[]>;
  body: string;
}

const stripQuotes = (raw: string): string => raw.trim().replace(/^["']|["']$/g, '');

const parseFrontmatter = (source: string): { frontmatter: Record<string, string | string[]>; body: string } => {
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(source);
  assert.ok(match, 'Content file must begin with YAML frontmatter');
  const [, rawFm, body] = match;
  const frontmatter: Record<string, string | string[]> = {};
  let activeListKey: string | null = null;

  for (const line of rawFm.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;

    if (activeListKey && trimmed.startsWith('- ')) {
      const current = frontmatter[activeListKey];
      if (Array.isArray(current)) {
        current.push(stripQuotes(trimmed.slice(2)));
      }
      continue;
    }

    activeListKey = null;
    const colonIdx = trimmed.indexOf(':');
    if (colonIdx === -1) continue;
    const key = trimmed.slice(0, colonIdx).trim();
    const rawValue = trimmed.slice(colonIdx + 1).trim();

    if (rawValue === '') {
      frontmatter[key] = [];
      activeListKey = key;
    } else if (rawValue.startsWith('[') && rawValue.endsWith(']')) {
      const inner = rawValue.slice(1, -1).trim();
      frontmatter[key] = inner
        ? inner.split(',').map((item) => stripQuotes(item)).filter(Boolean)
        : [];
    } else {
      frontmatter[key] = stripQuotes(rawValue);
    }
  }

  return { frontmatter, body };
};

const isDraftEntry = (entry: ParsedEntry): boolean => entry.frontmatter.draft === 'true';

const loadCollection = (collection: 'essays' | 'bits' | 'logic-modules'): ParsedEntry[] => {
  const dir = path.join(CONTENT_DIR, collection);
  return readdirSync(dir)
    .filter((file) => file.endsWith('.mdx'))
    .map((file) => {
      const id = file.replace(/\.mdx$/, '');
      const source = readFileSync(path.join(dir, file), 'utf-8');
      const { frontmatter, body } = parseFrontmatter(source);
      return { id, collection, frontmatter, body };
    });
};

const assertValidTags = (entry: ParsedEntry, label: string, validTagSet: ReadonlySet<string>): void => {
  const tags = Array.isArray(entry.frontmatter.tags) ? entry.frontmatter.tags : [];
  assert.ok(tags.length >= 1 && tags.length <= 3, `${label} "${entry.id}" must define 1 to 3 tags (found ${tags.length})`);
  assert.equal(new Set(tags).size, tags.length, `${label} "${entry.id}" has duplicate tags`);
  for (const tag of tags) {
    assert.ok(validTagSet.has(tag), `${label} "${entry.id}" uses unlisted tag "${tag}"`);
  }
};

test('essays maintain valid authors, tags, and editorial image assets', () => {
  const essays = loadCollection('essays');
  assert.ok(essays.length > 0, 'Expected at least one essay');

  const validTagSet = new Set<string>(CONTENT_TAGS);
  const editorialStems = new Set(
    readdirSync(EDITORIAL_ASSETS_DIR).map((file) => extractImageStem(file)),
  );

  for (const essay of essays) {
    const author = String(essay.frontmatter.author ?? '');
    assert.ok(AUTHORS_BY_ID.has(author), `Essay "${essay.id}" references unknown author "${author}"`);
    assertValidTags(essay, 'Essay', validTagSet);

    const imageSrc = String(essay.frontmatter.imageSrc ?? '');
    const stem = extractImageStem(imageSrc);
    assert.ok(
      editorialStems.has(stem),
      `Essay "${essay.id}" imageSrc "${imageSrc}" does not match any file in src/assets/editorial/`,
    );
  }
});

test('Idea-Bits maintain unique numbering, valid authors, and valid tags', () => {
  const bits = loadCollection('bits');
  assert.ok(bits.length > 0, 'Expected at least one Idea-Bit');

  const validTagSet = new Set<string>(CONTENT_TAGS);
  const seenBitNumbers = new Set<string>();

  for (const bit of bits) {
    const bitNumber = String(bit.frontmatter.bitNumber ?? '');
    assert.match(bitNumber, /^\d+$/, `Bit "${bit.id}" has invalid bitNumber "${bitNumber}"`);
    assert.equal(seenBitNumbers.has(bitNumber), false, `Duplicate bitNumber "${bitNumber}"`);
    seenBitNumbers.add(bitNumber);

    const author = String(bit.frontmatter.author ?? '');
    assert.ok(AUTHORS_BY_ID.has(author), `Bit "${bit.id}" references unknown author "${author}"`);
    assertValidTags(bit, 'Bit', validTagSet);
  }
});

test('logic modules maintain unique numbering, valid sections, and valid prerequisites', () => {
  const logicModules = loadCollection('logic-modules');
  assert.ok(logicModules.length > 0, 'Expected at least one logic module');

  const validSectionSet = new Set<string>(LOGIC_SECTION_IDS);
  const seenModuleNumbers = new Set<string>();

  for (const mod of logicModules) {
    const moduleNumber = String(mod.frontmatter.moduleNumber ?? '');
    assert.ok(moduleNumber.length > 0, `Logic module "${mod.id}" is missing moduleNumber`);
    assert.equal(seenModuleNumbers.has(moduleNumber), false, `Duplicate moduleNumber "${moduleNumber}"`);
    seenModuleNumbers.add(moduleNumber);

    const section = String(mod.frontmatter.section ?? '');
    assert.ok(validSectionSet.has(section), `Logic module "${mod.id}" has invalid section "${section}"`);
  }

  for (const mod of logicModules) {
    const prereqs = Array.isArray(mod.frontmatter.prerequisites) ? mod.frontmatter.prerequisites : [];
    for (const prereq of prereqs) {
      assert.ok(
        seenModuleNumbers.has(prereq),
        `Logic module "${mod.id}" prerequisite "${prereq}" does not match any moduleNumber`,
      );
    }
  }
});

test('published content internal links resolve to published entries', () => {
  const publishedEssays = loadCollection('essays').filter((entry) => !isDraftEntry(entry));
  const publishedBits = loadCollection('bits').filter((entry) => !isDraftEntry(entry));
  const publishedModules = loadCollection('logic-modules').filter((entry) => !isDraftEntry(entry));

  const validUrls = new Set<string>([
    ...publishedEssays.map((e) => `/essays/${e.id}/`),
    ...publishedBits.map((b) => `/bits/${b.id}/`),
    ...publishedModules.map((m) => `/logic-modules/${m.id}/`),
  ]);

  for (const entry of [...publishedEssays, ...publishedBits, ...publishedModules]) {
    for (const internalLink of extractInternalLinks(entry.body)) {
      assert.ok(
        validUrls.has(internalLink),
        `Broken internal link "${internalLink}" in ${entry.collection}/${entry.id}.mdx`,
      );
    }
  }
});
