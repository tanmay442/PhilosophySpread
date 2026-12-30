import type { CollectionEntry } from 'astro:content';
import { env } from 'cloudflare:workers';
import { AUTHORS, AUTHORS_BY_ID, type Author } from '../constants/authors';
import { CONTENT_TAGS } from '../constants/content-tags';
import { getLogicSectionLabel } from '../constants/logic-modules';
import { BITS_PAGE_SIZE, ESSAYS_PAGE_SIZE } from '../constants/pagination';
import { formatArchivePageUrl } from './archive-pagination';
import { getAuthorById, groupContentByAuthor } from './authors';
import {
  createBudgetBlockedResponse,
  isolateBudgetGuard,
  type BudgetCheckResult,
  type BudgetEnvLike,
} from './cf-budget';
import { getTagCounts, slugifyTag, type TagCount } from './facets';
import { buildFts5MatchQuery, buildTypedFts5MatchQuery } from './fts-query';
import { getSortedBits, getSortedEssays, getSortedLogicModules } from './latest';
import { extractHeadingsFromMdx, stripMdxToPlainText } from './reading';
import {
  countResultsByType,
  searchEntries,
  type SearchIndexEntry,
  type SearchResult,
  type SearchTypeFilter,
} from './search';

const EXPECTED_CONTENT_VERSION =
  typeof __EXPECTED_CONTENT_VERSION__ === 'string' ? __EXPECTED_CONTENT_VERSION__ : 'dev';
const BUILD_VERSION =
  typeof __BUILD_VERSION__ === 'string' ? __BUILD_VERSION__ : 'dev';

const VALID_TAG_SLUGS = new Set<string>(CONTENT_TAGS.map((tag) => slugifyTag(tag)));
const UNLOCKED_RECHECK_MS = 30_000;

export class BudgetExceededError extends Error {
  readonly check: BudgetCheckResult;

  constructor(check: BudgetCheckResult) {
    super(check.reason ?? 'Free-tier budget guard triggered.');
    this.name = 'BudgetExceededError';
    this.check = check;
  }
}

interface EssaySummaryItem {
  id: string;
  data: {
    title: string;
    description: string;
    pubDate: Date;
    imageSrc: string;
    imageAlt: string;
    category: string;
    tags: string[];
    author: string;
  };
}

interface BitSummaryItem {
  id: string;
  data: {
    title: string;
    description: string;
    pubDate: Date;
    bitNumber: string;
    category: string;
    tags: string[];
    author: string;
  };
}

export interface ArchivePageInfo {
  currentPage: number;
  lastPage: number;
  url: {
    prev?: string;
    next?: string;
  };
}

interface PaginatedArchiveResult<T> {
  items: T[];
  page: ArchivePageInfo;
  allCount: number;
  filteredCount: number;
  tagCounts: TagCount[];
  activeTagLabel?: string;
  source: 'd1' | 'fallback';
}

export type AuthorTab = 'all' | 'essays' | 'bits';

export interface AuthorProfileResult {
  author: Author;
  essayCount: number;
  bitCount: number;
  topTopics: string[];
  latestPubDate?: Date;
  essays: EssaySummaryItem[];
  bits: BitSummaryItem[];
  essaysPage: ArchivePageInfo;
  bitsPage: ArchivePageInfo;
  source: 'd1' | 'fallback';
}

interface D1SearchResponse {
  query: string;
  type: SearchTypeFilter;
  counts: Record<SearchTypeFilter, number>;
  results: SearchResult[];
  totalMatches: number;
  source: 'd1' | 'fallback';
}

interface D1EntryRow {
  slug: string;
  title: string;
  description: string;
  category: string;
  tags_json: string;
  author_id: string | null;
  bit_number: string | null;
  image_src: string | null;
  image_alt: string | null;
  pub_date: string | null;
}

interface D1AuthorProfileRow {
  id: string;
  name: string;
  bio: string | null;
  links_json: string;
  content_hash: string;
  essay_count: number;
  bit_count: number;
  top_topics_json: string;
  latest_pub_date: string | null;
}

interface D1TagCountRow {
  tag_slug: string;
  tag_label: string;
  count: number;
}

