// Lolo: Matinée's movie-picking assistant.
//
// Three parts:
//   1. /api/lolo/quiz   – movies to show in the taste quiz (each round builds on what she loved)
//   2. /api/lolo/picks  – quick picks scored against her taste. No AI needed, always works.
//   3. /api/lolo/chat   – talk to Lolo ("what should I watch tonight?"). Claude reads her taste,
//                         looks up real movies from TMDB with tools, and recommends a few.
//
// Her taste profile lives on her own device and is sent with each request; nothing about her
// is stored here.
//
// Setup (Render → Environment):
//   ANTHROPIC_API_KEY = your Claude API key (console.anthropic.com). Without it, the chat is
//                       off but the quiz and quick picks still work.
//   LOLO_MODEL        = optional, defaults to claude-haiku-5-5 (fast and very cheap).

const express = require("express");
const { tmdb, cached, genres, shapeList, catalogConfigured, REGION, MINUTE } = require("./catalog");

const AI_KEY = process.env.ANTHROPIC_API_KEY || "";
const AI_BASE = process.env.ANTHROPIC_BASE_URL || "https://api.anthropic.com";
const MODEL = process.env.LOLO_MODEL || "claude-haiku-5-5";

const router = express.Router();
router.use(express.json({ limit: "64kb" }));

// ---------- Her taste, cleaned up ----------
const str = (v, n) => String(v ?? "").slice(0, n);
const idList = (v, n) => (Array.isArray(v) ? v : []).map(Number).filter(Number.isInteger).slice(0, n);
const genreList = (v) => (Array.isArray(v) ? v : []).slice(0, 20)
  .map((g) => ({ id: Number(g?.id), name: str(g?.name, 40) })).filter((g) => Number.isInteger(g.id) && g.name);
const movieList = (v, n) => (Array.isArray(v) ? v : []).slice(0, n)
  .map((m) => ({ id: Number(m?.id), title: str(m?.title, 120), year: Number(m?.year) || null,
    genres: (Array.isArray(m?.genres) ? m.genres : []).slice(0, 4).map((g) => str(g, 40)) }))
  .filter((m) => Number.isInteger(m.id) && m.title);

function cleanTaste(t = {}) {
  return {
    lovedGenres: genreList(t.lovedGenres),
    avoidGenres: genreList(t.avoidGenres),
    likes: movieList(t.likes, 60),
    dislikes: movieList(t.dislikes, 40),
    notes: (Array.isArray(t.notes) ? t.notes : []).slice(0, 15).map((n) => str(n, 160)).filter(Boolean),
    passed: idList(t.passed, 80),
  };
}

const onlyMovies = (items) => items.filter((i) => i.type === "movie");

async function list(path, params = {}, ttl = 30) {
  await genres(); // genre names for each movie
  const data = await cached(`lolo:${path}:${JSON.stringify(params)}`, ttl * MINUTE, () => tmdb(path, params));
  return onlyMovies(shapeList(data, "movie"));
}

const discover = (params) => list("/discover/movie", { sort_by: "popularity.desc", "vote_count.gte": 300, ...params });
const recommendationsFor = (id) => list(`/movie/${id}/recommendations`, {}, 6 * 60).catch(() => []);

// ---------- 1. Taste quiz ----------
// Round 1: well-known movies from the genres she loves (or all-time favourites).
// Round 2+: "people who loved what you loved also loved…", plus more from her genres.
router.get("/quiz", async (req, res) => {
  if (!catalogConfigured()) return res.status(503).json({ error: "not_configured" });
  const round = Math.min(Math.max(parseInt(req.query.round, 10) || 1, 1), 5);
  const love = idList(String(req.query.love || "").split(","), 6);
  const likes = idList(String(req.query.likes || "").split(","), 30);
  const exclude = new Set([...likes, ...idList(String(req.query.exclude || "").split(","), 200)]);
  try {
    let pools = [];
    if (round === 1) {
      pools = love.length
        ? await Promise.all(love.map((g) => discover({ with_genres: g, "vote_count.gte": 3000 })))
        : [await list("/movie/top_rated"), await list("/movie/popular")];
    } else {
      const recent = likes.slice(-4).reverse();
      pools = await Promise.all(recent.map(recommendationsFor));
      if (love.length) pools.push(...await Promise.all(love.slice(0, 2).map((g) => discover({ with_genres: g, page: round }))));
      if (!pools.some((p) => p.length)) pools.push(await list("/movie/popular", { page: round }));
    }
    // Take turns from each pool so one genre or one movie doesn't fill the whole round.
    const out = [];
    const seen = new Set(exclude);
    for (let i = 0; out.length < 8 && i < 40; i++) {
      for (const pool of pools) {
        const m = pool[i];
        if (m && m.poster && !seen.has(m.id)) { seen.add(m.id); out.push(m); }
        if (out.length >= 8) break;
      }
    }
    res.json({ results: out });
  } catch (e) {
    console.warn("lolo quiz:", e.message);
    res.status(502).json({ error: "upstream", message: "Couldn't load movies for the quiz right now." });
  }
});

