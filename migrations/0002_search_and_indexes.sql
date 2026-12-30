-- Philosophy Spread D1 Migration 0002 (Issue #41 review hardening)
-- 1. Upgrade idx_entry_tags_lookup into a covering index (includes tag_label) so
--    GROUP BY tag_slug, tag_label avoids table lookups.
-- 2. Rebuild search_fts so author_name is indexed (search parity with local search)
--    and tags_json preserves exact multi-word tag labels.
-- 3. Reset entries.content_hash so the next incremental D1 sync repopulates search_fts.

DROP INDEX IF EXISTS idx_entry_tags_lookup;
CREATE INDEX idx_entry_tags_lookup ON entry_tags (type, tag_slug, tag_label, entry_id);

DROP TABLE IF EXISTS search_fts;
CREATE VIRTUAL TABLE search_fts USING fts5(
  entry_id UNINDEXED,
  type UNINDEXED,
  url UNINDEXED,
  meta UNINDEXED,
  pub_date UNINDEXED,
  tags_json UNINDEXED,
  author_name,
  title,
  description,
  category,
  tags,
  headings,
  body_text,
  tokenize = 'unicode61 remove_diacritics 2'
);

UPDATE entries SET content_hash = '';
