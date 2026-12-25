ALTER TABLE comments ADD COLUMN sheet_page_id TEXT;
ALTER TABLE comments ADD COLUMN anchor_cell TEXT;
ALTER TABLE comments ADD COLUMN anchor_end_cell TEXT;
CREATE TABLE IF NOT EXISTS sheet_versions (
  id TEXT PRIMARY KEY,
  file_id TEXT NOT NULL REFERENCES files(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  summary TEXT NOT NULL DEFAULT '',
  content TEXT NOT NULL,
  cells INTEGER NOT NULL DEFAULT 0,
  kind TEXT NOT NULL DEFAULT 'manual',
  label TEXT,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS sheet_versions_file_idx ON sheet_versions(file_id, created_at);
