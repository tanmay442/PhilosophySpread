import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { AUTHORS_BY_ID } from '../src/constants/authors.ts';
import { CONTENT_TAGS } from '../src/constants/content-tags.ts';
import { LOGIC_SECTION_IDS } from '../src/constants/logic-modules.ts';
import { extractInternalLinks } from '../src/utils/reading.ts';
import { extractImageStem } from '../src/utils/seo.ts';

const ROOT = process.cwd();
const CONTENT_DIR = path.join(ROOT, 'src', 'content');
const MEDIA_MANIFEST_PATH = path.join(ROOT, 'src', 'constants', 'media-manifest.json');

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

test('essays maintain valid authors, tags, and R2 media manifest assets', () => {
  const essays = loadCollection('essays');
  assert.ok(essays.length > 0, 'Expected at least one essay');

  const validTagSet = new Set<string>(CONTENT_TAGS);
  const manifest = JSON.parse(readFileSync(MEDIA_MANIFEST_PATH, 'utf-8')) as {
    items: Record<
      string,
      {
        editorial?: { key: string; optimized?: boolean };
        social?: { key: string; optimized?: boolean };
      }
    >;
  };

  for (const essay of essays) {
    const author = String(essay.frontmatter.author ?? '');
    assert.ok(AUTHORS_BY_ID.has(author), `Essay "${essay.id}" references unknown author "${author}"`);
    assertValidTags(essay, 'Essay', validTagSet);

    const imageSrc = String(essay.frontmatter.imageSrc ?? '');
    assert.equal(
      /^https?:\/\//i.test(imageSrc),
      false,
      `Essay "${essay.id}" imageSrc "${imageSrc}" must not be an external URL — optimize and upload via \`pnpm sync:media\`.`,
    );
    const stem = extractImageStem(imageSrc);
    const entry = manifest.items[stem];
    assert.ok(
      entry?.editorial?.key && entry.editorial.optimized === true,
      `Essay "${essay.id}" imageSrc "${imageSrc}" is missing an optimized editorial entry in src/constants/media-manifest.json`,
    );
    assert.ok(
      entry?.social?.key && entry.social.optimized === true,
      `Essay "${essay.id}" imageSrc "${imageSrc}" is missing an optimized social entry in src/constants/media-manifest.json`,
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

test('R2 media manifest enforces mandatory image optimization rules and free-tier ceilings', () => {
  const EDITORIAL_MAX_WIDTH = 1280;
  const EDITORIAL_MAX_BYTES = 180 * 1024;
  const SOCIAL_WIDTH = 1200;
  const SOCIAL_HEIGHT = 630;
  const SOCIAL_MAX_BYTES = 120 * 1024;
  const MAX_TOTAL_BUCKET_BYTES = 8 * 1024 * 1024 * 1024;
  const SHA256_RE = /^[a-f0-9]{64}$/;

  assert.equal(
    existsSync(path.join(ROOT, 'src', 'assets', 'editorial')),
    false,
    'Raw editorial images must not be committed under src/assets/editorial — optimize and upload via `pnpm sync:media`.',
  );
  assert.equal(
    existsSync(path.join(ROOT, 'src', 'assets', 'social')),
    false,
    'Raw social images must not be committed under src/assets/social — optimize and upload via `pnpm sync:media`.',
  );

  interface ManifestAsset {
    key: string;
    width: number;
    height: number;
    format: string;
    bytes: number;
    sha256: string;
    optimized?: boolean;
  }

  const manifest = JSON.parse(readFileSync(MEDIA_MANIFEST_PATH, 'utf-8')) as {
    bucket: string;
    mediaBaseUrl: string;
    optimizationPolicy: {
      editorialMaxWidth: number;
      editorialMaxBytes: number;
      editorialFormat: string;
      socialWidth: number;
      socialHeight: number;
      socialMaxBytes: number;
      socialFormat: string;
    };
    items: Record<string, { editorial?: ManifestAsset; social?: ManifestAsset }>;
  };

  assert.equal(manifest.bucket, 'philosophy-spread-media');
  assert.match(manifest.mediaBaseUrl, /^https:\/\//);
  assert.ok(manifest.optimizationPolicy.editorialMaxWidth <= EDITORIAL_MAX_WIDTH);
  assert.ok(manifest.optimizationPolicy.editorialMaxBytes <= EDITORIAL_MAX_BYTES);
  assert.equal(manifest.optimizationPolicy.socialWidth, SOCIAL_WIDTH);
  assert.equal(manifest.optimizationPolicy.socialHeight, SOCIAL_HEIGHT);
  assert.ok(manifest.optimizationPolicy.socialMaxBytes <= SOCIAL_MAX_BYTES);

  const stems = Object.entries(manifest.items);
  assert.ok(stems.length > 0, 'Expected at least one media stem in media-manifest.json');

  let totalBytes = 0;
  for (const [stem, entry] of stems) {
    if (entry.editorial) {
      const asset = entry.editorial;
      assert.equal(asset.optimized, true, `Editorial asset "${stem}" must be marked optimized: true`);
      assert.ok(
        asset.format === 'avif' || asset.format === 'webp',
        `Editorial asset "${stem}" must use AVIF or WebP (found "${asset.format}")`,
      );
      assert.match(asset.key, /^editorial\/[a-z0-9-]+\.(?:avif|webp)$/);
      assert.ok(asset.width > 0 && asset.width <= EDITORIAL_MAX_WIDTH, `Editorial "${stem}" width ${asset.width} exceeds ${EDITORIAL_MAX_WIDTH}px`);
      assert.ok(asset.height > 0, `Editorial "${stem}" height must be positive`);
      assert.ok(asset.bytes > 0 && asset.bytes <= EDITORIAL_MAX_BYTES, `Editorial "${stem}" bytes ${asset.bytes} exceeds ${EDITORIAL_MAX_BYTES} B`);
      assert.match(asset.sha256, SHA256_RE, `Editorial "${stem}" missing valid SHA-256 hash`);
      totalBytes += asset.bytes;
    }
    if (entry.social) {
      const asset = entry.social;
      assert.equal(asset.optimized, true, `Social asset "${stem}" must be marked optimized: true`);
      assert.equal(asset.format, 'jpeg', `Social asset "${stem}" must use progressive MozJPEG`);
      assert.match(asset.key, /^social\/[a-z0-9-]+\.jpg$/);
      assert.equal(asset.width, SOCIAL_WIDTH, `Social "${stem}" must be ${SOCIAL_WIDTH}px wide`);
      assert.equal(asset.height, SOCIAL_HEIGHT, `Social "${stem}" must be ${SOCIAL_HEIGHT}px tall`);
      assert.ok(asset.bytes > 0 && asset.bytes <= SOCIAL_MAX_BYTES, `Social "${stem}" bytes ${asset.bytes} exceeds ${SOCIAL_MAX_BYTES} B`);
      assert.match(asset.sha256, SHA256_RE, `Social "${stem}" missing valid SHA-256 hash`);
      totalBytes += asset.bytes;
    }
  }

  assert.ok(
    totalBytes <= MAX_TOTAL_BUCKET_BYTES,
    `Total R2 media manifest bytes (${totalBytes}) exceeds 8 GB free-tier ceiling`,
  );
});
