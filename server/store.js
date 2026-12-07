// Where Matinée keeps things that must survive restarts: accounts, each person's saved data
// (Lolo's taste, Lolo chats, My list, recent rooms) and room chats.
//
// With DATABASE_URL set (e.g. a free Neon Postgres): everything goes in the database.
// Without it: a JSON file (data/matinee.json). Fine on your laptop, but on Render's free plan
// the disk is wiped on every restart, so set DATABASE_URL there.

const fs = require("fs");
const path = require("path");

const DATABASE_URL = process.env.DATABASE_URL || "";

// ---------------------------------------------------------------- Postgres
function postgresStore() {
  const { Pool } = require("pg");
  const local = /localhost|127\.0\.0\.1/.test(DATABASE_URL);
  const pool = new Pool({
    connectionString: DATABASE_URL,
    ssl: local || /sslmode=disable/.test(DATABASE_URL) ? false : { rejectUnauthorized: false },
    max: 4,
  });
  const q = (text, params) => pool.query(text, params);

  return {
    kind: "postgres",
    async init() {
      await q(`CREATE TABLE IF NOT EXISTS users (
        id SERIAL PRIMARY KEY,
        username TEXT UNIQUE NOT NULL,
        display_name TEXT NOT NULL,
        pass_hash TEXT NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now())`);
      await q(`CREATE TABLE IF NOT EXISTS user_data (
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        key TEXT NOT NULL,
        value JSONB NOT NULL,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        PRIMARY KEY (user_id, key))`);
      await q(`CREATE TABLE IF NOT EXISTS rooms (
        id TEXT PRIMARY KEY,
        data JSONB NOT NULL,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now())`);
    },
    async createUser({ username, displayName, passHash }) {
      const r = await q(
        "INSERT INTO users (username, display_name, pass_hash) VALUES ($1, $2, $3) ON CONFLICT (username) DO NOTHING RETURNING id, username, display_name",
        [username, displayName, passHash]);
      return r.rows[0] ? { id: r.rows[0].id, username: r.rows[0].username, displayName: r.rows[0].display_name } : null;
    },
    async userByName(username) {
      const r = await q("SELECT id, username, display_name, pass_hash FROM users WHERE username = $1", [username]);
      const u = r.rows[0];
      return u ? { id: u.id, username: u.username, displayName: u.display_name, passHash: u.pass_hash } : null;
    },
    async userById(id) {
      const r = await q("SELECT id, username, display_name FROM users WHERE id = $1", [id]);
      const u = r.rows[0];
      return u ? { id: u.id, username: u.username, displayName: u.display_name } : null;
    },
    async countUsers() {
      return Number((await q("SELECT count(*)::int AS n FROM users")).rows[0].n);
    },
    async getData(userId) {
      const r = await q("SELECT key, value FROM user_data WHERE user_id = $1", [userId]);
      return Object.fromEntries(r.rows.map((row) => [row.key, row.value]));
    },
    async setData(userId, key, value) {
      await q(`INSERT INTO user_data (user_id, key, value, updated_at) VALUES ($1, $2, $3, now())
               ON CONFLICT (user_id, key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
      [userId, key, JSON.stringify(value)]);
    },
    async getRoom(id) {
      const r = await q("SELECT data FROM rooms WHERE id = $1", [id]);
      return r.rows[0]?.data || null;
    },
    async saveRoom(id, data) {
      await q(`INSERT INTO rooms (id, data, updated_at) VALUES ($1, $2, now())
               ON CONFLICT (id) DO UPDATE SET data = EXCLUDED.data, updated_at = now()`, [id, JSON.stringify(data)]);
    },
  };
}

// ---------------------------------------------------------------- JSON file (fallback)
function fileStore() {
  const file = process.env.DATA_FILE || path.join(__dirname, "..", "data", "matinee.json");
  let db = { users: [], userData: {}, rooms: {}, nextId: 1 };
  let saveTimer = null;
  const save = () => {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file + ".tmp", JSON.stringify(db));
      fs.renameSync(file + ".tmp", file); // write-then-rename so a crash never leaves half a file
    }, 300);
  };
  const pub = (u) => u && { id: u.id, username: u.username, displayName: u.displayName };
  return {
    kind: "file",
    async init() {
      try { db = { ...db, ...JSON.parse(fs.readFileSync(file, "utf8")) }; } catch { /* first run */ }
    },
    async createUser({ username, displayName, passHash }) {
      if (db.users.some((u) => u.username === username)) return null;
      const u = { id: db.nextId++, username, displayName, passHash };
      db.users.push(u);
      save();
      return pub(u);
    },
    async userByName(username) { return db.users.find((u) => u.username === username) || null; },
    async userById(id) { return pub(db.users.find((u) => u.id === id)); },
    async countUsers() { return db.users.length; },
    async getData(userId) { return { ...(db.userData[userId] || {}) }; },
    async setData(userId, key, value) { db.userData[userId] = { ...(db.userData[userId] || {}), [key]: value }; save(); },
    async getRoom(id) { return db.rooms[id] || null; },
    async saveRoom(id, data) { db.rooms[id] = data; save(); },
  };
}

const store = DATABASE_URL ? postgresStore() : fileStore();
module.exports = { store };
