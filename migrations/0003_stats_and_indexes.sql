-- Philosophy Spread D1 Migration 0003 (Aggressive D1 Read Minimization)
-- 1. Precomputed read-only tables (site_meta, site_stats, tag_counts) eliminate
--    all runtime COUNT(*), GROUP BY, and TEMP B-TREE scans.
-- 2. Denormalized author stats + idx_authors_order turn /authors/ and /authors/[slug]/
--    from ~38,000 / ~11,500 rows_read into ~20 / ~16 rows_read.
-- 3. Denormalized sort columns on entry_tags + idx_entry_tags_archive turn rare-tag
--    pagination from O(N) scans into O(LIMIT) (~18 rows_read).
-- 4. Rebuilt search_fts adds prefix='2 3' and indexed type_token for fast FTS5
--    filtered intersection without scanning unrelated content types.

CREATE TABLE IF NOT EXISTS site_meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS site_stats (
  type TEXT PRIMARY KEY CHECK (type IN ('essay', 'bit', 'logic-module')),
  count INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS tag_counts (
  type TEXT NOT NULL CHECK (type IN ('essay', 'bit')),
  tag_slug TEXT NOT NULL,
  tag_label TEXT NOT NULL,
  count INTEGER NOT NULL,
  PRIMARY KEY (type, tag_slug)
);

CREATE INDEX IF NOT EXISTS idx_tag_counts_order
  ON tag_counts (type, count DESC, tag_label ASC, tag_slug);

ALTER TABLE authors ADD COLUMN essay_count INTEGER NOT NULL DEFAULT 0;
ALTER TABLE authors ADD COLUMN bit_count INTEGER NOT NULL DEFAULT 0;
ALTER TABLE authors ADD COLUMN top_topics_json TEXT NOT NULL DEFAULT '[]';
ALTER TABLE authors ADD COLUMN latest_work_type TEXT;
ALTER TABLE authors ADD COLUMN latest_work_slug TEXT;
ALTER TABLE authors ADD COLUMN latest_work_title TEXT;
ALTER TABLE authors ADD COLUMN latest_pub_date TEXT;

CREATE INDEX IF NOT EXISTS idx_authors_order
  ON authors (sort_order ASC, name ASC);

ALTER TABLE entry_tags ADD COLUMN pub_date TEXT;
ALTER TABLE entry_tags ADD COLUMN bit_number_int INTEGER;
ALTER TABLE entry_tags ADD COLUMN slug TEXT NOT NULL DEFAULT '';

DROP INDEX IF EXISTS idx_entry_tags_lookup;
CREATE INDEX IF NOT EXISTS idx_entry_tags_archive
  ON entry_tags (type, tag_slug, pub_date DESC, bit_number_int DESC, slug ASC, entry_id);

DROP TABLE IF EXISTS search_fts;
CREATE VIRTUAL TABLE search_fts USING fts5(
  entry_id UNINDEXED,
  type UNINDEXED,
  url UNINDEXED,
  meta UNINDEXED,
  pub_date UNINDEXED,
  tags_json UNINDEXED,
  type_token,
  author_name,
  title,
  description,
  category,
  tags,
  headings,
  body_text,
  tokenize = 'unicode61 remove_diacritics 2',
  prefix = '2 3'
);

UPDATE entries SET content_hash = '';
UPDATE authors SET content_hash = '';
