ALTER TABLE sheets ADD COLUMN rev INTEGER NOT NULL DEFAULT 0;
ALTER TABLE sheet_cells ADD COLUMN rev INTEGER NOT NULL DEFAULT 0;
CREATE TABLE IF NOT EXISTS sheet_presence (
  file_id TEXT NOT NULL REFERENCES files(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  client_id TEXT NOT NULL,
  last_seen TEXT NOT NULL,
  page_id TEXT NOT NULL,
  cell TEXT NOT NULL,
  end_cell TEXT,
  PRIMARY KEY (file_id, user_id, client_id)
);
CREATE INDEX IF NOT EXISTS sheet_presence_seen_idx ON sheet_presence(file_id, last_seen);
