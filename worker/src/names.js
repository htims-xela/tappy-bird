// Name rules for the leaderboard.
//  - 1–40 characters, letters and digits only, with single spaces allowed between words.
//  - Basic profanity / slur filter that sees through common tricks (leetspeak, spacing, letter repeats).
//  - Reserved names that could impersonate staff or the brand.
// Word lists are stored ROT13-encoded so the repo doesn't read as a list of slurs.

const rot13 = s => s.replace(/[a-z]/g, c => String.fromCharCode((c.charCodeAt(0) - 97 + 13) % 26 + 97));
const dec = a => a.map(rot13);

// Blocked anywhere inside the name, even when hidden among other letters.
const STRONG = dec(["shpx","fuvg","phag","ovgpu","avtt","avte","snttbg","ergneq","juber","fyhg","xvxr","jnax","gjng","chffl","qvyqb","wvmm","cbea","cravf","intvan","uvgyre","onfgneq","zbgures","nffubyr","genaal","encvfg","zbyrfg","pbpxfhpx","oybjwbo","unaqwbo","obyybpx","fpuybat","xxx"]);
// Blocked as whole words only (they appear innocently inside other words, e.g. "class", "peacock").
const WORDS = new Set(dec(["nff","nefr","qvpx","pbpx","phz","frk","nany","encr","gvg","gvgf","cvff","snt","sntf","fcvp","puvax","anmv","anmvf","pbba","ubr","ubrf","snc","wnc","tbbx","jbc","qlxr","arteb","obbo","obbof","cbeab","kkk","zvys","gubg","vapry","crqb"]));
// Exact reserved names, and fragments that suggest impersonation or links.
const RESERVED = new Set(dec(["nqzva","nqzvavfgengbe","zbqrengbe","zbq","fgnss","bssvpvny","flfgrz","ebbg","ahyy","haqrsvarq","nabalzbhf"]));
const RESERVED_PARTS = dec(["greenxraqnzn","gnccloveq","naguebcvp","pynhqr","uggc","jjj"]);

const LEET = { "0": "o", "1": "i", "3": "e", "4": "a", "5": "s", "6": "g", "7": "t", "8": "b", "9": "g" };
const deLeet = s => s.replace(/[0-9]/g, d => LEET[d] || d);
const squeeze = s => s.replace(/(.)\1+/g, "$1");          // "fuuuck" -> "fuck"
const trimRuns = s => s.replace(/(.)\1{2,}/g, "$1$1");     // "asssss" -> "ass"

/** Returns { ok:true, name, key } or { ok:false, error }. */
export function checkName(raw) {
  if (typeof raw !== "string") return { ok: false, error: "Name is required." };
  const name = raw.normalize("NFKC").trim().replace(/\s+/g, " ");
  if (name.length < 1 || name.length > 40) return { ok: false, error: "Names are 1 to 40 characters." };
  if (!/^[A-Za-z0-9]+( [A-Za-z0-9]+)*$/.test(name)) return { ok: false, error: "Letters and numbers only (single spaces are OK)." };
  if (!/[A-Za-z]/.test(name)) return { ok: false, error: "Names need at least one letter." };

  const lower = name.toLowerCase();
  const joined = deLeet(lower.replace(/ /g, ""));
  const squeezed = squeeze(joined);
  if (STRONG.some(w => joined.includes(w) || (squeeze(w).length >= 4 && squeezed.includes(squeeze(w))))) return { ok: false, error: "Please choose a different name." };
  const tokens = lower.split(" ").map(t => trimRuns(deLeet(t)));
  if (tokens.some(t => WORDS.has(t) || WORDS.has(squeeze(t)))) return { ok: false, error: "Please choose a different name." };
  if (RESERVED.has(joined) || RESERVED_PARTS.some(w => joined.includes(w))) return { ok: false, error: "That name is reserved." };

  return { ok: true, name, key: lower };
}
