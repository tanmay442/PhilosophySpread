import type { CollectionEntry } from 'astro:content';
import { env } from 'cloudflare:workers';
import { AUTHORS, type Author } from '../constants/authors';
import { BITS_PAGE_SIZE, ESSAYS_PAGE_SIZE } from '../constants/pagination';
import { formatArchivePageUrl } from './archive-pagination';
import {
  createBudgetBlockedResponse,
  isolateBudgetGuard,
  type BudgetCheckResult,
  type BudgetEnvLike,
} from './cf-budget';
import { getTagCounts, type TagCount } from './facets';
import { buildFts5MatchQuery } from './fts-query';
import { getSortedBits, getSortedEssays, getSortedLogicModules } from './latest';
import { extractHeadingsFromMdx, stripMdxToPlainText } from './reading';
import {
  countResultsByType,
  searchEntries,
  type SearchIndexEntry,
  type SearchResult,
  type SearchTypeFilter,
} from './search';
import { getLogicSectionLabel } from '../constants/logic-modules';
import { getAuthorById, getAuthorProfilePath, groupContentByAuthor } from './authors';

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

interface ContributorDirectoryItem {
  author: Author;
  profilePath: string;
  essayCount: number;
  bitCount: number;
  topTopics: string[];
  latestWork: {
    title: string;
    href: string;
    kind: 'Essay' | 'Idea-Bit';
    date: Date;
  } | null;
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

interface D1AuthorRow {
  id: string;
  name: string;
  bio: string | null;
  links_json: string;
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

function buildPageInfo(basePath: string, currentPage: number, totalItems: number, pageSize: number, querySuffix = ''): ArchivePageInfo {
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

function buildD1ArchiveResult<T>(
  batch: D1Result<Record<string, unknown>>[],
  basePath: string,
  pageNumber: number,
  pageSize: number,
  tagSlug: string | undefined,
  mapRow: (row: D1EntryRow) => T,
): PaginatedArchiveResult<T> | null | undefined {
  const allCount = Number((batch[0]?.results?.[0] as { count?: number } | undefined)?.count ?? 0);
  if (allCount === 0) return undefined;

  const hasTagFilter = Boolean(tagSlug);
  const filteredCount = hasTagFilter
    ? Number((batch[1]?.results?.[0] as { count?: number } | undefined)?.count ?? 0)
    : allCount;
  const rowsIdx = hasTagFilter ? 2 : 1;
  const tagsIdx = hasTagFilter ? 3 : 2;
  const tagRows = (batch[tagsIdx]?.results ?? []) as unknown as D1TagCountRow[];
  const tagCounts: TagCount[] = tagRows.map((row) => ({
    tag: row.tag_label,
    slug: row.tag_slug,
    count: Number(row.count),
  }));
  const activeTagLabel = tagSlug ? tagCounts.find((t) => t.slug === tagSlug)?.tag : undefined;
  if (tagSlug && (filteredCount === 0 || !activeTagLabel)) return null;

  const page = buildPageInfo(basePath, pageNumber, filteredCount, pageSize);
  if (pageNumber > page.lastPage) return null;

  const items = ((batch[rowsIdx]?.results ?? []) as unknown as D1EntryRow[]).map(mapRow);
  return { items, page, allCount, filteredCount, tagCounts, activeTagLabel, source: 'd1' };
}

export async function resolveArchiveRoute<T>(
  rawPage: string | undefined,
  rawTag: string | undefined,
  loader: (pageNumber: number, tagSlug?: string) => Promise<PaginatedArchiveResult<T> | null>,
): Promise<PaginatedArchiveResult<T> | Response | null> {
  const pageParam = rawPage ?? '1';
  if (!/^[1-9]\d*$/.test(pageParam)) return null;
  if (rawTag !== undefined && !/^[a-z0-9-]+$/.test(rawTag)) return null;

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
      throw new BudgetExceededError(isolateBudgetGuard.checkD1Budget(workerEnv));
    }
    const msg = error instanceof Error ? error.message : String(error ?? '');
    // Only allow fallback when D1 tables aren't initialized yet in a fresh local checkout.
    if (/no such table/i.test(msg)) {
      return null;
    }
    throw error;
  }
}

export async function loadPaginatedEssays(
  pageNumber: number,
  tagSlug?: string,
): Promise<PaginatedArchiveResult<EssaySummaryItem> | null> {
  if (!Number.isInteger(pageNumber) || pageNumber < 1) return null;
  const workerEnv = getWorkerEnv();
  const db = workerEnv?.DB;
  const basePath = tagSlug ? `/essays/tag/${tagSlug}` : '/essays';

  if (db) {
    const offset = (pageNumber - 1) * ESSAYS_PAGE_SIZE;
    const allCountStmt = db.prepare(`SELECT COUNT(*) AS count FROM entries WHERE type = 'essay' AND draft = 0`);

    const rowsStmt = tagSlug
      ? db
          .prepare(
            `SELECT e.slug, e.title, e.description, e.category, e.tags_json, e.author_id,
                    e.bit_number, e.image_src, e.image_alt, e.pub_date
             FROM entries e
             INNER JOIN entry_tags t ON t.entry_id = e.id
             WHERE e.type = 'essay' AND e.draft = 0 AND t.type = 'essay' AND t.tag_slug = ?
             ORDER BY e.pub_date DESC, e.bit_number_int DESC, e.slug ASC
             LIMIT ? OFFSET ?`,
          )
          .bind(tagSlug, ESSAYS_PAGE_SIZE, offset)
      : db
          .prepare(
            `SELECT slug, title, description, category, tags_json, author_id,
                    bit_number, image_src, image_alt, pub_date
             FROM entries
             WHERE type = 'essay' AND draft = 0
             ORDER BY pub_date DESC, bit_number_int DESC, slug ASC
             LIMIT ? OFFSET ?`,
          )
          .bind(ESSAYS_PAGE_SIZE, offset);

    const tagsStmt = db.prepare(
      `SELECT tag_slug, tag_label, COUNT(*) AS count
       FROM entry_tags
       WHERE type = 'essay'
       GROUP BY tag_slug, tag_label
       ORDER BY count DESC, tag_label ASC`,
    );

    const statements = tagSlug
      ? [
          allCountStmt,
          db
            .prepare(
              `SELECT COUNT(*) AS count FROM entries e
               INNER JOIN entry_tags t ON t.entry_id = e.id
               WHERE e.type = 'essay' AND e.draft = 0 AND t.type = 'essay' AND t.tag_slug = ?`,
            )
            .bind(tagSlug),
          rowsStmt,
          tagsStmt,
        ]
      : [allCountStmt, rowsStmt, tagsStmt];

    const batch = await runBatchedD1(statements);
    if (batch) {
      const parsed = buildD1ArchiveResult(batch, basePath, pageNumber, ESSAYS_PAGE_SIZE, tagSlug, mapEssayRow);
      if (parsed !== undefined) return parsed;
    }
  }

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
  const items = filtered.slice(start, start + ESSAYS_PAGE_SIZE).map(mapCollectionEssay);
  return {
    items,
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
  if (!Number.isInteger(pageNumber) || pageNumber < 1) return null;
  const workerEnv = getWorkerEnv();
  const db = workerEnv?.DB;
  const basePath = tagSlug ? `/bits/tag/${tagSlug}` : '/bits';

  if (db) {
    const offset = (pageNumber - 1) * BITS_PAGE_SIZE;
    const allCountStmt = db.prepare(`SELECT COUNT(*) AS count FROM entries WHERE type = 'bit' AND draft = 0`);

    const rowsStmt = tagSlug
      ? db
          .prepare(
            `SELECT e.slug, e.title, e.description, e.category, e.tags_json, e.author_id,
                    e.bit_number, e.image_src, e.image_alt, e.pub_date
             FROM entries e
             INNER JOIN entry_tags t ON t.entry_id = e.id
             WHERE e.type = 'bit' AND e.draft = 0 AND t.type = 'bit' AND t.tag_slug = ?
             ORDER BY e.pub_date DESC, e.bit_number_int DESC, e.slug ASC
             LIMIT ? OFFSET ?`,
          )
          .bind(tagSlug, BITS_PAGE_SIZE, offset)
      : db
          .prepare(
            `SELECT slug, title, description, category, tags_json, author_id,
                    bit_number, image_src, image_alt, pub_date
             FROM entries
             WHERE type = 'bit' AND draft = 0
             ORDER BY pub_date DESC, bit_number_int DESC, slug ASC
             LIMIT ? OFFSET ?`,
          )
          .bind(BITS_PAGE_SIZE, offset);

    const tagsStmt = db.prepare(
      `SELECT tag_slug, tag_label, COUNT(*) AS count
       FROM entry_tags
       WHERE type = 'bit'
       GROUP BY tag_slug, tag_label
       ORDER BY count DESC, tag_label ASC`,
    );

    const statements = tagSlug
      ? [
          allCountStmt,
          db
            .prepare(
              `SELECT COUNT(*) AS count FROM entries e
               INNER JOIN entry_tags t ON t.entry_id = e.id
               WHERE e.type = 'bit' AND e.draft = 0 AND t.type = 'bit' AND t.tag_slug = ?`,
            )
            .bind(tagSlug),
          rowsStmt,
          tagsStmt,
        ]
      : [allCountStmt, rowsStmt, tagsStmt];

    const batch = await runBatchedD1(statements);
    if (batch) {
      const parsed = buildD1ArchiveResult(batch, basePath, pageNumber, BITS_PAGE_SIZE, tagSlug, mapBitRow);
      if (parsed !== undefined) return parsed;
    }
  }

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
  const items = filtered.slice(start, start + BITS_PAGE_SIZE).map(mapCollectionBit);
  return {
    items,
    page,
    allCount: allBits.length,
    filteredCount: filtered.length,
    tagCounts,
    activeTagLabel: activeTag?.tag,
    source: 'fallback',
  };
}

export async function loadAuthorsDirectory(): Promise<{
  contributors: ContributorDirectoryItem[];
  totalEssays: number;
  totalBits: number;
  source: 'd1' | 'fallback';
}> {
  const workerEnv = getWorkerEnv();
  const db = workerEnv?.DB;

  if (db) {
    const batch = await runBatchedD1([
      db.prepare(`SELECT id, name, bio, links_json FROM authors ORDER BY sort_order ASC, name ASC`),
      db.prepare(
        `SELECT author_id, type, COUNT(*) AS count
         FROM entries
         WHERE draft = 0 AND type IN ('essay', 'bit') AND author_id IS NOT NULL
         GROUP BY author_id, type`,
      ),
      db.prepare(
        `SELECT e.author_id, t.tag_label, COUNT(*) AS count
         FROM entries e
         INNER JOIN entry_tags t ON t.entry_id = e.id
         WHERE e.draft = 0 AND e.type IN ('essay', 'bit') AND e.author_id IS NOT NULL
         GROUP BY e.author_id, t.tag_label
         ORDER BY e.author_id ASC, count DESC, t.tag_label ASC`,
      ),
      db.prepare(
        `SELECT author_id, type, slug, title, pub_date
         FROM (
           SELECT author_id, type, slug, title, pub_date,
                  ROW_NUMBER() OVER (PARTITION BY author_id ORDER BY pub_date DESC, bit_number_int DESC, slug ASC) AS rn
           FROM entries
           WHERE draft = 0 AND type IN ('essay', 'bit') AND author_id IS NOT NULL
         )
         WHERE rn = 1`,
      ),
    ]);

    if (batch) {
      const authorRows = (batch[0]?.results ?? []) as unknown as D1AuthorRow[];
      if (authorRows.length > 0) {
        const countRows = (batch[1]?.results ?? []) as unknown as Array<{
          author_id: string;
          type: 'essay' | 'bit';
          count: number;
        }>;
        const topicRows = (batch[2]?.results ?? []) as unknown as Array<{
          author_id: string;
          tag_label: string;
        }>;
        const latestRows = (batch[3]?.results ?? []) as unknown as Array<{
          author_id: string;
          type: 'essay' | 'bit';
          slug: string;
          title: string;
          pub_date: string;
        }>;

        const countsByAuthor = new Map<string, { essays: number; bits: number }>();
        let totalEssays = 0;
        let totalBits = 0;
        for (const row of countRows) {
          const entry = countsByAuthor.get(row.author_id) ?? { essays: 0, bits: 0 };
          if (row.type === 'essay') {
            entry.essays = Number(row.count);
            totalEssays += entry.essays;
          } else {
            entry.bits = Number(row.count);
            totalBits += entry.bits;
          }
          countsByAuthor.set(row.author_id, entry);
        }

        const topicsByAuthor = new Map<string, string[]>();
        for (const row of topicRows) {
          const list = topicsByAuthor.get(row.author_id) ?? [];
          if (list.length < 4) list.push(row.tag_label);
          topicsByAuthor.set(row.author_id, list);
        }

        const latestByAuthor = new Map<string, ContributorDirectoryItem['latestWork']>();
        for (const row of latestRows) {
          latestByAuthor.set(row.author_id, {
            title: row.title,
            href: row.type === 'essay' ? `/essays/${row.slug}/` : `/bits/${row.slug}/`,
            kind: row.type === 'essay' ? 'Essay' : 'Idea-Bit',
            date: new Date(row.pub_date),
          });
        }

        const contributors: ContributorDirectoryItem[] = authorRows.map((row) => {
          const counts = countsByAuthor.get(row.id) ?? { essays: 0, bits: 0 };
          const links = parseAuthorLinks(row.links_json);
          return {
            author: {
              id: row.id,
              name: row.name,
              bio: row.bio ?? undefined,
              links,
            },
            profilePath: getAuthorProfilePath(row.id),
            essayCount: counts.essays,
            bitCount: counts.bits,
            topTopics: topicsByAuthor.get(row.id) ?? [],
            latestWork: latestByAuthor.get(row.id) ?? null,
          };
        });

        return { contributors, totalEssays, totalBits, source: 'd1' };
      }
    }
  }

  // Fallback
  const [essays, bits] = await Promise.all([getSortedEssays(), getSortedBits()]);
  const grouped = groupContentByAuthor(essays, bits);
  const contributors: ContributorDirectoryItem[] = AUTHORS.map((rawAuthor) => {
    const author = rawAuthor as Author;
    const authored = grouped.get(rawAuthor.id);
    const authorEssays = authored?.essays ?? [];
    const authorBits = authored?.bits ?? [];
    const latestCandidates: NonNullable<ContributorDirectoryItem['latestWork']>[] = [];
    if (authorEssays[0]) {
      latestCandidates.push({
        title: authorEssays[0].data.title,
        href: `/essays/${authorEssays[0].id}/`,
        kind: 'Essay',
        date: authorEssays[0].data.pubDate,
      });
    }
    if (authorBits[0]) {
      latestCandidates.push({
        title: authorBits[0].data.title,
        href: `/bits/${authorBits[0].id}/`,
        kind: 'Idea-Bit',
        date: authorBits[0].data.pubDate,
      });
    }
    latestCandidates.sort((a, b) => b.date.valueOf() - a.date.valueOf());

    return {
      author,
      profilePath: getAuthorProfilePath(author.id),
      essayCount: authorEssays.length,
      bitCount: authorBits.length,
      topTopics: getTagCounts([...authorEssays, ...authorBits])
        .slice(0, 4)
        .map((t) => t.tag),
      latestWork: latestCandidates[0] ?? null,
    };
  });

  return { contributors, totalEssays: essays.length, totalBits: bits.length, source: 'fallback' };
}

export async function loadAuthorProfile(
  authorId: string,
  tab: AuthorTab,
  pageNumber: number,
): Promise<AuthorProfileResult | null> {
  if (!Number.isInteger(pageNumber) || pageNumber < 1) return null;
  const workerEnv = getWorkerEnv();
  const db = workerEnv?.DB;
  const basePath = `/authors/${authorId}`;
  const essayPageNum = tab === 'essays' ? pageNumber : 1;
  const bitPageNum = tab === 'bits' ? pageNumber : 1;

  if (db) {
    const essayOffset = (essayPageNum - 1) * ESSAYS_PAGE_SIZE;
    const bitOffset = (bitPageNum - 1) * BITS_PAGE_SIZE;
    const needEssays = tab !== 'bits';
    const needBits = tab !== 'essays';

    const statements: D1PreparedStatement[] = [
      db.prepare(`SELECT id, name, bio, links_json FROM authors WHERE id = ?`).bind(authorId),
      db.prepare(`SELECT 1 AS ok FROM authors LIMIT 1`),
      db
        .prepare(
          `SELECT type, COUNT(*) AS count, MAX(pub_date) AS latest_pub_date
           FROM entries
           WHERE author_id = ? AND draft = 0 AND type IN ('essay', 'bit')
           GROUP BY type`,
        )
        .bind(authorId),
      db
        .prepare(
          `SELECT t.tag_label, COUNT(*) AS count
           FROM entries e
           INNER JOIN entry_tags t ON t.entry_id = e.id
           WHERE e.author_id = ? AND e.draft = 0 AND e.type IN ('essay', 'bit')
           GROUP BY t.tag_label
           ORDER BY count DESC, t.tag_label ASC
           LIMIT 5`,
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

    if (batch) {
      const authorRow = batch[0]?.results?.[0] as unknown as D1AuthorRow | undefined;
      if (authorRow) {
        const statsRows = (batch[2]?.results ?? []) as unknown as Array<{
          type: 'essay' | 'bit';
          count: number;
          latest_pub_date: string | null;
        }>;
        let essayCount = 0;
        let bitCount = 0;
        const latestDates: number[] = [];
        for (const row of statsRows) {
          if (row.type === 'essay') essayCount = Number(row.count);
          else bitCount = Number(row.count);
          if (row.latest_pub_date) latestDates.push(new Date(row.latest_pub_date).valueOf());
        }

        const essaysPage = buildPageInfo(basePath, essayPageNum, essayCount, ESSAYS_PAGE_SIZE, '?tab=essays');
        const bitsPage = buildPageInfo(basePath, bitPageNum, bitCount, BITS_PAGE_SIZE, '?tab=bits');
        if (tab === 'essays' && essayPageNum > essaysPage.lastPage) return null;
        if (tab === 'bits' && bitPageNum > bitsPage.lastPage) return null;
        if (tab === 'all' && pageNumber > 1) return null;

        const topTopics = ((batch[3]?.results ?? []) as unknown as Array<{ tag_label: string }>).map(
          (r) => r.tag_label,
        );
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
          topTopics,
          latestPubDate: latestDates.length > 0 ? new Date(Math.max(...latestDates)) : undefined,
          essays,
          bits,
          essaysPage,
          bitsPage,
          source: 'd1',
        };
      }
      // If authors table is seeded in D1 and this slug wasn't found, return 404 without a 2nd round-trip.
      if ((batch[1]?.results?.length ?? 0) > 0) return null;
    }
  }

  // Fallback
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
  if (tab === 'all' && pageNumber > 1) return null;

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

  const workerEnv = getWorkerEnv();
  const db = workerEnv?.DB;

  if (db) {
    const countsStmt = db
      .prepare(
        `SELECT type, COUNT(*) AS count
         FROM search_fts
         WHERE search_fts MATCH ?
         GROUP BY type`,
      )
      .bind(matchQuery);

    const searchStmt =
      typeFilter === 'all'
        ? db
            .prepare(
              `SELECT entry_id, type, url, meta, author_name, pub_date, title, description, category, tags_json,
                      snippet(search_fts, 12, '', '', '…', 26) AS snippet_text,
                      bm25(search_fts, 0, 0, 0, 0, 0, 0, 4.0, 10.0, 4.0, 5.0, 6.0, 5.0, 1.0) AS rank
               FROM search_fts
               WHERE search_fts MATCH ?
               ORDER BY rank ASC, title ASC
               LIMIT ?`,
            )
            .bind(matchQuery, safeLimit)
        : db
            .prepare(
              `SELECT entry_id, type, url, meta, author_name, pub_date, title, description, category, tags_json,
                      snippet(search_fts, 12, '', '', '…', 26) AS snippet_text,
                      bm25(search_fts, 0, 0, 0, 0, 0, 0, 4.0, 10.0, 4.0, 5.0, 6.0, 5.0, 1.0) AS rank
               FROM search_fts
               WHERE search_fts MATCH ? AND type = ?
               ORDER BY rank ASC, title ASC
               LIMIT ?`,
            )
            .bind(matchQuery, typeFilter, safeLimit);

    const hasRowsStmt = db.prepare(`SELECT 1 AS ok FROM search_fts LIMIT 1`);
    const batch = await runBatchedD1([hasRowsStmt, countsStmt, searchStmt]);

    if (batch && (batch[0]?.results?.length ?? 0) > 0) {
      const counts: Record<SearchTypeFilter, number> = { ...emptyCounts };
      for (const row of (batch[1]?.results ?? []) as unknown as Array<{
        type: 'essay' | 'bit' | 'logic-module';
        count: number;
      }>) {
        const c = Number(row.count);
        counts[row.type] = c;
        counts.all += c;
      }

      const ftsRows = (batch[2]?.results ?? []) as unknown as D1FtsRow[];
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