interface D1FtsRow {
  entry_id: string;
  type: 'essay' | 'bit' | 'logic-module';
  url: string;
  meta: string;
  author_name: string;
  pub_date: string;
  title: string;
  description: string;
  category: string;
  tags_json: string;
  snippet_text: string;
  rank: number;
}

interface CachedVersionState {
  version: string;
  locked: boolean;
  expiresAtMs: number;
}

interface CachedArchiveMetadata {
  version: string;
  expiresAtMs: number;
  allCount: number;
  tagCounts: TagCount[];
}

// Per-isolate caches: locked indefinitely once D1 sync_version matches the deployed build hash.
let versionState: CachedVersionState | null = null;
const archiveMetaCache = new Map<'essay' | 'bit', CachedArchiveMetadata>();

const getWorkerEnv = (): (Partial<Env> & BudgetEnvLike) | undefined => {
  try {
    return env as unknown as Partial<Env> & BudgetEnvLike;
  } catch {
    return undefined;
  }
};

function parseJsonArray<T>(raw: string | null | undefined, fallback: T[] = []): T[] {
  if (!raw) return fallback;
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as T[]) : fallback;
  } catch {
    return fallback;
  }
}

function parseAuthorLinks(raw: string | null | undefined): Author['links'] {
  const valid = parseJsonArray<unknown>(raw).filter(
    (item): item is { label: string; url: string } =>
      Boolean(item) &&
      typeof item === 'object' &&
      typeof (item as { label?: unknown }).label === 'string' &&
      typeof (item as { url?: unknown }).url === 'string',
  );
  if (valid.length >= 2) return [valid[0], valid[1]] as const;
  if (valid.length === 1) return [valid[0]] as const;
  return [] as const;
}

function buildPageInfo(
  basePath: string,
  currentPage: number,
  totalItems: number,
  pageSize: number,
  querySuffix = '',
): ArchivePageInfo {
  const lastPage = Math.max(1, Math.ceil(totalItems / pageSize));
  const withSuffix = (url: string | undefined) => (url && querySuffix ? `${url}${querySuffix}` : url);
  const pageUrl = (page: number) => formatArchivePageUrl(basePath, `${basePath}/page/${page}/`);
  return {
    currentPage,
    lastPage,
    url: {
      prev: currentPage > 1 ? withSuffix(pageUrl(currentPage - 1)) : undefined,
      next: currentPage < lastPage ? withSuffix(pageUrl(currentPage + 1)) : undefined,
    },
  };
}

function mapEssayRow(row: D1EntryRow): EssaySummaryItem {
  return {
    id: row.slug,
    data: {
      title: row.title,
      description: row.description,
      pubDate: new Date(row.pub_date ?? 0),
      imageSrc: row.image_src ?? '',
      imageAlt: row.image_alt ?? '',
      category: row.category,
      tags: parseJsonArray<string>(row.tags_json),
      author: row.author_id ?? '',
    },
  };
}

function mapBitRow(row: D1EntryRow): BitSummaryItem {
  return {
    id: row.slug,
    data: {
      title: row.title,
      description: row.description,
      pubDate: new Date(row.pub_date ?? 0),
      bitNumber: row.bit_number ?? '00',
      category: row.category,
      tags: parseJsonArray<string>(row.tags_json),
      author: row.author_id ?? '',
    },
  };
}

function mapCollectionEssay(e: CollectionEntry<'essays'>): EssaySummaryItem {
  return {
    id: e.id,
    data: {
      title: e.data.title,
      description: e.data.description,
      pubDate: e.data.pubDate,
      imageSrc: e.data.imageSrc,
      imageAlt: e.data.imageAlt,
      category: e.data.category,
      tags: [...e.data.tags],
      author: e.data.author,
    },
  };
}

function mapCollectionBit(b: CollectionEntry<'bits'>): BitSummaryItem {
  return {
    id: b.id,
    data: {
      title: b.data.title,
      description: b.data.description,
      pubDate: b.data.pubDate,
      bitNumber: b.data.bitNumber,
      category: b.data.category,
      tags: [...b.data.tags],
      author: b.data.author,
    },
  };
}

