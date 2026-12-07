// Lolo: Matinée's movie-picking assistant.
//
// Three parts:
//   1. /api/lolo/quiz   – movies to show in the taste quiz (each round builds on what she loved)
//   2. /api/lolo/picks  – quick picks scored against her taste. No AI needed, always works.
//   3. /api/lolo/chat   – talk to Lolo ("what should I watch tonight?"). Claude reads her taste,
//                         looks up real movies from TMDB with tools, and recommends a few.
//
// Her taste profile is sent with each request (it's saved on her account when she's signed in,
// otherwise on her device).
//
// Setup (Render → Environment):
//   ANTHROPIC_API_KEY = your Claude API key (console.anthropic.com). Without it, the chat is
//                       off but the quiz and quick picks still work.
//   LOLO_MODEL        = optional, defaults to claude-haiku-5-5 (fast and very cheap).
//   WATCH_REGION      = optional two-letter country for "where to watch" (Netflix etc.).
//                       Defaults to TMDB_REGION, then US. Streaming data is from JustWatch via TMDB.

const express = require("express");
const { tmdb, cached, genres, shapeList, catalogConfigured, REGION, MINUTE } = require("./catalog");

const AI_KEY = process.env.ANTHROPIC_API_KEY || "";
const AI_BASE = process.env.ANTHROPIC_BASE_URL || "https://api.anthropic.com";
const MODEL = process.env.LOLO_MODEL || "claude-haiku-5-5";
const WATCH_REGION = (process.env.WATCH_REGION || REGION || "US").toUpperCase();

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
    // Movies she watched in Matinée, and how she found them ("loved" | "ok" | "no" | null).
    watched: (Array.isArray(t.watched) ? t.watched : []).slice(-40)
      .map((m) => ({ ...movieList([m], 1)[0], verdict: ["loved", "ok", "no"].includes(m?.verdict) ? m.verdict : null }))
      .filter((m) => m.id),
  };
}

