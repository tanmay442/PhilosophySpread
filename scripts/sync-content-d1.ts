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
 *   pnpm sync:d1:local
 *   pnpm sync:d1:remote
 *   pnpm sync:d1:local -- --dry-run
 */

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { AUTHORS, type Author } from '../src/constants/authors.ts';
import { getLogicSectionLabel } from '../src/constants/logic-modules.ts';
import { slugifyTag } from '../src/utils/facets.ts';
import { extractHeadingsFromMdx, stripMdxToPlainText } from '../src/utils/reading.ts';
import { computeContentVersion } from './compute-content-version.ts';

const D1_DATABASE_ID = '9d7f65b3-d1bf-495c-893f-120545f5da60';
const MAX_WRITE_ROWS_PER_RUN = 10_000;
const MAX_CHUNK_BYTES = 48 * 1024;
const MAX_ARG_BYTES = 100 * 1024;
const MAX_EXCERPT_CHARS = 2_400;
const MAX_FTS_BODY_CHARS = 16_000;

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

/** Strips an unquoted YAML inline `# comment` while preserving `#` inside single/double quotes. */
function stripUnquotedYamlComment(raw: string): string {
  let quote: '"' | "'" | null = null;
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (quote) {
      if (ch === '\\' && quote === '"') {
        i++;
      } else if (ch === quote) {
        quote = null;
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === '#' && (i === 0 || /\s/.test(raw[i - 1]))) {
      return raw.slice(0, i).trim();
    }
  }
  return raw.trim();
}

const stripQuotes = (raw: string): string => {
  const cleaned = stripUnquotedYamlComment(raw);
  if (
    (cleaned.startsWith('"') && cleaned.endsWith('"')) ||
    (cleaned.startsWith("'") && cleaned.endsWith("'"))
  ) {
    return cleaned.slice(1, -1);
  }
  return cleaned;
};

const parseYamlBoolean = (raw: string | string[] | undefined): boolean => {
  if (typeof raw !== 'string') return false;
  return stripQuotes(raw).toLowerCase() === 'true';
};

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

    const cleanedValue = stripUnquotedYamlComment(rawValue);
    if (cleanedValue === '') {
      frontmatter[key] = [];
      activeListKey = key;
    } else if (cleanedValue.startsWith('[') && cleanedValue.endsWith(']')) {
      const inner = cleanedValue.slice(1, -1).trim();
      frontmatter[key] = inner
        ? inner.split(',').map((item) => stripQuotes(item)).filter(Boolean)
        : [];
    } else {
      frontmatter[key] = stripQuotes(cleanedValue);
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
      featured: parseYamlBoolean(fm.featured) ? 1 : 0,
      draft: parseYamlBoolean(fm.draft) ? 1 : 0,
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
      draft: parseYamlBoolean(fm.draft) ? 1 : 0,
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
      draft: parseYamlBoolean(fm.draft) ? 1 : 0,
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
  return `'${value.replaceAll('\0', '').replaceAll("'", "''")}'`;
};

const bindSql = (stmt: SqlStatement): string => {
  let idx = 0;
  const bound = stmt.sql.replace(/\?/g, () => {
    if (idx >= stmt.params.length) {
      throw new Error('SQL parameter count mismatch (too few parameters).');
    }
    return sqlLiteral(stmt.params[idx++]);
  });
  if (idx !== stmt.params.length) {
    throw new Error(`SQL parameter count mismatch (expected ${idx}, got ${stmt.params.length}).`);
  }
  return bound;
};

interface D1RawResponseItem {
  success?: boolean;
  error?: string;
  results?: { rows?: unknown[][] };
}

function runD1Raw(statements: SqlStatement[], local: boolean): D1RawResponseItem[] {
  const joinedSql = statements.map((stmt) => bindSql(stmt).trim().replace(/;$/, '')).join(';\n');
  const bodyJson = JSON.stringify({ sql: joinedSql });
  if (Buffer.byteLength(bodyJson, 'utf-8') > MAX_ARG_BYTES) {
    throw new Error(
      `D1 batch payload (${Buffer.byteLength(bodyJson, 'utf-8')} B) exceeds safe CLI argument limit (${MAX_ARG_BYTES} B).`,
    );
  }
  const args = ['cf', 'd1', 'raw', D1_DATABASE_ID, '--quiet'];
  if (local) args.push('--local');
  args.push('--body', bodyJson);

  const output = execFileSync('npx', args, {
    encoding: 'utf-8',
    maxBuffer: 25 * 1024 * 1024,
  });
  const parsed = JSON.parse(output) as D1RawResponseItem[];
  if (!Array.isArray(parsed)) {
    throw new Error('Unexpected non-array response from cf d1 raw.');
  }
  for (const item of parsed) {
    if (item.success === false) {
      throw new Error(`D1 statement failed: ${item.error ?? 'unknown error'}`);
    }
  }
  return parsed;
}