// ---------- 2. Quick picks (no AI) ----------
const MOODS = ["tonight", "trending", "laugh", "new", "surprise"];

async function quickPicks(taste, mood, count = 6) {
  const loved = new Set(taste.lovedGenres.map((g) => g.name));
  const avoid = new Set(taste.avoidGenres.map((g) => g.name));
  const skip = new Set([...taste.likes.map((m) => m.id), ...taste.dislikes.map((m) => m.id), ...taste.passed]);
  const candidates = new Map(); // id -> { item, score, why }
  const add = (items, bonus, why) => items.forEach((item) => {
    if (skip.has(item.id) || !item.poster) return;
    const c = candidates.get(item.id) || { item, score: 0, why: [] };
    c.score += bonus;
    if (why && !c.why.includes(why)) c.why.push(why);
    candidates.set(item.id, c);
  });

  const recentLikes = taste.likes.slice(-3).reverse();
  const [trending, nowPlaying, ...recs] = await Promise.all([
    list("/trending/movie/week"),
    mood === "new" ? list("/movie/now_playing", REGION ? { region: REGION } : {}) : Promise.resolve([]),
    ...recentLikes.map((m) => recommendationsFor(m.id)),
  ]);
  const lovedIds = taste.lovedGenres.slice(0, 2).map((g) => g.id);
  const genrePools = await Promise.all([
    ...lovedIds.map((g) => discover({ with_genres: g })),
    mood === "laugh" ? discover({ with_genres: 35 }) : Promise.resolve([]),
  ]);

  add(trending, mood === "trending" ? 3 : 1, "Trending this week");
  add(nowPlaying, 3, "New in cinemas");
  recs.forEach((r, i) => add(r, 3, `Because you loved ${recentLikes[i].title}`));
  genrePools.forEach((p) => add(p, 1));

  const scored = [...candidates.values()].map((c) => {
    const g = c.item.genres || [];
    const love = g.filter((x) => loved.has(x));
    const bad = g.filter((x) => avoid.has(x));
    let score = c.score + (c.item.rating || 6) / 2 + love.length * 2 - bad.length * 4;
    if (mood === "laugh") score += g.includes("Comedy") ? 4 : -2;
    if (mood === "surprise") score += Math.random() * 4;
    const why = [...c.why];
    if (love.length && why.length < 2) why.push(`${love[0]}, which you love`);
    return { ...c.item, why: why.slice(0, 2).join(" · ") || "Highly rated", score };
  });
  return scored.sort((a, b) => b.score - a.score).slice(0, count).map(({ score, ...rest }) => rest);
}

router.post("/picks", async (req, res) => {
  if (!catalogConfigured()) return res.status(503).json({ error: "not_configured" });
  const mood = MOODS.includes(req.body?.mood) ? req.body.mood : "tonight";
  try {
    res.json({ results: await quickPicks(cleanTaste(req.body?.taste), mood) });
  } catch (e) {
    console.warn("lolo picks:", e.message);
    res.status(502).json({ error: "upstream", message: "Couldn't load picks right now." });
  }
});

