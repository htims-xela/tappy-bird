// Tappy Bird score service — Cloudflare Worker + D1.
//
//  POST /api/session            start an infinite run: {level} (server records the start time and level)
//  POST /api/score              submit {session, name, score, taps[], duration}
//  GET  /api/scores?level=ID    top 20 for one level (default: infinite)
//  GET  /admin                  private admin page (key goes in the link's #fragment, never the query)
//  GET  /api/admin/scores       admin list        (Authorization: Bearer <ADMIN_KEY>)
//  DELETE /api/admin/scores/:id admin delete
//  GET  /api/admin/plays        runs started, per day and level
//
// Secrets: ADMIN_KEY, IP_SALT.  Vars: ALLOWED_ORIGINS (comma separated).
import { checkName } from "./names.js";

// Each Infinite Tap level has its own board. "infinite" is the original, and the default for older clients.
const DEFAULT_LEVEL = "infinite";
const LEVELS = [DEFAULT_LEVEL, "tunnel", "storm", "winter"];
const TOP_N = 20;
const KEEP_ROWS = 500;                    // prune each level's scores beyond this many rows
const SESSION_MAX_AGE = 3 * 3600e3;       // a run must be submitted within 3 h of starting
const SESSIONS_PER_HOUR = 120;            // per hashed IP
const SUBMITS_PER_HOUR = 30;              // per hashed IP
const MAX_BODY = 64 * 1024;

// Runtime checks: what a human can physically do in this game.
const CHEAT = {
  maxScore: 100000,
  minTapGapMs: 45,        // no two taps closer than this (≈22 taps/s)
  windowMs: 2000,         // ...and no more than windowMax taps in any 2-second window
  windowMax: 12,
  maxAvgRate: 6,          // taps per second over the whole run
  clockSlackMs: 5000,     // client run can't be longer than the server saw (plus slack)
};

export default {
  async fetch(req, env, ctx) {
    const url = new URL(req.url);
    const origin = req.headers.get("Origin");
    const cors = corsHeaders(origin, env);
    try {
      if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
      if (url.pathname === "/admin" && req.method === "GET") return adminPage();
      if (url.pathname.startsWith("/api/admin/")) return await admin(req, env, url);

      if (url.pathname === "/api/scores" && req.method === "GET") {
        const level = url.searchParams.get("level") ?? DEFAULT_LEVEL;
        if (!LEVELS.includes(level)) return json({ error: "Unknown level." }, 400, cors);
        return json({ level, top: await topScores(env, level) }, 200, { ...cors, "Cache-Control": "public, max-age=10" });
      }
      if (url.pathname === "/api/session" && req.method === "POST") {
        if (!originAllowed(origin, env)) return json({ error: "Origin not allowed." }, 403, cors);
        return await startSession(req, env, cors, ctx);
      }
      if (url.pathname === "/api/score" && req.method === "POST") {
        if (!originAllowed(origin, env)) return json({ error: "Origin not allowed." }, 403, cors);
        return await submitScore(req, env, cors);
      }
      return json({ error: "Not found." }, 404, cors);
    } catch (err) {
      console.error(err);
      return json({ error: "Server error." }, 500, cors);
    }
  },
};