async function runBatchedD1(
  statements: D1PreparedStatement[],
): Promise<D1Result<Record<string, unknown>>[] | null> {
  const workerEnv = getWorkerEnv();
  const budget = isolateBudgetGuard.checkD1Budget(workerEnv);
  if (!budget.allowed) {
    throw new BudgetExceededError(budget);
  }
  const db = workerEnv?.DB;
  if (!db) {
    return null;
  }

  try {
    const results = await db.batch(statements);
    let totalRowsRead = 0;
    for (const res of results) {
      totalRowsRead += Number(res.meta?.rows_read ?? 0);
    }
    isolateBudgetGuard.recordD1RowsRead(totalRowsRead);
    return results as D1Result<Record<string, unknown>>[];
  } catch (error) {
    if (isolateBudgetGuard.tripOnQuotaError(error)) {
      const nextBudget = isolateBudgetGuard.checkD1Budget(workerEnv);
      if (!nextBudget.allowed) {
        throw new BudgetExceededError(nextBudget);
      }
    }
    const msg = error instanceof Error ? error.message : String(error ?? '');
    if (/no such (?:table|column)|wrong number of arguments|column index out of range/i.test(msg)) {
      return null;
    }
    throw error;
  }
}

/**
 * Deploy-immutable cache version handshake:
 * - Reads `site_meta.sync_version` once per Worker isolate (1 row_read).
 * - If it matches the build-baked `__EXPECTED_CONTENT_VERSION__`, locks forever for
 *   this isolate (0 further D1 version checks) and unlocks 30-day caches.default TTLs.
 * - During the brief deploy race window before GitHub Actions finishes D1 sync, uses
 *   a 30s re-check + 30s edge TTL so stale pre-sync rows are never frozen in cache.
 */
export async function resolveCacheVersion(): Promise<{ version: string; locked: boolean }> {
  const now = Date.now();
  const formatKey = (contentVersion: string) => `${BUILD_VERSION}-${contentVersion}`;
  if (versionState?.locked) {
    return { version: formatKey(versionState.version), locked: true };
  }
  if (versionState && now < versionState.expiresAtMs) {
    return { version: formatKey(versionState.version), locked: false };
  }

  const workerEnv = getWorkerEnv();
  const db = workerEnv?.DB;
  if (!db) {
    return { version: formatKey(EXPECTED_CONTENT_VERSION), locked: false };
  }

  try {
    const batch = await runBatchedD1([
      db.prepare(`SELECT value FROM site_meta WHERE key = 'sync_version'`),
    ]);
    const row = batch?.[0]?.results?.[0] as { value?: string } | undefined;
    const d1Version = row?.value ? String(row.value) : null;
    if (d1Version && d1Version === EXPECTED_CONTENT_VERSION) {
      if (versionState?.version !== d1Version) {
        archiveMetaCache.clear();
      }
      versionState = { version: d1Version, locked: true, expiresAtMs: Number.POSITIVE_INFINITY };
      return { version: formatKey(d1Version), locked: true };
    }
    const fallbackVersion = d1Version ?? EXPECTED_CONTENT_VERSION;
    if (versionState?.version !== fallbackVersion) {
      archiveMetaCache.clear();
    }
    versionState = { version: fallbackVersion, locked: false, expiresAtMs: now + UNLOCKED_RECHECK_MS };
    return { version: formatKey(fallbackVersion), locked: false };
  } catch (error) {
    if (error instanceof BudgetExceededError) {
      return {
        version: formatKey(versionState?.version ?? EXPECTED_CONTENT_VERSION),
        locked: false,
      };
    }
    return { version: formatKey(EXPECTED_CONTENT_VERSION), locked: false };
  }
}

