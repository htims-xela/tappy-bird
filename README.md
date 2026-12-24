# Tappy Bird

A kendama flapper. Tap to bump the ken with the tama — every tap flips its spin. Dodge the string tangles.

**Play:** https://tappybird.terrakendama.com/

- **Classic** — 10 levels of 30 seconds. After each finish line, a slow‑mo first‑person skill shot: tap as each ring meets its circle, then land the bird. One slip and it's back to Level 1.
- **Infinite Tap** — scroll forever; it keeps getting faster. Every tap scores. Four levels (the original, String Tunnel, Midnight Storm and Winter Wonderland), each with its own online top 20.

Controls: tap / click / Space to tap · P or Esc to pause · M to mute.

## Layout

- `index.html` — the whole game (single file, no build step), served by GitHub Pages.
- `worker/` — Cloudflare Worker + D1 database for the Infinite Tap leaderboard.

## Leaderboard backend

Deployed to `https://tappy-bird-scores.terra-kendama.workers.dev`.

- `POST /api/session` starts a run on a `{level}` (server records the start time and level).
- `POST /api/score` submits `{session, name, score, taps, duration}`; the server replays the tap timings and rejects runs no human could make (taps too close together, too many per second, longer than the server-timed session, reused sessions). Rate-limited per (salted, daily-rotated) IP hash.
- `GET /api/scores?level=infinite|tunnel|storm|winter` returns that level's top 20.
- `/admin` is a private page for deleting entries; it needs the `ADMIN_KEY` secret.

Names: 1–40 letters/numbers (single spaces allowed), checked against a profanity filter and reserved names. A player can hold several spots on the board.

### Deploying the worker

An existing database needs `migrate-002-levels.sql` once, **before** deploying the per-level worker, and the worker must be deployed before the page is pushed:
`npx wrangler d1 execute tappy-bird-scores --remote --file=migrate-002-levels.sql`

```bash
cd worker
npm install
npx wrangler d1 execute tappy-bird-scores --remote --file=schema.sql
npx wrangler secret put ADMIN_KEY   # long random string
npx wrangler secret put IP_SALT     # long random string
npx wrangler deploy
```

Local dev: put `ADMIN_KEY`, `IP_SALT` and `ALLOWED_ORIGINS` in `worker/.dev.vars`, run `npx wrangler dev --local --port 8787`; the game talks to `localhost:8787` automatically when opened from a file or localhost.
