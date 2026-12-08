-- Permanent count of Infinite runs started, per day (US Central) and level.
-- Run BEFORE deploying the matching worker; the previous worker ignores this table.
CREATE TABLE IF NOT EXISTS plays (
  day   TEXT    NOT NULL,               -- YYYY-MM-DD, America/Chicago
  level TEXT    NOT NULL,
  n     INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, level)
) WITHOUT ROWID;