async function loadArchiveMetadataFromD1(
  db: D1Database,
  type: 'essay' | 'bit',
): Promise<{ allCount: number; tagCounts: TagCount[] } | null> {
  const { version, locked } = await resolveCacheVersion();
  const now = Date.now();
  const cached = archiveMetaCache.get(type);
  if (cached && cached.version === version && now < cached.expiresAtMs) {
    return { allCount: cached.allCount, tagCounts: cached.tagCounts };
  }

  const batch = await runBatchedD1([
    db.prepare(`SELECT count FROM site_stats WHERE type = ?`).bind(type),
    db
      .prepare(
        `SELECT tag_slug, tag_label, count
         FROM tag_counts
         WHERE type = ?
         ORDER BY count DESC, tag_label ASC`,
      )
      .bind(type),
  ]);
  if (!batch) return null;

  const allCount = Number((batch[0]?.results?.[0] as { count?: number } | undefined)?.count ?? 0);
  if (allCount === 0) return null;

  const tagCounts: TagCount[] = ((batch[1]?.results ?? []) as unknown as D1TagCountRow[]).map(
    (row) => ({
      tag: row.tag_label,
      slug: row.tag_slug,
      count: Number(row.count),
    }),
  );

  archiveMetaCache.set(type, {
    version,
    expiresAtMs: locked ? Number.POSITIVE_INFINITY : now + UNLOCKED_RECHECK_MS,
    allCount,
    tagCounts,
  });

  return { allCount, tagCounts };
}

export async function resolveArchiveRoute<T>(
  rawPage: string | undefined,
  rawTag: string | undefined,
  loader: (pageNumber: number, tagSlug?: string) => Promise<PaginatedArchiveResult<T> | null>,
): Promise<PaginatedArchiveResult<T> | Response | null> {
  const pageParam = rawPage ?? '1';
  if (!/^[1-9]\d*$/.test(pageParam)) return null;
  if (rawTag !== undefined && (!/^[a-z0-9-]+$/.test(rawTag) || !VALID_TAG_SLUGS.has(rawTag))) {
    return null;
  }

  try {
    const data = await loader(Number.parseInt(pageParam, 10), rawTag);
    if (!data || (rawTag !== undefined && !data.activeTagLabel)) {
      return null;
    }
    return data;
  } catch (error) {
    if (error instanceof BudgetExceededError) {
      return createBudgetBlockedResponse(error.check, false);
    }
    throw error;
  }
}

async function loadPaginatedArchiveD1<T>(
  type: 'essay' | 'bit',
  pageSize: number,
  basePath: string,
  pageNumber: number,
  tagSlug: string | undefined,
  mapRow: (row: D1EntryRow) => T,
): Promise<PaginatedArchiveResult<T> | null | undefined> {
  const db = getWorkerEnv()?.DB;
  if (!db) return undefined;

  const meta = await loadArchiveMetadataFromD1(db, type);
  if (!meta) return undefined;

  const { allCount, tagCounts } = meta;
  const activeTag = tagSlug ? tagCounts.find((t) => t.slug === tagSlug) : undefined;
  if (tagSlug && (!activeTag || activeTag.count === 0)) return null;

  const filteredCount = activeTag ? activeTag.count : allCount;
  const page = buildPageInfo(basePath, pageNumber, filteredCount, pageSize);
  // Bounds check before issuing the page-rows query -> 0 D1 row reads on out-of-range pages.
  if (pageNumber > page.lastPage) return null;

  const offset = (pageNumber - 1) * pageSize;
  const rowsStmt = tagSlug
    ? db
        .prepare(
          `SELECT e.slug, e.title, e.description, e.category, e.tags_json, e.author_id,
                  e.bit_number, e.image_src, e.image_alt, e.pub_date
           FROM entry_tags t
           INNER JOIN entries e ON e.id = t.entry_id
           WHERE t.type = ? AND t.tag_slug = ?
           ORDER BY t.pub_date DESC, t.bit_number_int DESC, t.slug ASC
           LIMIT ? OFFSET ?`,
        )
        .bind(type, tagSlug, pageSize, offset)
    : db
        .prepare(
          `SELECT slug, title, description, category, tags_json, author_id,
                  bit_number, image_src, image_alt, pub_date
           FROM entries
           WHERE type = ? AND draft = 0
           ORDER BY pub_date DESC, bit_number_int DESC, slug ASC
           LIMIT ? OFFSET ?`,
        )
        .bind(type, pageSize, offset);

  const batch = await runBatchedD1([rowsStmt]);
  if (!batch) return undefined;

  const items = ((batch[0]?.results ?? []) as unknown as D1EntryRow[]).map(mapRow);
  return {
    items,
    page,
    allCount,
    filteredCount,
    tagCounts,
    activeTagLabel: activeTag?.tag,
    source: 'd1',
  };
}