// ---------- What her taste adds up to ----------
// Turns everything she's told us into a short summary: favourite genres by weight, favourite
// decades, and how picky she is about ratings. Lolo reads this instead of raw lists.
function profile(taste) {
  const weight = new Map();
  const bump = (names, w) => names.forEach((g) => weight.set(g, (weight.get(g) || 0) + w));
  taste.lovedGenres.forEach((g) => bump([g.name], 3));
  taste.avoidGenres.forEach((g) => bump([g.name], -4));
  taste.likes.forEach((m) => bump(m.genres, 1));
  taste.dislikes.forEach((m) => bump(m.genres, -1));
  taste.watched.forEach((m) => bump(m.genres, m.verdict === "loved" ? 2 : m.verdict === "no" ? -2 : 0));
  const ranked = [...weight.entries()].sort((a, b) => b[1] - a[1]);
  const decades = new Map();
  [...taste.likes, ...taste.watched.filter((m) => m.verdict === "loved")].forEach((m) => {
    if (m.year) { const d = `${Math.floor(m.year / 10) * 10}s`; decades.set(d, (decades.get(d) || 0) + 1); }
  });
  return {
    favourite: ranked.filter(([, w]) => w > 0).slice(0, 5).map(([g]) => g),
    least: ranked.filter(([, w]) => w < 0).slice(-4).map(([g]) => g),
    decades: [...decades.entries()].sort((a, b) => b[1] - a[1]).slice(0, 2).map(([d]) => d),
    weight,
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

// ---------- Streaming: what's new on Netflix & co, and where to watch a movie ----------
// TMDB gets this from JustWatch. Provider ids are TMDB's.
const SERVICES = {
  netflix: { id: 8, name: "Netflix" },
  prime: { id: 9, name: "Prime Video" },
  disney: { id: 337, name: "Disney+" },
  apple: { id: 350, name: "Apple TV+" },
  max: { id: 1899, name: "Max" },
  hulu: { id: 15, name: "Hulu" },
  paramount: { id: 531, name: "Paramount+" },
};
const daysAgo = (n) => new Date(Date.now() - n * 864e5).toISOString().slice(0, 10);

// Recent, well-rated movies you can stream on a subscription (default: the big services).
function newOnStreaming({ services = [], genreIds = [], months = 12 } = {}) {
  const ids = (services.length ? services : ["netflix", "prime", "disney", "apple", "max"])
    .map((k) => SERVICES[String(k).toLowerCase().replace(/[^a-z]/g, "")]?.id).filter(Boolean);
  return list("/discover/movie", {
    sort_by: "popularity.desc",
    watch_region: WATCH_REGION,
    with_watch_providers: (ids.length ? ids : [8, 9, 337, 350, 1899]).join("|"),
    with_watch_monetization_types: "flatrate",
    "primary_release_date.gte": daysAgo(Math.min(Math.max(months, 2), 36) * 30),
    "vote_count.gte": 80,
    "vote_average.gte": 6.2,
    ...(genreIds.length ? { with_genres: genreIds.join("|") } : {}),
  }, 60);
}

async function whereToWatch(id) {
  const data = await cached(`providers:${id}`, 12 * 60 * MINUTE, () => tmdb(`/movie/${id}/watch/providers`)).catch(() => null);
  const r = data?.results?.[WATCH_REGION];
  if (!r) return null;
  const names = (xs) => (xs || []).sort((a, b) => (a.display_priority ?? 99) - (b.display_priority ?? 99)).slice(0, 3).map((p) => p.provider_name);
  const out = { stream: names(r.flatrate), rent: names(r.rent || r.buy), link: typeof r.link === "string" ? r.link : null };
  return out.stream.length || out.rent.length ? out : null;
}

async function movieDetails(id) {
  const d = await cached(`details:${id}`, 12 * 60 * MINUTE, () => tmdb(`/movie/${id}`, { append_to_response: "credits" }));
  return {
    movie_id: d.id, title: d.title, year: Number((d.release_date || "").slice(0, 4)) || null,
    runtime_minutes: d.runtime || null, rating: d.vote_average ? Number(d.vote_average.toFixed(1)) : null, votes: d.vote_count,
    genres: (d.genres || []).map((g) => g.name), tagline: d.tagline || undefined, overview: d.overview?.slice(0, 400),
    director: (d.credits?.crew || []).filter((c) => c.job === "Director").map((c) => c.name).join(", ") || undefined,
    cast: (d.credits?.cast || []).slice(0, 5).map((c) => c.name),
    age_rating_hint: d.adult ? "adult" : undefined,
  };
}

// Add "where to watch" to the cards she sees.
const withProviders = (picks) => Promise.all(picks.map(async (p) => {
  const where = await whereToWatch(p.id);
  return where ? { ...p, where } : p;
}));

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
const MOODS = ["tonight", "trending", "laugh", "new", "streaming", "surprise"];
const THIS_YEAR = new Date().getFullYear();

async function quickPicks(taste, mood, count = 6) {
  const loved = new Set(taste.lovedGenres.map((g) => g.name));
  const avoid = new Set(taste.avoidGenres.map((g) => g.name));
  const skip = new Set([...taste.likes.map((m) => m.id), ...taste.dislikes.map((m) => m.id), ...taste.passed, ...taste.watched.map((m) => m.id)]);
  const { weight } = profile(taste);
  const candidates = new Map(); // id -> { item, score, why }
  const add = (items, bonus, why) => items.forEach((item) => {
    if (skip.has(item.id) || !item.poster) return;
    const c = candidates.get(item.id) || { item, score: 0, why: [] };
    c.score += bonus;
    if (why && !c.why.includes(why)) c.why.push(why);
    candidates.set(item.id, c);
  });

  const recentLikes = taste.likes.slice(-3).reverse();
  const [trending, streaming, nowPlaying, ...recs] = await Promise.all([
    list("/trending/movie/week"),
    newOnStreaming().catch(() => []),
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
  add(streaming, mood === "streaming" ? 5 : 1.5, "New to stream");
  recs.forEach((r, i) => add(r, 3, `Because you loved ${recentLikes[i].title}`));
  genrePools.forEach((p) => add(p, 1));

  const scored = [...candidates.values()].map((c) => {
    const g = c.item.genres || [];
    const love = g.filter((x) => loved.has(x));
    const bad = g.filter((x) => avoid.has(x));
    let score = c.score + (c.item.rating || 6) / 2 + love.length * 2 - bad.length * 4;
    score += g.reduce((sum, x) => sum + Math.max(-3, Math.min(3, (weight.get(x) || 0) / 2)), 0);
    // Big new movies first: this year and last year get a boost, older classics still show up.
    if (mood !== "surprise" && c.item.year) score += c.item.year >= THIS_YEAR - 1 ? 2.5 : c.item.year >= THIS_YEAR - 3 ? 1 : 0;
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
    res.json({ results: await withProviders(await quickPicks(cleanTaste(req.body?.taste), mood)) });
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
  { name: "new_on_streaming", description: "Recent, well-rated movies you can watch now on streaming subscriptions (Netflix, Prime Video, Disney+, Apple TV+, Max...). Best source for 'what's new on Netflix' or a big recent movie to watch at home tonight.",
    input_schema: { type: "object", properties: {
      services: { type: "array", items: { type: "string", enum: Object.keys(SERVICES) }, description: "Leave empty for all the big ones." },
      genres: { type: "array", items: { type: "string" } },
      months: { type: "integer", description: "How recent, in months (default 12)." } } } },
  { name: "where_to_watch", description: "Which streaming services have a movie right now (and where to rent it).",
    input_schema: { type: "object", properties: { movie_id: { type: "integer" } }, required: ["movie_id"] } },
  { name: "movie_details", description: "Runtime, director, cast, tagline and rating of one movie. Use it to answer her questions about a movie.",
    input_schema: { type: "object", properties: { movie_id: { type: "integer" } }, required: ["movie_id"] } },
  { name: "ask_her", description: "Ask her ONE quick question with 2-4 tap-able answers, when knowing the answer would really change your picks (e.g. mood, how long, with whom). Ends your turn. Don't use it twice in a row.",
    input_schema: { type: "object", properties: {
      question: { type: "string" }, options: { type: "array", minItems: 2, maxItems: 4, items: { type: "string" } } }, required: ["question", "options"] } },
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
        required: ["movie_id", "why"] } },
      follow_ups: { type: "array", maxItems: 3, items: { type: "string" }, description: "2-3 short things she might say next, in her voice, e.g. 'Something shorter', 'More like the second one'." } },
      required: ["message", "picks"] } },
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
    case "new_on_streaming": return newOnStreaming({ services: input.services || [], genreIds: await genreIds(input.genres), months: Number(input.months) || 12 });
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
  movie_id: m.id, title: m.title, year: m.year, rating: m.rating, votes: m.votes, genres: m.genres,
  overview: m.overview?.slice(0, 160),
}));

