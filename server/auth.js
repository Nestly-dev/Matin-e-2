// Accounts: sign up, sign in, sign out, and each person's saved data.
//
// Passwords are never stored, only a one-way hash (scrypt with a random salt).
// Signing in sets a cookie holding a signed "you are user 3" token; nobody can forge it
// without SESSION_SECRET.
//
// Settings (Render → Environment):
//   SESSION_SECRET = any long random text. Keeps people signed in across restarts.
//   SIGNUP_CODE    = optional. If set, creating an account needs this code, so strangers who
//                    find your link can't sign up. Share it with your partner and friend.

const crypto = require("crypto");
const express = require("express");
const { store } = require("./store");

const COOKIE = "matinee_session";
const MAX_AGE_S = 180 * 24 * 60 * 60; // stay signed in for ~6 months
const SIGNUP_CODE = process.env.SIGNUP_CODE || "";

// A stable secret even if SESSION_SECRET isn't set: derived from the database address (which
// is itself secret), or, with no database, made once and kept next to the saved data.
function fileSecret() {
  const fs = require("fs");
  const path = require("path");
  const file = path.join(path.dirname(process.env.DATA_FILE || path.join(__dirname, "..", "data", "matinee.json")), ".session-secret");
  try { return fs.readFileSync(file, "utf8").trim(); } catch { /* first run */ }
  const made = crypto.randomBytes(32).toString("hex");
  try { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, made, { mode: 0o600 }); } catch { /* read-only disk: fine */ }
  return made;
}
const SECRET = process.env.SESSION_SECRET
  || (process.env.DATABASE_URL ? crypto.createHash("sha256").update(`matinee:${process.env.DATABASE_URL}`).digest("hex") : fileSecret());

// Things each person can save. Anything else is refused.
const DATA_KEYS = ["lolo-taste", "lolo-chat", "my-list", "recent-rooms", "chat-sound"];
const MAX_VALUE_BYTES = 200 * 1024;

// ---------- Passwords ----------
function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(password, salt, 64);
  return `scrypt$${salt.toString("base64")}$${hash.toString("base64")}`;
}
function checkPassword(password, stored) {
  const [, salt, hash] = String(stored).split("$");
  if (!salt || !hash) return false;
  const expected = Buffer.from(hash, "base64");
  const actual = crypto.scryptSync(password, Buffer.from(salt, "base64"), expected.length);
  return crypto.timingSafeEqual(actual, expected);
}

// ---------- Session cookie ----------
const sign = (data) => crypto.createHmac("sha256", SECRET).update(data).digest("base64url");
function makeToken(userId) {
  const body = Buffer.from(JSON.stringify({ uid: userId, exp: Date.now() + MAX_AGE_S * 1000 })).toString("base64url");
  return `${body}.${sign(body)}`;
}
function readToken(token) {
  const [body, sig] = String(token || "").split(".");
  if (!body || !sig) return null;
  const good = sign(body);
  if (sig.length !== good.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(good))) return null;
  try {
    const { uid, exp } = JSON.parse(Buffer.from(body, "base64url").toString());
    return exp > Date.now() ? uid : null;
  } catch { return null; }
}
const cookieValue = (req, name) => {
  const m = String(req.headers.cookie || "").match(new RegExp(`(?:^|;\\s*)${name}=([^;]+)`));
  return m ? decodeURIComponent(m[1]) : null;
};
function setSession(req, res, userId) {
  const secure = req.secure || req.headers["x-forwarded-proto"] === "https";
  res.setHeader("Set-Cookie", `${COOKIE}=${makeToken(userId)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${MAX_AGE_S}${secure ? "; Secure" : ""}`);
}
const clearSession = (res) => res.setHeader("Set-Cookie", `${COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`);

// Who is making this request? (null if not signed in)
async function currentUser(req) {
  const uid = readToken(cookieValue(req, COOKIE));
  return uid ? store.userById(uid) : null;
}

// ---------- A light brake on password guessing ----------
const attempts = new Map(); // ip -> timestamps
function tooManyAttempts(req) {
  const ip = String(req.headers["x-forwarded-for"] || req.ip || "").split(",")[0].trim();
  const now = Date.now();
  const recent = (attempts.get(ip) || []).filter((t) => now - t < 10 * 60 * 1000);
  recent.push(now);
  attempts.set(ip, recent);
  return recent.length > 15;
}

// ---------- Routes ----------
const router = express.Router();
router.use(express.json({ limit: "256kb" }));

// Express 4 doesn't catch errors in async handlers; this does, so a database hiccup
// gives a clear message instead of crashing the server.
const safe = (fn) => (req, res) => fn(req, res).catch((e) => {
  console.warn("auth:", e.message);
  res.status(503).json({ error: "Saving is unavailable right now. Try again in a minute." });
});

const cleanUsername = (u) => String(u || "").trim().toLowerCase();

router.get("/config", (req, res) => res.json({ needsCode: !!SIGNUP_CODE, storage: store.kind }));

router.post("/signup", safe(async (req, res) => {
  if (tooManyAttempts(req)) return res.status(429).json({ error: "Too many tries. Wait a few minutes and try again." });
  const username = cleanUsername(req.body?.username);
  const displayName = String(req.body?.displayName || "").trim().slice(0, 24);
  const password = String(req.body?.password || "");
  if (!/^[a-z0-9._-]{3,24}$/.test(username)) return res.status(400).json({ error: "Pick a username of 3–24 letters or numbers (no spaces)." });
  if (!displayName) return res.status(400).json({ error: "Add the name people will see." });
  if (password.length < 6) return res.status(400).json({ error: "Use a password of at least 6 characters." });
  if (SIGNUP_CODE && String(req.body?.code || "").trim() !== SIGNUP_CODE) {
    return res.status(403).json({ error: "That invite code isn't right. Ask whoever set up Matinée for it." });
  }
  const user = await store.createUser({ username, displayName, passHash: hashPassword(password) });
  if (!user) return res.status(409).json({ error: "That username is taken. Try another." });
  setSession(req, res, user.id);
  res.json({ user });
}));

router.post("/login", safe(async (req, res) => {
  if (tooManyAttempts(req)) return res.status(429).json({ error: "Too many tries. Wait a few minutes and try again." });
  const found = await store.userByName(cleanUsername(req.body?.username));
  if (!found || !checkPassword(String(req.body?.password || ""), found.passHash)) {
    return res.status(401).json({ error: "That username and password don't match." });
  }
  setSession(req, res, found.id);
  res.json({ user: { id: found.id, username: found.username, displayName: found.displayName } });
}));

router.post("/logout", (req, res) => {
  clearSession(res);
  res.json({ ok: true });
});

router.get("/me", safe(async (req, res) => {
  const user = await currentUser(req);
  res.json({ user });
}));

// Everything this person has saved, in one go (used right after signing in).
router.get("/me/data", safe(async (req, res) => {
  const user = await currentUser(req);
  if (!user) return res.status(401).json({ error: "Not signed in." });
  res.json({ data: await store.getData(user.id) });
}));

router.put("/me/data/:key", safe(async (req, res) => {
  const user = await currentUser(req);
  if (!user) return res.status(401).json({ error: "Not signed in." });
  if (!DATA_KEYS.includes(req.params.key)) return res.status(400).json({ error: "Unknown item." });
  const value = req.body?.value;
  if (value === undefined || Buffer.byteLength(JSON.stringify(value)) > MAX_VALUE_BYTES) {
    return res.status(400).json({ error: "Too big to save." });
  }
  await store.setData(user.id, req.params.key, value);
  res.json({ ok: true });
}));

module.exports = { authRouter: router, currentUser };