const MAX_ARCHIVE_PAGE = 100_000;

export async function loadPaginatedEssays(
  pageNumber: number,
  tagSlug?: string,
): Promise<PaginatedArchiveResult<EssaySummaryItem> | null> {
  if (!Number.isSafeInteger(pageNumber) || pageNumber < 1 || pageNumber > MAX_ARCHIVE_PAGE) {
    return null;
  }
  if (tagSlug && !VALID_TAG_SLUGS.has(tagSlug)) return null;
  const basePath = tagSlug ? `/essays/tag/${tagSlug}` : '/essays';

  const d1Result = await loadPaginatedArchiveD1(
    'essay',
    ESSAYS_PAGE_SIZE,
    basePath,
    pageNumber,
    tagSlug,
    mapEssayRow,
  );
  if (d1Result !== undefined) return d1Result;

  // Fallback for unseeded local environments
  const allEssays = await getSortedEssays();
  const tagCounts = getTagCounts(allEssays);
  const activeTag = tagSlug ? tagCounts.find((t) => t.slug === tagSlug) : undefined;
  if (tagSlug && !activeTag) return null;

  const filtered = activeTag
    ? allEssays.filter((e) => e.data.tags.includes(activeTag.tag as (typeof e.data.tags)[number]))
    : allEssays;
  const page = buildPageInfo(basePath, pageNumber, filtered.length, ESSAYS_PAGE_SIZE);
  if (pageNumber > page.lastPage) return null;

  const start = (pageNumber - 1) * ESSAYS_PAGE_SIZE;
  return {
    items: filtered.slice(start, start + ESSAYS_PAGE_SIZE).map(mapCollectionEssay),
    page,
    allCount: allEssays.length,
    filteredCount: filtered.length,
    tagCounts,
    activeTagLabel: activeTag?.tag,
    source: 'fallback',
  };
}

export async function loadPaginatedBits(
  pageNumber: number,
  tagSlug?: string,
): Promise<PaginatedArchiveResult<BitSummaryItem> | null> {
  if (!Number.isSafeInteger(pageNumber) || pageNumber < 1 || pageNumber > MAX_ARCHIVE_PAGE) {
    return null;
  }
  if (tagSlug && !VALID_TAG_SLUGS.has(tagSlug)) return null;
  const basePath = tagSlug ? `/bits/tag/${tagSlug}` : '/bits';

  const d1Result = await loadPaginatedArchiveD1(
    'bit',
    BITS_PAGE_SIZE,
    basePath,
    pageNumber,
    tagSlug,
    mapBitRow,
  );
  if (d1Result !== undefined) return d1Result;

  const allBits = await getSortedBits();
  const tagCounts = getTagCounts(allBits);
  const activeTag = tagSlug ? tagCounts.find((t) => t.slug === tagSlug) : undefined;
  if (tagSlug && !activeTag) return null;

  const filtered = activeTag
    ? allBits.filter((b) => b.data.tags.includes(activeTag.tag as (typeof b.data.tags)[number]))
    : allBits;
  const page = buildPageInfo(basePath, pageNumber, filtered.length, BITS_PAGE_SIZE);
  if (pageNumber > page.lastPage) return null;

  const start = (pageNumber - 1) * BITS_PAGE_SIZE;
  return {
    items: filtered.slice(start, start + BITS_PAGE_SIZE).map(mapCollectionBit),
    page,
    allCount: allBits.length,
    filteredCount: filtered.length,
    tagCounts,
    activeTagLabel: activeTag?.tag,
    source: 'fallback',
  };
}