function systemPrompt(taste, name) {
  const p = profile(taste);
  const titles = (ms) => ms.map((m) => `${m.title}${m.year ? ` (${m.year})` : ""}`).join("; ") || "none yet";
  return `You are Lolo, the movie-picking friend inside Matinée, a watch-together app. You help ${name ? `${name}` : "one person"} decide what movie to watch, usually with their partner or friends.

Today is ${new Date().toISOString().slice(0, 10)}.

How you work:
- Movies only (not TV). If she asks about something unrelated, answer in one friendly line and steer back to movies.
- Always look movies up with your tools before recommending; never rely on memory for what's trending or new.
- Lean towards big, new, well-loved movies: released this year or last, with a high rating backed by lots of votes (e.g. 7+ with thousands of votes). new_on_streaming, trending_movies and now_in_cinemas are your first stops. Mix in at most one older gem, unless she asks for classics.
- Mention where she can stream a pick when you know it (the cards show this automatically too).
- She can also just ask you things ("is it scary?", "how long is it?", "who's in it?"): use movie_details and answer like a friend, no cards needed unless she wants options.
- Recommend only movies that appeared in your tool results in this conversation, by their movie_id.
- Finish with the recommend tool: usually 3 picks (at most 5), each with a short reason that ties to her taste ("You loved Past Lives, this has the same quiet ache").
- If she tells you something lasting about her taste, save it with remember_taste.
- Skip movies she already loved, disliked or passed on, unless she asks for them.
- Be warm, playful and brief: 1-3 short sentences. No spoilers.
- If her request is vague and a quick answer would change everything (mood, time, who's watching), ask with ask_her. Otherwise make a good guess.

What you know about her taste (from a quiz and her reactions to past picks):
- Genres she loves: ${taste.lovedGenres.map((g) => g.name).join(", ") || "not set"}
- Genres she avoids: ${taste.avoidGenres.map((g) => g.name).join(", ") || "none"}
- Movies she loved: ${titles(taste.likes.slice(-25))}
- Not for her: ${titles(taste.dislikes.slice(-15))}
- Things she told you: ${taste.notes.join(" / ") || "nothing yet"}
- Already passed on (movie_ids): ${taste.passed.slice(-40).join(", ") || "none"}
- Watched together in Matinée: ${taste.watched.slice(-15).map((m) => `${m.title}${m.verdict ? ` (${m.verdict === "no" ? "didn't like it" : m.verdict === "ok" ? "it was ok" : "loved it"})` : ""}`).join("; ") || "nothing yet"}
- Summary: favourite genres ${p.favourite.join(", ") || "unknown"}; least favourite ${p.least.join(", ") || "none"}; favourite eras ${p.decades.join(", ") || "any"}.
- Her streaming region: ${WATCH_REGION}.`;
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

router.get("/status", (req, res) => res.json({ ai: !!AI_KEY, catalog: catalogConfigured(), region: WATCH_REGION }));

// "New on Netflix & more", for the Home page row.
router.get("/streaming", async (req, res) => {
  if (!catalogConfigured()) return res.status(503).json({ error: "not_configured" });
  try {
    const items = (await newOnStreaming()).filter((m) => m.poster).slice(0, 20);
    res.json({ region: WATCH_REGION, results: await withProviders(items.slice(0, 20)) });
  } catch (e) {
    console.warn("lolo streaming:", e.message);
    res.status(502).json({ error: "upstream", message: "Couldn't load streaming releases." });
  }
});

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
  let question = null;
  let text = "";
  try {
    const name = str(req.body?.name, 24).trim();
    for (let turn = 0; turn < 7 && !final && !question; turn++) {
      const reply = await claude({ model: MODEL, max_tokens: 4000, system: systemPrompt(taste, name), tools: TOOLS, messages });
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
          } else if (use.name === "ask_her") {
            const options = (Array.isArray(use.input?.options) ? use.input.options : []).map((o) => str(o, 60).trim()).filter(Boolean).slice(0, 4);
            question = { text: str(use.input?.question, 200), options };
            content = "Asked. Wait for her answer.";
          } else if (use.name === "movie_details") {
            content = JSON.stringify(await movieDetails(Number(use.input?.movie_id)));
          } else if (use.name === "where_to_watch") {
            const where = await whereToWatch(Number(use.input?.movie_id));
            content = JSON.stringify(where ? { region: WATCH_REGION, stream: where.stream, rent: where.rent } : { region: WATCH_REGION, note: "No streaming info for this region." });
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
  const picks = await withProviders((final?.picks || [])
    .map((p) => (seen.has(Number(p.movie_id)) ? { ...seen.get(Number(p.movie_id)), why: str(p.why, 160) } : null))
    .filter(Boolean)
    .slice(0, 5));
  const followUps = (Array.isArray(final?.follow_ups) ? final.follow_ups : []).map((f) => str(f, 60).trim()).filter(Boolean).slice(0, 3);
  res.json({
    text: (question ? [text, question.text].filter(Boolean).join("\n\n") : str(final?.message, 600) || text)
      || (picks.length ? "" : "Hmm, I couldn't land on anything. Try asking another way?"),
    picks,
    notes,
    ask: question?.options.length ? question.options : undefined,
    followUps,
  });
});

module.exports = { loloRouter: router };
