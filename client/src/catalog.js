import { useEffect, useState } from "react";
import { API } from "./socket.js";
import { pushKey } from "./account.js";

// Talks to OUR server's /api/catalog (which talks to TMDB with the secret key).
// Results are kept in memory so switching tabs back and forth is instant.
const memo = new Map();

export class CatalogError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code; // "not_configured" | "upstream" | "network" | ...
  }
}

export async function fetchCatalog(path) {
  if (memo.has(path)) return memo.get(path);
  const p = (async () => {
    let res;
    try {
      res = await fetch(`${API}/api/catalog${path}`);
    } catch {
      throw new CatalogError("network", "Can't reach the Matinée server.");
    }
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new CatalogError(body.error || "upstream", body.message || "Couldn't load movies.");
    return body;
  })();
  memo.set(path, p);
  p.catch(() => memo.delete(path)); // let failures be retried
  return p;
}

// React hook: { data, error, loading } for one catalog path (null path = do nothing).
export function useCatalog(path) {
  const [state, setState] = useState({ data: null, error: null, loading: !!path });
  useEffect(() => {
    if (!path) return setState({ data: null, error: null, loading: false });
    let alive = true;
    setState((s) => ({ ...s, loading: true, error: null }));
    fetchCatalog(path).then(
      (data) => alive && setState({ data, error: null, loading: false }),
      (error) => alive && setState({ data: null, error, loading: false }),
    );
    return () => { alive = false; };
  }, [path]);
  return state;
}

// ---------- Things remembered on this device ----------
export const read = (key, fallback) => {
  try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; }
};
export const write = (key, value) => {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* storage blocked: fine */ }
  window.dispatchEvent(new Event(`matinee:${key}`));
  pushKey(key, value); // signed in? also save it to your account
};
export const useStored = (key, fallback) => {
  const [value, setValue] = useState(() => read(key, fallback));
  useEffect(() => {
    const sync = () => setValue(read(key, fallback));
    window.addEventListener(`matinee:${key}`, sync);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener(`matinee:${key}`, sync);
      window.removeEventListener("storage", sync);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return value;
};

// "My list": movies and shows saved for later.
const LIST_KEY = "matinee-my-list";
const keyOf = (item) => `${item.type}:${item.id}`;
export function useMyList() {
  const list = useStored(LIST_KEY, []);
  const has = (item) => list.some((x) => keyOf(x) === keyOf(item));
  const toggle = (item) => {
    const cur = read(LIST_KEY, []);
    const next = cur.some((x) => keyOf(x) === keyOf(item))
      ? cur.filter((x) => keyOf(x) !== keyOf(item))
      : [{ id: item.id, type: item.type, title: item.title, year: item.year, rating: item.rating,
           poster: item.poster, posterLg: item.posterLg, backdrop: item.backdrop, backdropSm: item.backdropSm,
           overview: item.overview, genres: item.genres }, ...cur].slice(0, 60);
    write(LIST_KEY, next);
  };
  return { list, has, toggle };
}

// Rooms you've been in recently, so you can get back to them.
const ROOMS_KEY = "matinee-recent-rooms";
export function rememberRoom(roomId, pick) {
  const cur = read(ROOMS_KEY, []).filter((r) => r.roomId !== roomId);
  write(ROOMS_KEY, [{ roomId, title: pick?.title || null, poster: pick?.poster || null, at: Date.now() }, ...cur].slice(0, 6));
}
export const useRecentRooms = () => useStored(ROOMS_KEY, []);

// Open a new room, optionally for a specific movie ("tonight's pick").
export async function createRoom(pick) {
  const res = await fetch(`${API}/api/rooms`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ pick: pick ? {
      id: pick.id, type: pick.type, title: pick.title, year: pick.year,
      poster: pick.posterLg || pick.poster, backdrop: pick.backdrop,
    } : null }),
  });
  if (!res.ok) throw new Error("Couldn't open a room.");
  return (await res.json()).roomId;
}

// ---------- Lolo: her movie taste (on her account when signed in, else this device) ----------
const TASTE_KEY = "matinee-lolo-taste";
const EMPTY_TASTE = { lovedGenres: [], avoidGenres: [], likes: [], dislikes: [], notes: [], passed: [], watched: [] };
const slim = (m) => ({ id: m.id, title: m.title, year: m.year, genres: m.genres || [], poster: m.poster || null });

export function useLoloTaste() {
  const taste = { ...EMPTY_TASTE, ...useStored(TASTE_KEY, EMPTY_TASTE) };
  const update = (fn) => write(TASTE_KEY, fn({ ...EMPTY_TASTE, ...read(TASTE_KEY, EMPTY_TASTE) }));
  const without = (arr, id) => arr.filter((m) => m.id !== id);
  return {
    taste,
    // She has told Lolo enough to start recommending.
    ready: taste.likes.length >= 3 || taste.lovedGenres.length > 0,
    setGenres: (lovedGenres, avoidGenres) => update((t) => ({ ...t, lovedGenres, avoidGenres })),
    love: (m) => update((t) => ({ ...t, likes: [...without(t.likes, m.id), slim(m)].slice(-60), dislikes: without(t.dislikes, m.id) })),
    notForMe: (m) => update((t) => ({
      ...t, dislikes: [...without(t.dislikes, m.id), slim(m)].slice(-40), likes: without(t.likes, m.id),
      passed: [...t.passed.filter((id) => id !== m.id), m.id].slice(-80),
    })),
    // Shown but skipped: don't suggest again for a while, but it isn't a dislike.
    pass: (m) => update((t) => ({ ...t, passed: [...t.passed.filter((id) => id !== m.id), m.id].slice(-80) })),
    unlike: (id) => update((t) => ({ ...t, likes: without(t.likes, id) })),
    undislike: (id) => update((t) => ({ ...t, dislikes: without(t.dislikes, id) })),
    addNotes: (notes) => update((t) => ({ ...t, notes: [...t.notes, ...notes.filter((n) => !t.notes.includes(n))].slice(-15) })),
    removeNote: (n) => update((t) => ({ ...t, notes: t.notes.filter((x) => x !== n) })),
    // Watched together in Matinée; later she says how it was.
    watched: (m) => update((t) => ({ ...t, watched: [...without(t.watched, m.id), { ...slim(m), verdict: null, at: Date.now() }].slice(-40) })),
    rate: (id, verdict) => update((t) => {
      const m = t.watched.find((x) => x.id === id);
      if (!m) return t;
      const next = { ...t, watched: t.watched.map((x) => (x.id === id ? { ...x, verdict } : x)) };
      if (verdict === "loved") return { ...next, likes: [...without(t.likes, id), slim(m)].slice(-60), dislikes: without(t.dislikes, id) };
      if (verdict === "no") return { ...next, dislikes: [...without(t.dislikes, id), slim(m)].slice(-40), likes: without(t.likes, id) };
      return next;
    }),
    reset: () => write(TASTE_KEY, EMPTY_TASTE),
  };
}

// What we send to the server: the taste without posters (smaller, nothing it needs).
export const tasteForServer = (t) => ({
  ...t,
  likes: t.likes.map(({ poster, ...m }) => m),
  dislikes: t.dislikes.map(({ poster, ...m }) => m),
  watched: (t.watched || []).map(({ poster, at, ...m }) => m),
});

export async function loloPost(path, body) {
  let res;
  try {
    res = await fetch(`${API}/api/lolo${path}`, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
    });
  } catch {
    throw new CatalogError("network", "Can't reach the Matinée server.");
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new CatalogError(data.error || "upstream", data.message || "Lolo couldn't answer right now.");
  return data;
}