export async function loadAuthorProfile(
  authorId: string,
  tab: AuthorTab,
  pageNumber: number,
): Promise<AuthorProfileResult | null> {
  if (!Number.isSafeInteger(pageNumber) || pageNumber < 1 || pageNumber > MAX_ARCHIVE_PAGE) {
    return null;
  }
  // Pre-D1 static allowlist check -> 0 D1 reads on unknown/bot author slugs.
  if (!AUTHORS_BY_ID.has(authorId)) return null;
  if (tab === 'all' && pageNumber > 1) return null;

  const db = getWorkerEnv()?.DB;
  const basePath = `/authors/${authorId}`;
  const essayPageNum = tab === 'essays' ? pageNumber : 1;
  const bitPageNum = tab === 'bits' ? pageNumber : 1;

  if (db) {
    const essayOffset = (essayPageNum - 1) * ESSAYS_PAGE_SIZE;
    const bitOffset = (bitPageNum - 1) * BITS_PAGE_SIZE;
    const needEssays = tab !== 'bits';
    const needBits = tab !== 'essays';

    const statements: D1PreparedStatement[] = [
      db
        .prepare(
          `SELECT id, name, bio, links_json, content_hash, essay_count, bit_count, top_topics_json, latest_pub_date
           FROM authors
           WHERE id = ?`,
        )
        .bind(authorId),
    ];

    const essaysIdx = needEssays ? statements.length : -1;
    if (needEssays) {
      statements.push(
        db
          .prepare(
            `SELECT slug, title, description, category, tags_json, author_id,
                    bit_number, image_src, image_alt, pub_date
             FROM entries
             WHERE author_id = ? AND type = 'essay' AND draft = 0
             ORDER BY pub_date DESC, bit_number_int DESC, slug ASC
             LIMIT ? OFFSET ?`,
          )
          .bind(authorId, ESSAYS_PAGE_SIZE, essayOffset),
      );
    }

    const bitsIdx = needBits ? statements.length : -1;
    if (needBits) {
      statements.push(
        db
          .prepare(
            `SELECT slug, title, description, category, tags_json, author_id,
                    bit_number, image_src, image_alt, pub_date
             FROM entries
             WHERE author_id = ? AND type = 'bit' AND draft = 0
             ORDER BY pub_date DESC, bit_number_int DESC, slug ASC
             LIMIT ? OFFSET ?`,
          )
          .bind(authorId, BITS_PAGE_SIZE, bitOffset),
      );
    }

    const batch = await runBatchedD1(statements);
    const authorRow = batch?.[0]?.results?.[0] as unknown as D1AuthorProfileRow | undefined;

    // Only accept precomputed counters once sync has written a non-empty content_hash
    // (Migration 0003 clears authors.content_hash = '' before sync populates stats).
    if (batch && authorRow && authorRow.content_hash !== '') {
      const essayCount = Number(authorRow.essay_count ?? 0);
      const bitCount = Number(authorRow.bit_count ?? 0);
      const essaysPage = buildPageInfo(basePath, essayPageNum, essayCount, ESSAYS_PAGE_SIZE, '?tab=essays');
      const bitsPage = buildPageInfo(basePath, bitPageNum, bitCount, BITS_PAGE_SIZE, '?tab=bits');
      if (tab === 'essays' && essayPageNum > essaysPage.lastPage) return null;
      if (tab === 'bits' && bitPageNum > bitsPage.lastPage) return null;

      const essays =
        essaysIdx !== -1
          ? ((batch[essaysIdx]?.results ?? []) as unknown as D1EntryRow[]).map(mapEssayRow)
          : [];
      const bits =
        bitsIdx !== -1
          ? ((batch[bitsIdx]?.results ?? []) as unknown as D1EntryRow[]).map(mapBitRow)
          : [];

      return {
        author: {
          id: authorRow.id,
          name: authorRow.name,
          bio: authorRow.bio ?? undefined,
          links: parseAuthorLinks(authorRow.links_json),
        },
        essayCount,
        bitCount,
        topTopics: parseJsonArray<string>(authorRow.top_topics_json),
        latestPubDate: authorRow.latest_pub_date ? new Date(authorRow.latest_pub_date) : undefined,
        essays,
        bits,
        essaysPage,
        bitsPage,
        source: 'd1',
      };
    }
  }

  // Fallback for unseeded local environments
  const rawAuthor = AUTHORS.find((a) => a.id === authorId);
  if (!rawAuthor) return null;
  const author = rawAuthor as Author;
  const [allEssays, allBits] = await Promise.all([getSortedEssays(), getSortedBits()]);
  const grouped = groupContentByAuthor(allEssays, allBits);
  const authored = grouped.get(rawAuthor.id);
  const authorEssays = authored?.essays ?? [];
  const authorBits = authored?.bits ?? [];

  const essaysPage = buildPageInfo(basePath, essayPageNum, authorEssays.length, ESSAYS_PAGE_SIZE, '?tab=essays');
  const bitsPage = buildPageInfo(basePath, bitPageNum, authorBits.length, BITS_PAGE_SIZE, '?tab=bits');
  if (tab === 'essays' && essayPageNum > essaysPage.lastPage) return null;
  if (tab === 'bits' && bitPageNum > bitsPage.lastPage) return null;

  const eStart = (essayPageNum - 1) * ESSAYS_PAGE_SIZE;
  const bStart = (bitPageNum - 1) * BITS_PAGE_SIZE;
  const latestPubDate = [...authorEssays, ...authorBits]
    .map((entry) => entry.data.pubDate)
    .sort((a, b) => b.valueOf() - a.valueOf())[0];

  return {
    author,
    essayCount: authorEssays.length,
    bitCount: authorBits.length,
    topTopics: getTagCounts([...authorEssays, ...authorBits])
      .slice(0, 5)
      .map((t) => t.tag),
    latestPubDate,
    essays: tab === 'bits' ? [] : authorEssays.slice(eStart, eStart + ESSAYS_PAGE_SIZE).map(mapCollectionEssay),
    bits: tab === 'essays' ? [] : authorBits.slice(bStart, bStart + BITS_PAGE_SIZE).map(mapCollectionBit),
    essaysPage,
    bitsPage,
    source: 'fallback',
  };
}

