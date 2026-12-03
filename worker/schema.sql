-- Tappy Bird infinite-mode leaderboard (Cloudflare D1 / SQLite)

-- One row per infinite run. Issued by the server when a run starts, so the server
-- knows (by its own clock) how long the run could have lasted.
CREATE TABLE IF NOT EXISTS sessions (
  id         TEXT PRIMARY KEY,
  started_at INTEGER NOT NULL,          -- ms since epoch (server clock)
  ip_hash    TEXT    NOT NULL,          -- salted, daily-rotated hash; never the raw IP
  used       INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_sessions_ip ON sessions (ip_hash, started_at);

-- Best score per name (name_key = lower-cased name), so one player can't fill the board.
CREATE TABLE IF NOT EXISTS scores (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  name        TEXT    NOT NULL,
  name_key    TEXT    NOT NULL UNIQUE,
  score       INTEGER NOT NULL,
  duration_ms INTEGER NOT NULL,
  created_at  INTEGER NOT NULL,
  ip_hash     TEXT    NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_scores_rank ON scores (score DESC, created_at ASC);

-- Submission log for rate limiting.
CREATE TABLE IF NOT EXISTS submits (
  ip_hash TEXT    NOT NULL,
  at      INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_submits_ip ON submits (ip_hash, at);
