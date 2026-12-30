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

  for (const line of rawFm.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const colonIdx = trimmed.indexOf(':');
    if (colonIdx === -1) continue;
    const key = trimmed.slice(0, colonIdx).trim();
    const rawValue = trimmed.slice(colonIdx + 1).trim();

    if (rawValue.startsWith('[') && rawValue.endsWith(']')) {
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

test('all content collections maintain referential integrity, unique numbering, and valid assets', () => {
  const essays = loadCollection('essays');
  const bits = loadCollection('bits');
  const logicModules = loadCollection('logic-modules');

  assert.ok(essays.length > 0, 'Expected at least one essay');
  assert.ok(bits.length > 0, 'Expected at least one Idea-Bit');
  assert.ok(logicModules.length > 0, 'Expected at least one logic module');

  const validTagSet = new Set<string>(CONTENT_TAGS);
  const validSectionSet = new Set<string>(LOGIC_SECTION_IDS);
  const editorialStems = new Set(
    readdirSync(EDITORIAL_ASSETS_DIR).map((file) => extractImageStem(file)),
  );

  // Verify essays: valid author, tags, and matching editorial image asset
  for (const essay of essays) {
    const author = String(essay.frontmatter.author ?? '');
    assert.ok(AUTHORS_BY_ID.has(author), `Essay "${essay.id}" references unknown author "${author}"`);

    const tags = Array.isArray(essay.frontmatter.tags) ? essay.frontmatter.tags : [];
    assert.ok(tags.length > 0, `Essay "${essay.id}" must define at least one tag`);
    for (const tag of tags) {
      assert.ok(validTagSet.has(tag), `Essay "${essay.id}" uses unlisted tag "${tag}"`);
    }

    const imageSrc = String(essay.frontmatter.imageSrc ?? '');
    const stem = extractImageStem(imageSrc);
    assert.ok(
      editorialStems.has(stem),
      `Essay "${essay.id}" imageSrc "${imageSrc}" does not match any file in src/assets/editorial/`,
    );
  }

  // Verify bits: unique bitNumber, valid author, valid tags
  const seenBitNumbers = new Set<string>();
  for (const bit of bits) {
    const bitNumber = String(bit.frontmatter.bitNumber ?? '');
    assert.match(bitNumber, /^\d+$/, `Bit "${bit.id}" has invalid bitNumber "${bitNumber}"`);
    assert.equal(seenBitNumbers.has(bitNumber), false, `Duplicate bitNumber "${bitNumber}"`);
    seenBitNumbers.add(bitNumber);

    const author = String(bit.frontmatter.author ?? '');
    assert.ok(AUTHORS_BY_ID.has(author), `Bit "${bit.id}" references unknown author "${author}"`);

    const tags = Array.isArray(bit.frontmatter.tags) ? bit.frontmatter.tags : [];
    assert.ok(tags.length > 0, `Bit "${bit.id}" must define at least one tag`);
    for (const tag of tags) {
      assert.ok(validTagSet.has(tag), `Bit "${bit.id}" uses unlisted tag "${tag}"`);
    }
  }

  // Verify logic modules: unique moduleNumber, valid section, valid prerequisites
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

  // Verify all internal content links and explicit related refs resolve to real entries
  const validUrls = new Set<string>([
    ...essays.map((e) => `/essays/${e.id}/`),
    ...bits.map((b) => `/bits/${b.id}/`),
    ...logicModules.map((m) => `/logic-modules/${m.id}/`),
  ]);

  for (const entry of [...essays, ...bits, ...logicModules]) {
    for (const internalLink of extractInternalLinks(entry.body)) {
      assert.ok(
        validUrls.has(internalLink),
        `Broken internal link "${internalLink}" in ${entry.collection}/${entry.id}.mdx`,
      );
    }
    const related = Array.isArray(entry.frontmatter.related) ? entry.frontmatter.related : [];
    for (const ref of related) {
      const normalized = `/${ref.replace(/^\/+|\/+$/g, '')}/`;
      assert.ok(
        validUrls.has(normalized),
        `Broken related ref "${ref}" in ${entry.collection}/${entry.id}.mdx`,
      );
    }
  }
});