// ------------------------------------------------------------------ helpers
function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "X-Content-Type-Options": "nosniff", ...headers },
  });
}
function allowedOrigins(env) { return (env.ALLOWED_ORIGINS || "").split(",").map(s => s.trim()).filter(Boolean); }
function originAllowed(origin, env) { return !!origin && allowedOrigins(env).includes(origin); }
function corsHeaders(origin, env) {
  const h = { "Vary": "Origin" };
  if (originAllowed(origin, env)) {
    h["Access-Control-Allow-Origin"] = origin;
    h["Access-Control-Allow-Methods"] = "GET, POST, OPTIONS";
    h["Access-Control-Allow-Headers"] = "Content-Type";
    h["Access-Control-Max-Age"] = "86400";
  }
  return h;
}
async function sha256Hex(s) {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return [...new Uint8Array(d)].map(b => b.toString(16).padStart(2, "0")).join("");
}
// Salted hash that rotates daily: enough to rate-limit, useless for identifying anyone.
async function ipHash(req, env) {
  const ip = req.headers.get("CF-Connecting-IP") || "unknown";
  const day = new Date().toISOString().slice(0, 10);
  return (await sha256Hex(`${env.IP_SALT || "dev-salt"}|${day}|${ip}`)).slice(0, 32);
}
async function readJson(req) {
  const len = Number(req.headers.get("Content-Length") || 0);
  if (len > MAX_BODY) throw new HttpError(413, "Request too large.");
  const text = await req.text();
  if (text.length > MAX_BODY) throw new HttpError(413, "Request too large.");
  try { return JSON.parse(text); } catch { throw new HttpError(400, "Bad JSON."); }
}
class HttpError extends Error { constructor(status, msg) { super(msg); this.status = status; } }

async function topScores(env, level, n = TOP_N) {
  const { results } = await env.DB.prepare(
    "SELECT name, score, created_at FROM scores WHERE level = ? ORDER BY score DESC, created_at ASC, id ASC LIMIT ?"
  ).bind(level, n).all();
  return results.map((r, i) => ({ rank: i + 1, name: r.name, score: r.score, at: r.created_at }));
}