export async function searchD1Content(
  rawQuery: string,
  typeFilter: SearchTypeFilter,
  limit: number,
): Promise<D1SearchResponse> {
  const safeLimit = Math.min(Math.max(1, limit), 50);
  const { matchQuery, tokens } = buildFts5MatchQuery(rawQuery);
  const emptyCounts: Record<SearchTypeFilter, number> = {
    all: 0,
    essay: 0,
    bit: 0,
    'logic-module': 0,
  };

  if (!matchQuery) {
    return {
      query: rawQuery.trim(),
      type: typeFilter,
      counts: emptyCounts,
      results: [],
      totalMatches: 0,
      source: 'd1',
    };
  }

  const db = getWorkerEnv()?.DB;

  if (db) {
    const effectiveMatch =
      typeFilter === 'all' ? matchQuery : buildTypedFts5MatchQuery(matchQuery, typeFilter);

    const countsStmt = db
      .prepare(
        `SELECT type, COUNT(*) AS count
         FROM search_fts
         WHERE search_fts MATCH ?
         GROUP BY type`,
      )
      .bind(matchQuery);

    // Direct FTS5 query with `type_token` inverted-index intersection and `prefix='2 3'`.
    const searchStmt = db
      .prepare(
        `SELECT entry_id, type, url, meta, author_name, pub_date,
                title, description, category, tags_json,
                snippet(search_fts, 13, '', '', '…', 26) AS snippet_text,
                bm25(search_fts, 0, 0, 0, 0, 0, 0, 0, 4.0, 10.0, 4.0, 5.0, 6.0, 5.0, 1.0) AS rank
         FROM search_fts
         WHERE search_fts MATCH ?
         ORDER BY rank ASC, title ASC
         LIMIT ?`,
      )
      .bind(effectiveMatch, safeLimit);

    const batch = await runBatchedD1([countsStmt, searchStmt]);

    if (batch) {
      const countRows = (batch[0]?.results ?? []) as unknown as Array<{
        type: 'essay' | 'bit' | 'logic-module';
        count: number;
      }>;

      // Only probe whether search_fts is seeded when counts is empty (saves 1 query on all normal hits).
      let isSeeded = countRows.length > 0;
      if (!isSeeded) {
        const probe = await runBatchedD1([db.prepare(`SELECT 1 AS ok FROM search_fts LIMIT 1`)]);
        isSeeded = (probe?.[0]?.results?.length ?? 0) > 0;
      }

      if (isSeeded) {
        const counts: Record<SearchTypeFilter, number> = { ...emptyCounts };
        for (const row of countRows) {
          const c = Number(row.count);
          counts[row.type] = c;
          counts.all += c;
        }

        const ftsRows = (batch[1]?.results ?? []) as unknown as D1FtsRow[];
        const results: SearchResult[] = ftsRows.map((row) => {
          const snippetCandidate = (row.snippet_text ?? '').trim();
          const descHasToken = tokens.some((tok) =>
            row.description.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().includes(tok),
          );
          return {
            entry: {
              id: row.entry_id,
              type: row.type,
              url: row.url,
              title: row.title,
              description: row.description,
              category: row.category,
              tags: parseJsonArray<string>(row.tags_json),
              meta: row.meta,
              author: row.author_name || undefined,
              pubDate: row.pub_date || undefined,
              headings: [],
              excerpt: '',
            },
            score: -Number(row.rank ?? 0),
            snippet: descHasToken || !snippetCandidate ? row.description : snippetCandidate,
            matchedTokens: tokens,
          };
        });

        return {
          query: rawQuery.trim(),
          type: typeFilter,
          counts,
          results,
          totalMatches: counts[typeFilter],
          source: 'd1',
        };
      }
    }
  }

  // Fallback for unseeded local dev environments
  const [essays, bits, logicModules] = await Promise.all([
    getSortedEssays(),
    getSortedBits(),
    getSortedLogicModules(),
  ]);
  const fallbackEntries: SearchIndexEntry[] = [
    ...essays.map((essay): SearchIndexEntry => ({
      id: `essay:${essay.id}`,
      type: 'essay',
      url: `/essays/${essay.id}/`,
      title: essay.data.title,
      description: essay.data.description,
      category: essay.data.category,
      tags: [...essay.data.tags],
      meta: `Essay · ${essay.data.category}`,
      author: getAuthorById(essay.data.author).name,
      pubDate: essay.data.pubDate.toISOString(),
      headings: extractHeadingsFromMdx(essay.body),
      excerpt: stripMdxToPlainText(essay.body).slice(0, 2400),
    })),
    ...bits.map((bit): SearchIndexEntry => ({
      id: `bit:${bit.id}`,
      type: 'bit',
      url: `/bits/${bit.id}/`,
      title: bit.data.title,
      description: bit.data.description,
      category: bit.data.category,
      tags: [...bit.data.tags],
      meta: `Bit ${bit.data.bitNumber} · ${bit.data.category}`,
      author: getAuthorById(bit.data.author).name,
      pubDate: bit.data.pubDate.toISOString(),
      headings: extractHeadingsFromMdx(bit.body),
      excerpt: stripMdxToPlainText(bit.body).slice(0, 2400),
    })),
    ...logicModules.map((mod): SearchIndexEntry => {
      const sectionLabel = getLogicSectionLabel(mod.data.section);
      return {
        id: `logic-module:${mod.id}`,
        type: 'logic-module',
        url: `/logic-modules/${mod.id}/`,
        title: mod.data.title,
        description: mod.data.description,
        category: sectionLabel,
        tags: [sectionLabel, mod.data.difficulty, mod.data.moduleNumber],
        meta: `${mod.data.moduleNumber} · ${sectionLabel}`,
        headings: extractHeadingsFromMdx(mod.body),
        excerpt: stripMdxToPlainText(mod.body).slice(0, 2400),
      };
    }),
  ];

  const counts = countResultsByType(fallbackEntries, rawQuery);
  const matches = searchEntries(fallbackEntries, rawQuery, typeFilter);

  return {
    query: rawQuery.trim(),
    type: typeFilter,
    counts,
    results: matches.slice(0, safeLimit),
    totalMatches: matches.length,
    source: 'fallback',
  };
}
