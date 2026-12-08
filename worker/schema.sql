-- Tappy Bird infinite-mode leaderboard (Cloudflare D1 / SQLite)

-- One row per infinite run. Issued by the server when a run starts, so the server
-- knows (by its own clock) how long the run could have lasted.
CREATE TABLE IF NOT EXISTS sessions (
  id         TEXT PRIMARY KEY,
  started_at INTEGER NOT NULL,          -- ms since epoch (server clock)
  ip_hash    TEXT    NOT NULL,          -- salted, daily-rotated hash; never the raw IP
  used       INTEGER NOT NULL DEFAULT 0,
  level      TEXT    NOT NULL DEFAULT 'infinite'   -- which board the run counts for
);
CREATE INDEX IF NOT EXISTS idx_sessions_ip ON sessions (ip_hash, started_at);
CREATE INDEX IF NOT EXISTS idx_sessions_started ON sessions (started_at);

-- One row per accepted run; a player may hold several spots.
CREATE TABLE IF NOT EXISTS scores (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  name        TEXT    NOT NULL,
  name_key    TEXT    NOT NULL,
  score       INTEGER NOT NULL,
  duration_ms INTEGER NOT NULL,
  created_at  INTEGER NOT NULL,
  ip_hash     TEXT    NOT NULL,
  level       TEXT    NOT NULL DEFAULT 'infinite'
);
CREATE INDEX IF NOT EXISTS idx_scores_level_rank ON scores (level, score DESC, created_at ASC, id ASC);

-- Submission log for rate limiting.
CREATE TABLE IF NOT EXISTS submits (
  ip_hash TEXT    NOT NULL,
  at      INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_submits_ip ON submits (ip_hash, at);

-- Permanent count of infinite runs started, per day (US Central) and level.
CREATE TABLE IF NOT EXISTS plays (
  day   TEXT    NOT NULL,               -- YYYY-MM-DD, America/Chicago
  level TEXT    NOT NULL,
  n     INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, level)
) WITHOUT ROWID;
