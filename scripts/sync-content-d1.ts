/**
 * Incremental Git MDX -> Cloudflare D1 content sync script (Issue #41 - Phase 3).
 *
 * - Reads all MDX files from src/content/{essays,bits,logic-modules} + src/constants/authors.ts.
 * - Computes deterministic SHA-256 content hashes and diffs against D1 so unchanged rows
 *   perform 0 D1 writes.
 * - Enforces a strict free-tier write ceiling (MAX_WRITE_ROWS_PER_RUN = 10,000, i.e., 10% of
 *   D1's 100k/day free write allowance) before executing any mutation.
 * - Populates normalized tables (authors, entries, entry_tags) and the FTS5 search table
 *   (search_fts with unicode61 remove_diacritics 2).
 *
 * Usage:
 *   pnpm sync:d1 -- --local
 *   pnpm sync:d1 -- --remote
 *   pnpm sync:d1 -- --local --dry-run
 */

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { AUTHORS, type Author } from '../src/constants/authors.ts';
import { getLogicSectionLabel } from '../src/constants/logic-modules.ts';
import { slugifyTag } from '../src/utils/facets.ts';
import { extractHeadingsFromMdx, stripMdxToPlainText } from '../src/utils/reading.ts';

const D1_DATABASE_ID = '9d7f65b3-d1bf-495c-893f-120545f5da60';
const MAX_WRITE_ROWS_PER_RUN = 10_000;
const BATCH_CHUNK_SIZE = 10;
const MAX_EXCERPT_CHARS = 2_400;
const MAX_FTS_BODY_CHARS = 20_000;

interface SqlStatement {
  sql: string;
  params: Array<string | number | null>;
}

interface ParsedMdx {
  slug: string;
  frontmatter: Record<string, string | string[]>;
  body: string;
}

interface EntryRecord {
  id: string;
  type: 'essay' | 'bit' | 'logic-module';
  slug: string;
  url: string;
  title: string;
  description: string;
  category: string;
  tags: string[];
  authorId: string | null;
  authorName: string;
  bitNumber: string | null;
  bitNumberInt: number | null;
  moduleNumber: string | null;
  section: string | null;
  difficulty: string | null;
  imageSrc: string | null;
  imageAlt: string | null;
  featured: number;
  draft: number;
  pubDate: string | null;
  updatedDate: string | null;
  meta: string;
  headings: string[];
  excerpt: string;
  ftsBody: string;
  contentHash: string;
}