// ---------- 3. Chat with Lolo (Claude + TMDB tools) ----------
const TOOLS = [
  { name: "trending_movies", description: "Movies trending right now on TMDB.",
    input_schema: { type: "object", properties: { window: { type: "string", enum: ["day", "week"] } } } },
  { name: "now_in_cinemas", description: "Movies currently in cinemas.", input_schema: { type: "object", properties: {} } },
  { name: "upcoming_movies", description: "Movies coming out soon.", input_schema: { type: "object", properties: {} } },
  { name: "search_movies", description: "Find movies by title or keywords.",
    input_schema: { type: "object", properties: { query: { type: "string" } }, required: ["query"] } },
  { name: "discover_movies", description: "Browse well-liked movies by genre and era.",
    input_schema: { type: "object", properties: {
      genres: { type: "array", items: { type: "string" }, description: "Genre names, e.g. Comedy, Romance, Science Fiction" },
      year_from: { type: "integer" }, year_to: { type: "integer" },
      sort: { type: "string", enum: ["popular", "top_rated"] } } } },
  { name: "similar_movies", description: "Movies that people who liked this movie also liked.",
    input_schema: { type: "object", properties: { movie_id: { type: "integer" } }, required: ["movie_id"] } },
  { name: "remember_taste", description: "Save a short, lasting fact about her taste that she just told you (e.g. 'Not into gory horror'). Only things she said, never guesses.",
    input_schema: { type: "object", properties: { note: { type: "string" } }, required: ["note"] } },
  { name: "recommend", description: "Show her your picks as cards she can open, save, or start watching together. Call this once, at the end, with movies you found through the other tools.",
    input_schema: { type: "object", properties: {
      message: { type: "string", description: "What you say to her alongside the cards (1-3 short sentences)." },
      picks: { type: "array", maxItems: 5, items: { type: "object", properties: {
        movie_id: { type: "integer" }, why: { type: "string", description: "One short, personal reason (max ~15 words)." } },
        required: ["movie_id", "why"] } } }, required: ["message", "picks"] } },
];

async function genreIds(names = []) {
  const { movie } = await genres();
  const alias = { "sci-fi": "science fiction", scifi: "science fiction", romcom: "romance", "rom-com": "romance" };
  return names.map((n) => {
    const key = alias[String(n).toLowerCase()] || String(n).toLowerCase();
    return movie.find((g) => g.name.toLowerCase() === key)?.id;
  }).filter(Boolean);
}

async function runTool(name, input = {}) {
  switch (name) {
    case "trending_movies": return list(`/trending/movie/${input.window === "day" ? "day" : "week"}`);
    case "now_in_cinemas": return list("/movie/now_playing", REGION ? { region: REGION } : {});
    case "upcoming_movies": return list("/movie/upcoming", REGION ? { region: REGION } : {});
    case "search_movies": return list("/search/movie", { query: str(input.query, 100), include_adult: "false" }, 10);
    case "similar_movies": return recommendationsFor(Number(input.movie_id));
    case "discover_movies": {
      const ids = await genreIds(input.genres);
      const params = {};
      if (ids.length) params.with_genres = ids.join(",");
      if (input.year_from) params["primary_release_date.gte"] = `${Number(input.year_from)}-01-01`;
      if (input.year_to) params["primary_release_date.lte"] = `${Number(input.year_to)}-12-31`;
      if (input.sort === "top_rated") Object.assign(params, { sort_by: "vote_average.desc", "vote_count.gte": 800 });
      return discover(params);
    }
    default: throw new Error(`Unknown tool ${name}`);
  }
}

// What Claude sees from a tool: short and to the point.
const forModel = (items) => items.slice(0, 15).map((m) => ({
  movie_id: m.id, title: m.title, year: m.year, rating: m.rating, genres: m.genres,
  overview: m.overview?.slice(0, 160),
}));

function systemPrompt(taste) {
  const titles = (ms) => ms.map((m) => `${m.title}${m.year ? ` (${m.year})` : ""}`).join("; ") || "none yet";
  return `You are Lolo, the movie-picking friend inside Matinée, a watch-together app. You help one person decide what movie to watch, usually with their partner or friends.

Today is ${new Date().toISOString().slice(0, 10)}.

How you work:
- Movies only (not TV). If she asks about something unrelated, answer in one friendly line and steer back to movies.
- Always look movies up with your tools before recommending; never rely on memory for what's trending or new.
- Recommend only movies that appeared in your tool results in this conversation, by their movie_id.
- Finish with the recommend tool: usually 3 picks (at most 5), each with a short reason that ties to her taste ("You loved Past Lives, this has the same quiet ache").
- If she tells you something lasting about her taste, save it with remember_taste.
- Skip movies she already loved, disliked or passed on, unless she asks for them.
- Be warm, playful and brief: 1-3 short sentences. No spoilers. If her request is unclear, make a good guess rather than asking lots of questions.

What you know about her taste (from a quiz and her reactions to past picks):
- Genres she loves: ${taste.lovedGenres.map((g) => g.name).join(", ") || "not set"}
- Genres she avoids: ${taste.avoidGenres.map((g) => g.name).join(", ") || "none"}
- Movies she loved: ${titles(taste.likes.slice(-25))}
- Not for her: ${titles(taste.dislikes.slice(-15))}
- Things she told you: ${taste.notes.join(" / ") || "nothing yet"}
- Already passed on (movie_ids): ${taste.passed.slice(-40).join(", ") || "none"}`;
}