function fetchExistingHashes(table: 'authors' | 'entries', local: boolean): Map<string, string> {
  const raw = runD1Raw([{ sql: `SELECT id, content_hash FROM ${table}`, params: [] }], local);
  const rows = (raw[0]?.results?.rows ?? []) as Array<[string, string]>;
  const map = new Map<string, string>();
  for (const [id, hash] of rows) {
    map.set(String(id), String(hash));
  }
  return map;
}

/**
 * Execute indivisible per-entry/per-author statement units in UTF-8 byte-budgeted chunks
 * so a single entry's entries/entry_tags/search_fts mutations are never split across
 * calls and Linux MAX_ARG_STRLEN (128 KB) is never approached.
 */
function executeUnitsInByteChunks(units: SqlStatement[][], local: boolean): void {
  let currentChunk: SqlStatement[] = [];
  let currentBytes = 0;

  const flush = () => {
    if (currentChunk.length === 0) return;
    runD1Raw(currentChunk, local);
    currentChunk = [];
    currentBytes = 0;
  };

  for (const unit of units) {
    const unitBytes = Buffer.byteLength(
      JSON.stringify({ sql: unit.map((stmt) => bindSql(stmt)).join(';\n') }),
      'utf-8',
    );
    if (currentChunk.length > 0 && currentBytes + unitBytes > MAX_CHUNK_BYTES) {
      flush();
    }
    currentChunk.push(...unit);
    currentBytes += unitBytes;
    if (currentBytes >= MAX_CHUNK_BYTES) {
      flush();
    }
  }
  flush();
}

const toFtsTypeToken = (type: EntryRecord['type']): string =>
  type === 'logic-module' ? 'logic_module' : type;

function fetchExistingSyncVersion(local: boolean): string | null {
  const raw = runD1Raw(
    [{ sql: `SELECT value FROM site_meta WHERE key = 'sync_version'`, params: [] }],
    local,
  );
  const rows = (raw[0]?.results?.rows ?? []) as Array<[string]>;
  return rows[0]?.[0] ? String(rows[0][0]) : null;
}

interface ComputedAuthorStats {
  essayCount: number;
  bitCount: number;
  topTopics: string[];
  latestWorkType: 'essay' | 'bit' | null;
  latestWorkSlug: string | null;
  latestWorkTitle: string | null;
  latestPubDate: string | null;
}

function computeAuthorStatsMap(entries: readonly EntryRecord[]): Map<string, ComputedAuthorStats> {
  const byAuthor = new Map<
    string,
    {
      essayCount: number;
      bitCount: number;
      tagCounts: Map<string, number>;
      works: EntryRecord[];
    }
  >();

  for (const entry of entries) {
    if (entry.draft !== 0 || (entry.type !== 'essay' && entry.type !== 'bit') || !entry.authorId) {
      continue;
    }
    let acc = byAuthor.get(entry.authorId);
    if (!acc) {
      acc = { essayCount: 0, bitCount: 0, tagCounts: new Map(), works: [] };
      byAuthor.set(entry.authorId, acc);
    }
    if (entry.type === 'essay') acc.essayCount += 1;
    else acc.bitCount += 1;
    for (const tag of entry.tags) {
      acc.tagCounts.set(tag, (acc.tagCounts.get(tag) ?? 0) + 1);
    }
    acc.works.push(entry);
  }

  const result = new Map<string, ComputedAuthorStats>();
  for (const [authorId, acc] of byAuthor) {
    const topTopics = [...acc.tagCounts.entries()]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .slice(0, 5)
      .map(([tag]) => tag);

    acc.works.sort((a, b) => {
      const dateCmp = (b.pubDate ?? '').localeCompare(a.pubDate ?? '');
      if (dateCmp !== 0) return dateCmp;
      const bitCmp = (b.bitNumberInt ?? -1) - (a.bitNumberInt ?? -1);
      if (bitCmp !== 0) return bitCmp;
      return a.slug.localeCompare(b.slug);
    });
    const latest = acc.works[0];

    result.set(authorId, {
      essayCount: acc.essayCount,
      bitCount: acc.bitCount,
      topTopics,
      latestWorkType: latest ? (latest.type as 'essay' | 'bit') : null,
      latestWorkSlug: latest ? latest.slug : null,
      latestWorkTitle: latest ? latest.title : null,
      latestPubDate: latest ? latest.pubDate : null,
    });
  }
  return result;
}

