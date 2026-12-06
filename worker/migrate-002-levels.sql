-- One board per Infinite Tap level. Every existing score stays on the original board ('infinite').
-- Run BEFORE deploying the matching worker; the previous worker keeps working with these columns.
ALTER TABLE scores   ADD COLUMN level TEXT NOT NULL DEFAULT 'infinite';
ALTER TABLE sessions ADD COLUMN level TEXT NOT NULL DEFAULT 'infinite';
DROP INDEX IF EXISTS idx_scores_rank;
CREATE INDEX IF NOT EXISTS idx_scores_level_rank ON scores (level, score DESC, created_at ASC, id ASC);
