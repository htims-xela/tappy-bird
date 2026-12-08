-- One-off: run right AFTER deploying the counting worker (within 24 h of the runs it counts).
-- Every counted run is also still in sessions, so taking the larger number never double counts.
-- "-6 hours" is US Central in winter.
INSERT INTO plays (day, level, n)
  SELECT date(started_at / 1000, 'unixepoch', '-6 hours') AS d, level, COUNT(*) FROM sessions WHERE true GROUP BY d, level
  ON CONFLICT (day, level) DO UPDATE SET n = MAX(n, excluded.n);
