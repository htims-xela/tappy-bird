-- Lets session cleanup find expired rows without scanning the whole table.
CREATE INDEX IF NOT EXISTS idx_sessions_started ON sessions (started_at);
