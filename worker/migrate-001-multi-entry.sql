-- Remove the one-entry-per-name rule (UNIQUE name_key) while keeping existing rows.
CREATE TABLE scores_new (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  name        TEXT    NOT NULL,
  name_key    TEXT    NOT NULL,
  score       INTEGER NOT NULL,
  duration_ms INTEGER NOT NULL,
  created_at  INTEGER NOT NULL,
  ip_hash     TEXT    NOT NULL
);
INSERT INTO scores_new SELECT id, name, name_key, score, duration_ms, created_at, ip_hash FROM scores;
DROP TABLE scores;
ALTER TABLE scores_new RENAME TO scores;
CREATE INDEX IF NOT EXISTS idx_scores_rank ON scores (score DESC, created_at ASC, id ASC);
