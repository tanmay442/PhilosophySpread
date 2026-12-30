-- Philosophy Spread D1 Schema (Issue #41 - Phase 3)
-- Relational index + FTS5 full-text search synced incrementally from Git MDX

CREATE TABLE IF NOT EXISTS authors (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  bio TEXT,
  links_json TEXT NOT NULL DEFAULT '[]',
  sort_order INTEGER NOT NULL DEFAULT 0,
  content_hash TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS entries (
  id TEXT PRIMARY KEY,
  type TEXT NOT NULL CHECK (type IN ('essay', 'bit', 'logic-module')),
  slug TEXT NOT NULL,
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  category TEXT NOT NULL,
  tags_json TEXT NOT NULL DEFAULT '[]',
  author_id TEXT REFERENCES authors(id),
  bit_number TEXT,
  bit_number_int INTEGER,
  module_number TEXT,
  section TEXT,
  difficulty TEXT,
  image_src TEXT,
  image_alt TEXT,
  featured INTEGER NOT NULL DEFAULT 0,
  draft INTEGER NOT NULL DEFAULT 0,
  pub_date TEXT,
  updated_date TEXT,
  meta TEXT NOT NULL,
  headings_json TEXT NOT NULL DEFAULT '[]',
  excerpt TEXT NOT NULL DEFAULT '',
  content_hash TEXT NOT NULL,
  UNIQUE(type, slug)
);

CREATE TABLE IF NOT EXISTS entry_tags (
  entry_id TEXT NOT NULL REFERENCES entries(id) ON DELETE CASCADE,
  type TEXT NOT NULL CHECK (type IN ('essay', 'bit', 'logic-module')),
  tag_slug TEXT NOT NULL,
  tag_label TEXT NOT NULL,
  PRIMARY KEY (entry_id, tag_slug)
);

-- Covering indexes to keep D1 rows_read minimal on every archive, tag, and author query
CREATE INDEX IF NOT EXISTS idx_entries_archive
  ON entries(type, draft, pub_date DESC, bit_number_int DESC, slug ASC);

CREATE INDEX IF NOT EXISTS idx_entries_author
  ON entries(author_id, type, draft, pub_date DESC, bit_number_int DESC, slug ASC);

CREATE INDEX IF NOT EXISTS idx_entry_tags_lookup
  ON entry_tags(type, tag_slug, entry_id);

-- FTS5 full-text search with native diacritic folding (e.g., Gödel <-> godel)
CREATE VIRTUAL TABLE IF NOT EXISTS search_fts USING fts5(
  entry_id UNINDEXED,
  type UNINDEXED,
  url UNINDEXED,
  meta UNINDEXED,
  author_name UNINDEXED,
  pub_date UNINDEXED,
  title,
  description,
  category,
  tags,
  headings,
  body_text,
  tokenize = 'unicode61 remove_diacritics 2'
);