function main(): void {
  const argv = process.argv.slice(2);
  const local = argv.includes('--local');
  const remote = argv.includes('--remote');
  const dryRun = argv.includes('--dry-run');

  if (local === remote) {
    throw new Error('Specify exactly one target flag: --local or --remote');
  }

  const expectedVersion = computeContentVersion();
  const existingSyncVersion = fetchExistingSyncVersion(local);
  const existingAuthors = fetchExistingHashes('authors', local);
  const existingEntries = fetchExistingHashes('entries', local);

  const entries = buildEntryRecords();
  const authorStatsMap = computeAuthorStatsMap(entries);

  const units: SqlStatement[][] = [];
  let estimatedWrites = 0;

  // 1. Diff authors (including precomputed directory/profile stats)
  const currentAuthorIds = new Set<string>();
  AUTHORS.forEach((rawAuthor, index) => {
    const author = rawAuthor as Author;
    currentAuthorIds.add(author.id);
    const linksJson = JSON.stringify(author.links);
    const stats = authorStatsMap.get(author.id) ?? {
      essayCount: 0,
      bitCount: 0,
      topTopics: [],
      latestWorkType: null,
      latestWorkSlug: null,
      latestWorkTitle: null,
      latestPubDate: null,
    };
    const topTopicsJson = JSON.stringify(stats.topTopics);
    const hash = sha256({
      id: author.id,
      name: author.name,
      bio: author.bio ?? null,
      linksJson,
      index,
      stats,
    });

    if (existingAuthors.get(author.id) !== hash) {
      units.push([
        {
          sql: `INSERT INTO authors (
                  id, name, bio, links_json, sort_order, content_hash,
                  essay_count, bit_count, top_topics_json,
                  latest_work_type, latest_work_slug, latest_work_title, latest_pub_date
                )
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(id) DO UPDATE SET
                  name = excluded.name,
                  bio = excluded.bio,
                  links_json = excluded.links_json,
                  sort_order = excluded.sort_order,
                  content_hash = excluded.content_hash,
                  essay_count = excluded.essay_count,
                  bit_count = excluded.bit_count,
                  top_topics_json = excluded.top_topics_json,
                  latest_work_type = excluded.latest_work_type,
                  latest_work_slug = excluded.latest_work_slug,
                  latest_work_title = excluded.latest_work_title,
                  latest_pub_date = excluded.latest_pub_date`,
          params: [
            author.id,
            author.name,
            author.bio ?? null,
            linksJson,
            index,
            hash,
            stats.essayCount,
            stats.bitCount,
            topTopicsJson,
            stats.latestWorkType,
            stats.latestWorkSlug,
            stats.latestWorkTitle,
            stats.latestPubDate,
          ],
        },
      ]);
      estimatedWrites += 1;
    }
  });

  // 2. Diff entries + entry_tags + search_fts (each entry is one atomic unit)
  const currentEntryIds = new Set<string>();

  for (const entry of entries) {
    currentEntryIds.add(entry.id);
    if (existingEntries.get(entry.id) === entry.contentHash) {
      continue;
    }

    const unit: SqlStatement[] = [];
    unit.push({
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

    unit.push({
      sql: 'DELETE FROM entry_tags WHERE entry_id = ?',
      params: [entry.id],
    });
    estimatedWrites += 1;

    if (entry.draft === 0 && (entry.type === 'essay' || entry.type === 'bit')) {
      for (const tag of entry.tags) {
        unit.push({
          sql: `INSERT INTO entry_tags (entry_id, type, tag_slug, tag_label, pub_date, bit_number_int, slug)
                VALUES (?, ?, ?, ?, ?, ?, ?)`,
          params: [
            entry.id,
            entry.type,
            slugifyTag(tag),
            tag,
            entry.pubDate,
            entry.bitNumberInt,
            entry.slug,
          ],
        });
        estimatedWrites += 1;
      }
    }

    unit.push({
      sql: 'DELETE FROM search_fts WHERE entry_id = ?',
      params: [entry.id],
    });
    estimatedWrites += 1;

    if (entry.draft === 0) {
      unit.push({
        sql: `INSERT INTO search_fts (
                entry_id, type, url, meta, pub_date, tags_json, type_token,
                author_name, title, description, category, tags, headings, body_text
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        params: [
          entry.id,
          entry.type,
          entry.url,
          entry.meta,
          entry.pubDate ?? '',
          JSON.stringify(entry.tags),
          toFtsTypeToken(entry.type),
          entry.authorName,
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

    units.push(unit);
  }

  // 3. Delete removed entries and removed authors (indivisible units)
  for (const oldId of existingEntries.keys()) {
    if (!currentEntryIds.has(oldId)) {
      units.push([
        { sql: 'DELETE FROM search_fts WHERE entry_id = ?', params: [oldId] },
        { sql: 'DELETE FROM entry_tags WHERE entry_id = ?', params: [oldId] },
        { sql: 'DELETE FROM entries WHERE id = ?', params: [oldId] },
      ]);
      estimatedWrites += 3;
    }
  }

  for (const oldAuthorId of existingAuthors.keys()) {
    if (!currentAuthorIds.has(oldAuthorId)) {
      units.push([{ sql: 'DELETE FROM authors WHERE id = ?', params: [oldAuthorId] }]);
      estimatedWrites += 1;
    }
  }

  // 4. Refresh precomputed site_stats, tag_counts, and site_meta.sync_version ONLY when
  //    data changed or sync_version is missing/stale.
  const needsSummaryRefresh = units.length > 0 || existingSyncVersion !== expectedVersion;
  if (needsSummaryRefresh) {
    const publishedCounts: Record<'essay' | 'bit' | 'logic-module', number> = {
      essay: 0,
      bit: 0,
      'logic-module': 0,
    };
    const tagCountMap = new Map<string, { type: 'essay' | 'bit'; slug: string; label: string; count: number }>();

    for (const entry of entries) {
      if (entry.draft !== 0) continue;
      publishedCounts[entry.type] += 1;
      if (entry.type === 'essay' || entry.type === 'bit') {
        for (const tag of entry.tags) {
          const slug = slugifyTag(tag);
          const key = `${entry.type}:${slug}`;
          const existing = tagCountMap.get(key);
          if (existing) existing.count += 1;
          else tagCountMap.set(key, { type: entry.type, slug, label: tag, count: 1 });
        }
      }
    }

    const summaryUnit: SqlStatement[] = [];
    for (const type of ['essay', 'bit', 'logic-module'] as const) {
      summaryUnit.push({
        sql: `INSERT INTO site_stats (type, count) VALUES (?, ?)
              ON CONFLICT(type) DO UPDATE SET count = excluded.count`,
        params: [type, publishedCounts[type]],
      });
      estimatedWrites += 1;
    }

    summaryUnit.push({ sql: 'DELETE FROM tag_counts', params: [] });
    estimatedWrites += 1;

    for (const row of tagCountMap.values()) {
      summaryUnit.push({
        sql: 'INSERT INTO tag_counts (type, tag_slug, tag_label, count) VALUES (?, ?, ?, ?)',
        params: [row.type, row.slug, row.label, row.count],
      });
      estimatedWrites += 1;
    }

    summaryUnit.push({
      sql: `INSERT INTO site_meta (key, value) VALUES ('sync_version', ?)
            ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
      params: [expectedVersion],
    });
    estimatedWrites += 1;

    units.push(summaryUnit);
  }

  if (estimatedWrites > MAX_WRITE_ROWS_PER_RUN) {
    throw new Error(
      `Free-tier write guard: sync requires ${estimatedWrites} writes, exceeding MAX_WRITE_ROWS_PER_RUN (${MAX_WRITE_ROWS_PER_RUN}).`,
    );
  }

  const totalStatements = units.reduce((sum, u) => sum + u.length, 0);
  const targetLabel = local ? 'local' : 'remote';
  if (totalStatements === 0) {
    console.log(`D1 sync (${targetLabel}): already up to date (0 writes).`);
    return;
  }

  if (dryRun) {
    console.log(
      `[dry-run] D1 sync (${targetLabel}): would execute ${totalStatements} statements across ${units.length} units (~${estimatedWrites} writes).`,
    );
    return;
  }

  executeUnitsInByteChunks(units, local);
  console.log(
    `D1 sync (${targetLabel}) complete: executed ${totalStatements} statements across ${units.length} units (~${estimatedWrites} writes across ${entries.length} entries, ${AUTHORS.length} authors).`,
  );
}

main();