// ------------------------------------------------------------------ sessions
// Calendar day in US Central, as YYYY-MM-DD.
function playDay(ms) { return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Chicago", year: "numeric", month: "2-digit", day: "2-digit" }).format(ms); }

async function startSession(req, env, cors, ctx) {
  let body;
  try { body = await readJson(req); } catch (e) { return json({ error: e.message }, e.status || 400, cors); }
  const level = body?.level ?? DEFAULT_LEVEL;
  if (!LEVELS.includes(level)) return json({ error: "Unknown level." }, 400, cors);
  const now = Date.now(), ih = await ipHash(req, env);
  const { n } = await env.DB.prepare("SELECT COUNT(*) AS n FROM sessions WHERE ip_hash = ? AND started_at > ?")
    .bind(ih, now - 3600e3).first();
  if (n >= SESSIONS_PER_HOUR) return json({ error: "Too many runs, try again later." }, 429, cors);
  const id = crypto.randomUUID();
  await env.DB.batch([
    env.DB.prepare("INSERT INTO sessions (id, started_at, ip_hash, level) VALUES (?, ?, ?, ?)").bind(id, now, ih, level),
    // sessions are deleted after a day, so keep a permanent count too
    env.DB.prepare("INSERT INTO plays (day, level, n) VALUES (?, ?, 1) ON CONFLICT (day, level) DO UPDATE SET n = n + 1").bind(playDay(now), level),
  ]);
  // housekeeping, off the response path
  ctx.waitUntil(env.DB.batch([
    env.DB.prepare("DELETE FROM sessions WHERE started_at < ?").bind(now - 24 * 3600e3),
    env.DB.prepare("DELETE FROM submits WHERE at < ?").bind(now - 3600e3),
  ]));
  return json({ session: id, level }, 200, cors);
}

// ------------------------------------------------------------------ score submission
function validateRun(body, serverElapsed) {
  const score = body.score, duration = body.duration, taps = body.taps;
  if (!Number.isInteger(score) || score < 1 || score > CHEAT.maxScore) return "Invalid score.";
  if (!Number.isFinite(duration) || duration < 1000) return "Invalid run.";
  if (!Array.isArray(taps) || taps.length !== score) return "Run doesn't match score.";
  if (duration > serverElapsed + CHEAT.clockSlackMs) return "Run is longer than the session.";
  if (score > (duration / 1000) * CHEAT.maxAvgRate + 6) return "Tapping faster than humanly possible.";
  // taps are delta-encoded: each entry is ms since the previous tap (first is since run start)
  let t = 0;
  const abs = new Array(taps.length);
  for (let i = 0; i < taps.length; i++) {
    const d = taps[i];
    if (!Number.isInteger(d) || d < 0) return "Invalid tap data.";
    if (i > 0 && d < CHEAT.minTapGapMs) return "Taps too close together.";
    t += d; abs[i] = t;
  }
  if (t > duration + 50) return "Taps after the run ended.";
  for (let i = 0, j = 0; i < abs.length; i++) {          // sliding 2-second window
    while (abs[i] - abs[j] > CHEAT.windowMs) j++;
    if (i - j + 1 > CHEAT.windowMax) return "Tapping faster than humanly possible.";
  }
  return null;
}

async function submitScore(req, env, cors) {
  let body;
  try { body = await readJson(req); } catch (e) { return json({ error: e.message }, e.status || 400, cors); }
  const now = Date.now(), ih = await ipHash(req, env);

  const { n } = await env.DB.prepare("SELECT COUNT(*) AS n FROM submits WHERE ip_hash = ? AND at > ?")
    .bind(ih, now - 3600e3).first();
  if (n >= SUBMITS_PER_HOUR) return json({ error: "Too many submissions, try again later." }, 429, cors);
  await env.DB.prepare("INSERT INTO submits (ip_hash, at) VALUES (?, ?)").bind(ih, now).run();

  const nm = checkName(body.name);
  if (!nm.ok) return json({ error: nm.error, field: "name" }, 400, cors);

  if (typeof body.session !== "string" || body.session.length > 64) return json({ error: "Invalid session." }, 400, cors);
  // claim the session atomically: it can only ever be used once
  const sess = await env.DB.prepare(
    "UPDATE sessions SET used = 1 WHERE id = ? AND used = 0 AND started_at > ? RETURNING started_at, level"
  ).bind(body.session, now - SESSION_MAX_AGE).first();
  if (!sess) return json({ error: "This run can't be submitted (expired or already used)." }, 400, cors);

  const level = sess.level;               // fixed when the run started, so a run can't be moved to another board
  const problem = validateRun(body, now - sess.started_at);
  if (problem) return json({ error: problem }, 400, cors);

  // every accepted run is its own entry, so one player can hold several spots
  const ins = await env.DB.prepare(
    "INSERT INTO scores (name, name_key, score, duration_ms, created_at, ip_hash, level) VALUES (?, ?, ?, ?, ?, ?, ?) RETURNING id"
  ).bind(nm.name, nm.key, body.score, Math.round(body.duration), now, ih, level).first();

  await env.DB.prepare(
    "DELETE FROM scores WHERE level = ? AND id NOT IN (SELECT id FROM scores WHERE level = ? ORDER BY score DESC, created_at ASC, id ASC LIMIT ?)"
  ).bind(level, level, KEEP_ROWS).run();

  const r = await env.DB.prepare(
    "SELECT COUNT(*) + 1 AS r FROM scores WHERE level = ? AND (score > ? OR (score = ? AND (created_at < ? OR (created_at = ? AND id < ?))))"
  ).bind(level, body.score, body.score, now, now, ins.id).first();
  const rank = r.r, kept = false;
  return json({ ok: true, rank, keptPrevious: kept, level, top: await topScores(env, level) }, 200, cors);
}

// ------------------------------------------------------------------ admin
async function adminAuthorized(req, env) {
  const h = req.headers.get("Authorization") || "";
  const given = h.startsWith("Bearer ") ? h.slice(7) : "";
  if (!env.ADMIN_KEY || !given) return false;
  // compare digests in constant time so the key can't be guessed by timing
  const [a, b] = await Promise.all([given, env.ADMIN_KEY].map(s => crypto.subtle.digest("SHA-256", new TextEncoder().encode(s))));
  return crypto.subtle.timingSafeEqual(a, b);
}
async function admin(req, env, url) {
  const noStore = { "Cache-Control": "no-store" };
  if (!(await adminAuthorized(req, env))) return json({ error: "Unauthorized." }, 401, noStore);
  if (url.pathname === "/api/admin/scores" && req.method === "GET") {
    const { results } = await env.DB.prepare(
      "SELECT id, level, name, score, duration_ms, created_at FROM scores ORDER BY level ASC, score DESC, created_at ASC, id ASC LIMIT ?"
    ).bind(KEEP_ROWS * LEVELS.length).all();
    return json({ scores: results }, 200, noStore);
  }
  if (url.pathname === "/api/admin/plays" && req.method === "GET") {
    const { results } = await env.DB.prepare("SELECT day, level, n FROM plays ORDER BY day DESC, level ASC").all();
    return json({ levels: LEVELS, plays: results }, 200, noStore);
  }
  const m = url.pathname.match(/^\/api\/admin\/scores\/(\d+)$/);
  if (m && req.method === "DELETE") {
    const r = await env.DB.prepare("DELETE FROM scores WHERE id = ?").bind(Number(m[1])).run();
    return json({ ok: true, deleted: r.meta.changes }, 200, noStore);
  }
  return json({ error: "Not found." }, 404, noStore);
}

function adminPage() {
  const html = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex, nofollow">
<title>Tappy Bird admin</title>
<style>
:root{--cream:#F0EAD2;--pale:#DDE5B6;--sage:#ADC178;--tan:#A98467;--brown:#6C584C}
body{margin:0;background:var(--cream);color:var(--brown);font:16px/1.5 ui-rounded,system-ui,-apple-system,sans-serif;padding:24px 16px}
main{max-width:720px;margin:0 auto}h1{margin:0 0 4px;font-size:30px}p{margin:4px 0 16px}
table{width:100%;border-collapse:collapse;background:#fff8;border:2px solid var(--brown);border-radius:12px;overflow:hidden}
th,td{padding:8px 10px;text-align:left;border-bottom:1px solid #6C584C33}th{background:var(--pale)}
td.n{text-align:right;font-variant-numeric:tabular-nums}
button{font:inherit;font-weight:800;border:2px solid var(--brown);border-radius:10px;background:var(--cream);color:var(--brown);padding:6px 12px;cursor:pointer;min-height:40px}
.scroll{max-height:420px;overflow:auto;margin-bottom:32px}th.n{text-align:right}#playmsg:empty{display:none}tr.total td{font-weight:800}tr.est td{font-style:italic}
button.del{background:#e9c4b8}#msg{min-height:1.5em;font-weight:700}
@media(max-width:560px){.d{display:none}}
</style></head><body><main>
<h1>Games played</h1><p>Infinite Tap games started, by day (US Central), counted exactly since December 7, 2026. Classic games aren't counted.
Games from launch (December 3) through December 6 are a midrange estimate from Cloudflare's sampled database stats: likely 5,200 to 5,700, with no split by level.</p>
<p id="playmsg"></p><div class="scroll"><table><thead id="playhead"></thead><tbody id="plays"></tbody></table></div>
<h1>Tappy Bird scores</h1><p>Delete names or scores that shouldn't be on the board. Keep this link private.</p>
<p id="msg"></p><table><thead><tr><th>#</th><th>Level</th><th>Name</th><th class="n">Taps</th><th class="d">Run</th><th class="d">When</th><th></th></tr></thead><tbody id="rows"></tbody></table>
<script>
{
  if (location.hash.length > 1) {   // move the key out of the address bar into this tab's session
    const k = new URLSearchParams(location.hash.slice(1)).get("key");
    if (k) sessionStorage.setItem("tb_admin", k);
    history.replaceState(null, "", location.pathname);
  }
  const key = sessionStorage.getItem("tb_admin") || "";
  const msg = document.getElementById("msg"), rows = document.getElementById("rows");
  const api = (p, o = {}) => fetch(p, { ...o, headers: { Authorization: "Bearer " + key } }).then(r => r.json().then(j => ({ ok: r.ok, j })));
  const esc = s => String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  async function load() {
    const { ok, j } = await api("/api/admin/scores");
    if (!ok) { msg.textContent = j.error || "Not authorised."; rows.innerHTML = ""; return; }
    msg.textContent = j.scores.length ? "" : "No scores yet.";
    const seen = {};   // rank within each level
    rows.innerHTML = j.scores.map(s => "<tr><td>" + (seen[s.level] = (seen[s.level] || 0) + 1) + "</td><td>" + esc(s.level) + "</td><td>" + esc(s.name) + "</td><td class=n>" + s.score +
      "</td><td class=d>" + Math.round(s.duration_ms / 1000) + "s</td><td class=d>" + new Date(s.created_at).toLocaleString() +
      "</td><td><button class=del data-id=" + s.id + " data-name=\\"" + esc(s.name) + "\\">Delete</button></td></tr>").join("");
  }
  async function loadPlays() {
    const { ok, j } = await api("/api/admin/plays");
    if (!ok) { document.getElementById("playmsg").textContent = j.error || "Couldn't load game counts."; return; }
    const label = { infinite: "Original", tunnel: "String Tunnel", storm: "Storm", winter: "Winter" };
    // Runs before the counter existed. Sampled D1 stats on Dec 8 put all runs so far at 7,000-7,500 (midpoint 7,250);
    // 1,756 of those are in the Dec 7 count, leaving about 5,500.
    const EARLY_ESTIMATE = 5500;
    const days = new Map(), total = {};
    for (const p of j.plays) {
      if (!days.has(p.day)) days.set(p.day, {});
      days.get(p.day)[p.level] = p.n;
      total[p.level] = (total[p.level] || 0) + p.n;
    }
    const row = (name, c, cls) => "<tr class=" + cls + "><td>" + esc(name) + "</td>" +
      [j.levels.reduce((a, l) => a + (c[l] || 0), 0), ...j.levels.map(l => c[l] || 0)].map(n => "<td class=n>" + n.toLocaleString() + "</td>").join("") + "</tr>";
    document.getElementById("playhead").innerHTML = "<tr><th>Day</th><th class=n>All</th>" + j.levels.map(l => "<th class=n>" + esc(label[l] || l) + "</th>").join("") + "</tr>";
    const approx = (name, n, cls) => "<tr class=" + cls + "><td>" + name + "</td><td class=n>~" + n.toLocaleString() + "</td><td colspan=" + j.levels.length + "></td></tr>";
    const counted = Object.values(total).reduce((a, n) => a + n, 0);
    document.getElementById("plays").innerHTML =
      approx("All time (estimate)", Math.round((counted + EARLY_ESTIMATE) / 100) * 100, "total") +
      approx("Before Dec 7 (estimate)", EARLY_ESTIMATE, "est") +
      row("Since Dec 7", total, "total") + [...days].map(([d, c]) => row(d, c, "day")).join("");
  }
  rows.addEventListener("click", async e => {
    const b = e.target.closest("button.del"); if (!b) return;
    if (b.dataset.armed !== "1") { b.dataset.armed = "1"; b.textContent = "Confirm"; return; }
    const { ok, j } = await api("/api/admin/scores/" + b.dataset.id, { method: "DELETE" });
    msg.textContent = ok ? "Deleted " + b.dataset.name + "." : (j.error || "Failed.");
    load();
  });
  load();
  loadPlays();
}
</script></main></body></html>`;
  return new Response(html, {
    headers: {
      "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "X-Robots-Tag": "noindex",
      "Referrer-Policy": "no-referrer", "X-Frame-Options": "DENY",
      "Content-Security-Policy": "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; base-uri 'none'; form-action 'none'",
    },
  });
}