const stripQuotes = (raw: string): string => raw.trim().replace(/^["']|["']$/g, '');

const sha256 = (value: unknown): string =>
  createHash('sha256').update(JSON.stringify(value)).digest('hex');

function parseFrontmatter(source: string): { frontmatter: Record<string, string | string[]>; body: string } {
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(source);
  if (!match) {
    throw new Error('MDX file is missing YAML frontmatter.');
  }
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
}

function loadMdxDir(collection: 'essays' | 'bits' | 'logic-modules'): ParsedMdx[] {
  const dir = path.resolve(process.cwd(), 'src/content', collection);
  return readdirSync(dir)
    .filter((file) => file.endsWith('.mdx'))
    .sort()
    .map((file) => {
      const slug = file.replace(/\.mdx$/, '');
      const source = readFileSync(path.join(dir, file), 'utf-8');
      const { frontmatter, body } = parseFrontmatter(source);
      return { slug, frontmatter, body };
    });
}

function capText(text: string, maxChars: number): string {
  return text.length <= maxChars ? text : `${text.slice(0, maxChars).trimEnd()}…`;
}

function toIsoDate(raw: string | string[] | undefined): string | null {
  if (!raw || Array.isArray(raw)) return null;
  const parsed = new Date(raw);
  return Number.isNaN(parsed.valueOf()) ? null : parsed.toISOString();
}

function extractAuthoredFields(item: ParsedMdx, authorNameById: ReadonlyMap<string, string>) {
  const fm = item.frontmatter;
  const tags = Array.isArray(fm.tags) ? fm.tags : [];
  const authorId = String(fm.author ?? '');
  const authorName = authorNameById.get(authorId) ?? '';
  const plain = stripMdxToPlainText(item.body);
  const headings = extractHeadingsFromMdx(item.body);
  const category = String(fm.category ?? '');
  return { fm, tags, authorId, authorName, plain, headings, category };
}

function buildEntryRecords(): EntryRecord[] {
  const authorNameById = new Map<string, string>(AUTHORS.map((author) => [author.id, author.name]));
  const records: EntryRecord[] = [];

  for (const item of loadMdxDir('essays')) {
    const { fm, tags, authorId, authorName, plain, headings, category } = extractAuthoredFields(
      item,
      authorNameById,
    );
    const base = {
      id: `essay:${item.slug}`,
      type: 'essay' as const,
      slug: item.slug,
      url: `/essays/${item.slug}/`,
      title: String(fm.title ?? ''),
      description: String(fm.description ?? ''),
      category,
      tags,
      authorId,
      authorName,
      bitNumber: null,
      bitNumberInt: null,
      moduleNumber: null,
      section: null,
      difficulty: null,
      imageSrc: String(fm.imageSrc ?? ''),
      imageAlt: String(fm.imageAlt ?? ''),
      featured: fm.featured === 'true' ? 1 : 0,
      draft: fm.draft === 'true' ? 1 : 0,
      pubDate: toIsoDate(fm.pubDate),
      updatedDate: toIsoDate(fm.updatedDate),
      meta: `Essay · ${category}`,
      headings,
      excerpt: capText(plain, MAX_EXCERPT_CHARS),
      ftsBody: capText(plain, MAX_FTS_BODY_CHARS),
    };
    records.push({ ...base, contentHash: sha256(base) });
  }

  for (const item of loadMdxDir('bits')) {
    const { fm, tags, authorId, authorName, plain, headings, category } = extractAuthoredFields(
      item,
      authorNameById,
    );
    const bitNumber = String(fm.bitNumber ?? '');
    const base = {
      id: `bit:${item.slug}`,
      type: 'bit' as const,
      slug: item.slug,
      url: `/bits/${item.slug}/`,
      title: String(fm.title ?? ''),
      description: String(fm.description ?? ''),
      category,
      tags,
      authorId,
      authorName,
      bitNumber,
      bitNumberInt: Number.parseInt(bitNumber, 10) || 0,
      moduleNumber: null,
      section: null,
      difficulty: null,
      imageSrc: null,
      imageAlt: null,
      featured: 0,
      draft: fm.draft === 'true' ? 1 : 0,
      pubDate: toIsoDate(fm.pubDate),
      updatedDate: toIsoDate(fm.updatedDate),
      meta: `Bit ${bitNumber} · ${category}`,
      headings,
      excerpt: capText(plain, MAX_EXCERPT_CHARS),
      ftsBody: capText(plain, MAX_FTS_BODY_CHARS),
    };
    records.push({ ...base, contentHash: sha256(base) });
  }

  for (const item of loadMdxDir('logic-modules')) {
    const fm = item.frontmatter;
    const moduleNumber = String(fm.moduleNumber ?? '');
    const section = String(fm.section ?? '');
    const difficulty = String(fm.difficulty ?? '');
    const sectionLabel = getLogicSectionLabel(section);
    const plain = stripMdxToPlainText(item.body);
    const headings = extractHeadingsFromMdx(item.body);
    const base = {
      id: `logic-module:${item.slug}`,
      type: 'logic-module' as const,
      slug: item.slug,
      url: `/logic-modules/${item.slug}/`,
      title: String(fm.title ?? ''),
      description: String(fm.description ?? ''),
      category: sectionLabel,
      tags: [sectionLabel, difficulty, moduleNumber].filter(Boolean),
      authorId: null,
      authorName: '',
      bitNumber: null,
      bitNumberInt: null,
      moduleNumber,
      section,
      difficulty,
      imageSrc: null,
      imageAlt: null,
      featured: 0,
      draft: fm.draft === 'true' ? 1 : 0,
      pubDate: null,
      updatedDate: toIsoDate(fm.updatedDate),
      meta: `${moduleNumber} · ${sectionLabel}`,
      headings,
      excerpt: capText(plain, MAX_EXCERPT_CHARS),
      ftsBody: capText(plain, MAX_FTS_BODY_CHARS),
    };
    records.push({ ...base, contentHash: sha256(base) });
  }

  return records;
}

const sqlLiteral = (value: string | number | null): string => {
  if (value === null) return 'NULL';
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : 'NULL';
  return `'${value.replaceAll("'", "''")}'`;
};

const bindSql = (stmt: SqlStatement): string => {
  let idx = 0;
  return stmt.sql.replace(/\?/g, () => {
    if (idx >= stmt.params.length) {
      throw new Error('SQL parameter count mismatch.');
    }
    return sqlLiteral(stmt.params[idx++]);
  });
};

function runD1Raw(statements: SqlStatement[], local: boolean): unknown[] {
  const joinedSql = statements.map((stmt) => bindSql(stmt).trim().replace(/;$/, '')).join(';\n');
  const args = ['cf', 'd1', 'raw', D1_DATABASE_ID, '--quiet'];
  if (local) args.push('--local');
  args.push('--body', JSON.stringify({ sql: joinedSql }));

  const output = execFileSync('npx', args, {
    encoding: 'utf-8',
    maxBuffer: 25 * 1024 * 1024,
  });
  return JSON.parse(output) as Array<{ results?: { rows?: unknown[][] } }>;
}

function fetchExistingHashes(table: 'authors' | 'entries', local: boolean): Map<string, string> {
  const raw = runD1Raw([{ sql: `SELECT id, content_hash FROM ${table}`, params: [] }], local) as Array<{
    results?: { rows?: Array<[string, string]> };
  }>;
  const rows = raw[0]?.results?.rows ?? [];
  const map = new Map<string, string>();
  for (const [id, hash] of rows) {
    map.set(String(id), String(hash));
  }
  return map;
}

function executeInChunks(statements: SqlStatement[], local: boolean): void {
  for (let i = 0; i < statements.length; i += BATCH_CHUNK_SIZE) {
    runD1Raw(statements.slice(i, i + BATCH_CHUNK_SIZE), local);
  }
}

function main(): void {
  const argv = process.argv.slice(2);
  const local = argv.includes('--local');
  const remote = argv.includes('--remote');
  const dryRun = argv.includes('--dry-run');

  if (local === remote) {
    throw new Error('Specify exactly one target flag: --local or --remote');
  }

  const existingAuthors = fetchExistingHashes('authors', local);
  const existingEntries = fetchExistingHashes('entries', local);

  const statements: SqlStatement[] = [];
  let estimatedWrites = 0;

  // 1. Diff authors
  const currentAuthorIds = new Set<string>();
  AUTHORS.forEach((rawAuthor, index) => {
    const author = rawAuthor as Author;
    currentAuthorIds.add(author.id);
    const linksJson = JSON.stringify(author.links);
    const hash = sha256({ id: author.id, name: author.name, bio: author.bio ?? null, linksJson, index });

    if (existingAuthors.get(author.id) !== hash) {
      statements.push({
        sql: `INSERT INTO authors (id, name, bio, links_json, sort_order, content_hash)
              VALUES (?, ?, ?, ?, ?, ?)
              ON CONFLICT(id) DO UPDATE SET
                name = excluded.name,
                bio = excluded.bio,
                links_json = excluded.links_json,
                sort_order = excluded.sort_order,
                content_hash = excluded.content_hash`,
        params: [author.id, author.name, author.bio ?? null, linksJson, index, hash],
      });
      estimatedWrites += 1;
    }
  });

  // 2. Diff entries + entry_tags + search_fts
  const entries = buildEntryRecords();
  const currentEntryIds = new Set<string>();

  for (const entry of entries) {
    currentEntryIds.add(entry.id);
    if (existingEntries.get(entry.id) === entry.contentHash) {
      continue;
    }

    statements.push({
      sql: `INSERT INTO entries (
              id, type, slug, title, description, category, tags_json, author_id,
              bit_number, bit_number_int, module_number, section, difficulty,
              image_src, image_alt, featured, draft, pub_date, updated_date,
              meta, headings_json, excerpt, content_hash
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(id) DO UPDATE SET
              type = excluded.type,
              slug = excluded.slug,
              title = excluded.title,
              description = excluded.description,
              category = excluded.category,
              tags_json = excluded.tags_json,
              author_id = excluded.author_id,
              bit_number = excluded.bit_number,
              bit_number_int = excluded.bit_number_int,
              module_number = excluded.module_number,
              section = excluded.section,
              difficulty = excluded.difficulty,
              image_src = excluded.image_src,
              image_alt = excluded.image_alt,
              featured = excluded.featured,
              draft = excluded.draft,
              pub_date = excluded.pub_date,
              updated_date = excluded.updated_date,
              meta = excluded.meta,
              headings_json = excluded.headings_json,
              excerpt = excluded.excerpt,
              content_hash = excluded.content_hash`,
      params: [
        entry.id,
        entry.type,
        entry.slug,
        entry.title,
        entry.description,
        entry.category,
        JSON.stringify(entry.tags),
        entry.authorId,
        entry.bitNumber,
        entry.bitNumberInt,
        entry.moduleNumber,
        entry.section,
        entry.difficulty,
        entry.imageSrc,
        entry.imageAlt,
        entry.featured,
        entry.draft,
        entry.pubDate,
        entry.updatedDate,
        entry.meta,
        JSON.stringify(entry.headings),
        entry.excerpt,
        entry.contentHash,
      ],
    });
    estimatedWrites += 1;

    statements.push({
      sql: 'DELETE FROM entry_tags WHERE entry_id = ?',
      params: [entry.id],
    });
    estimatedWrites += 1;

    if (entry.draft === 0 && (entry.type === 'essay' || entry.type === 'bit')) {
      for (const tag of entry.tags) {
        statements.push({
          sql: 'INSERT INTO entry_tags (entry_id, type, tag_slug, tag_label) VALUES (?, ?, ?, ?)',
          params: [entry.id, entry.type, slugifyTag(tag), tag],
        });
        estimatedWrites += 1;
      }
    }

    statements.push({
      sql: 'DELETE FROM search_fts WHERE entry_id = ?',
      params: [entry.id],
    });
    estimatedWrites += 1;

    if (entry.draft === 0) {
      statements.push({
        sql: `INSERT INTO search_fts (
                entry_id, type, url, meta, author_name, pub_date,
                title, description, category, tags, headings, body_text
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        params: [
          entry.id,
          entry.type,
          entry.url,
          entry.meta,
          entry.authorName,
          entry.pubDate ?? '',
          entry.title,
          entry.description,
          entry.category,
          entry.tags.join(' '),
          entry.headings.join(' '),
          entry.ftsBody,
        ],
      });
      estimatedWrites += 1;
    }
  }

  // 3. Delete removed entries and removed authors
  for (const oldId of existingEntries.keys()) {
    if (!currentEntryIds.has(oldId)) {
      statements.push({ sql: 'DELETE FROM search_fts WHERE entry_id = ?', params: [oldId] });
      statements.push({ sql: 'DELETE FROM entry_tags WHERE entry_id = ?', params: [oldId] });
      statements.push({ sql: 'DELETE FROM entries WHERE id = ?', params: [oldId] });
      estimatedWrites += 3;
    }
  }

  for (const oldAuthorId of existingAuthors.keys()) {
    if (!currentAuthorIds.has(oldAuthorId)) {
      statements.push({ sql: 'DELETE FROM authors WHERE id = ?', params: [oldAuthorId] });
      estimatedWrites += 1;
    }
  }

  if (estimatedWrites > MAX_WRITE_ROWS_PER_RUN) {
    throw new Error(
      `Free-tier write guard: sync requires ${estimatedWrites} writes, exceeding MAX_WRITE_ROWS_PER_RUN (${MAX_WRITE_ROWS_PER_RUN}).`,
    );
  }

  const targetLabel = local ? 'local' : 'remote';
  if (statements.length === 0) {
    console.log(`D1 sync (${targetLabel}): already up to date (0 writes).`);
    return;
  }

  if (dryRun) {
    console.log(
      `[dry-run] D1 sync (${targetLabel}): would execute ${statements.length} statements (~${estimatedWrites} writes).`,
    );
    return;
  }

  executeInChunks(statements, local);
  console.log(
    `D1 sync (${targetLabel}) complete: executed ${statements.length} statements (~${estimatedWrites} writes across ${entries.length} entries, ${AUTHORS.length} authors).`,
  );
}

main();