async function claude(body) {
  const res = await fetch(`${AI_BASE}/v1/messages`, {
    method: "POST",
    headers: { "x-api-key": AI_KEY, "anthropic-version": "2023-06-01", "content-type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(60000),
  });
  if (!res.ok) {
    const detail = (await res.text()).slice(0, 300);
    throw Object.assign(new Error(`Claude API ${res.status}: ${detail}`), { status: res.status });
  }
  return res.json();
}

// The conversation from the browser: plain text turns, alternating, starting with her.
function cleanHistory(messages) {
  const out = [];
  for (const m of (Array.isArray(messages) ? messages : []).slice(-14)) {
    const role = m?.role === "lolo" ? "assistant" : m?.role === "user" ? "user" : null;
    const text = str(m?.text, 800).trim();
    if (!role || !text) continue;
    if (out.length && out[out.length - 1].role === role) out[out.length - 1].content += `\n${text}`;
    else out.push({ role, content: text });
  }
  while (out.length && out[0].role !== "user") out.shift();
  return out;
}

// A light limit per person, so nobody can run up the AI bill.
const recent = new Map(); // ip -> timestamps
function tooMany(ip) {
  const now = Date.now();
  const hits = (recent.get(ip) || []).filter((t) => now - t < 10 * MINUTE);
  hits.push(now);
  recent.set(ip, hits);
  return hits.length > 30;
}

router.get("/status", (req, res) => res.json({ ai: !!AI_KEY, catalog: catalogConfigured() }));

router.post("/chat", async (req, res) => {
  if (!catalogConfigured()) return res.status(503).json({ error: "not_configured", message: "Lolo needs the TMDB key to look up movies." });
  if (!AI_KEY) return res.status(503).json({ error: "ai_not_configured", message: "Lolo's chat needs an Anthropic API key on the server." });
  const ip = String(req.headers["x-forwarded-for"] || req.ip || "").split(",")[0].trim();
  if (tooMany(ip)) return res.status(429).json({ error: "slow_down", message: "Lolo needs a breather. Try again in a few minutes." });

  const taste = cleanTaste(req.body?.taste);
  const messages = cleanHistory(req.body?.messages);
  if (!messages.length) return res.status(400).json({ error: "empty" });

  const seen = new Map(); // movie_id -> movie, everything the tools returned
  const notes = [];
  let final = null;
  let text = "";
  try {
    for (let turn = 0; turn < 6 && !final; turn++) {
      const reply = await claude({ model: MODEL, max_tokens: 4000, system: systemPrompt(taste), tools: TOOLS, messages });
      const uses = reply.content.filter((b) => b.type === "tool_use");
      text = reply.content.filter((b) => b.type === "text").map((b) => b.text).join("\n").trim();
      if (!uses.length) break; // Lolo answered in words (e.g. a quick question back)
      messages.push({ role: "assistant", content: reply.content });
      const results = [];
      for (const use of uses) {
        let content;
        let isError = false;
        try {
          if (use.name === "recommend") {
            final = use.input;
            content = "Shown to her.";
          } else if (use.name === "remember_taste") {
            const note = str(use.input?.note, 160).trim();
            if (note) notes.push(note);
            content = "Saved.";
          } else {
            const items = await runTool(use.name, use.input);
            items.forEach((m) => seen.set(m.id, m));
            content = JSON.stringify(forModel(items));
          }
        } catch (e) {
          content = `Error: ${e.message}`;
          isError = true;
        }
        results.push({ type: "tool_result", tool_use_id: use.id, content, ...(isError ? { is_error: true } : {}) });
      }
      messages.push({ role: "user", content: results });
    }
  } catch (e) {
    console.warn("lolo chat:", e.message);
    const status = e.status === 401 || e.status === 403 ? 503 : 502;
    return res.status(status).json({ error: "ai_error", message: status === 503 ? "Lolo's AI key isn't working. Check ANTHROPIC_API_KEY on the server." : "Lolo couldn't think of anything just now. Try again?" });
  }

  // Only real movies Lolo actually looked up become cards.
  const picks = (final?.picks || [])
    .map((p) => (seen.has(Number(p.movie_id)) ? { ...seen.get(Number(p.movie_id)), why: str(p.why, 160) } : null))
    .filter(Boolean)
    .slice(0, 5);
  res.json({
    text: str(final?.message, 600) || text || (picks.length ? "" : "Hmm, I couldn't land on anything. Try asking another way?"),
    picks,
    notes,
  });
});

module.exports = { loloRouter: router };
