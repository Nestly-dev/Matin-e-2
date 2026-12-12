import { useEffect, useRef, useState } from "react";

/**
 * Your volume settings, kept on this device:
 *   movie   – the film / shared screen / YouTube (0 to 2, i.e. 0–200%)
 *   voices  – everyone's voice chat together
 *   people  – one level per person, on top of "voices" (so you can turn one quiet friend up)
 *
 * Up to 100% is plain volume. Above 100% the sound goes through a small amplifier
 * (Web Audio), which browsers only allow to start after you've clicked something,
 * so it switches on the moment you touch the slider.
 */

const KEY = "matinee-sound";
const DEFAULTS = { movie: 1, voices: 1, people: {} };
const read = () => {
  try { return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(KEY)) }; } catch { return { ...DEFAULTS }; }
};
let levels = read();
const listeners = new Set();

export const getLevels = () => levels;
export function setLevels(patch) {
  levels = { ...levels, ...patch, people: { ...levels.people, ...(patch.people || {}) } };
  try { localStorage.setItem(KEY, JSON.stringify(levels)); } catch { /* fine */ }
  listeners.forEach((fn) => fn(levels));
}
export function useLevels() {
  const [v, setV] = useState(levels);
  useEffect(() => { listeners.add(setV); return () => listeners.delete(setV); }, []);
  return v;
}
// What one person's voice should play at.
export const voiceLevel = (l, id) => (l.voices ?? 1) * (l.people?.[id] ?? 1);

// ---------- Applying a level to an <audio>/<video> element ----------
let ctx = null;
const routes = new WeakMap(); // element -> { gain, node, stream }
const waiting = new Set(); // elements that want boosting once the browser lets audio start

function audioCtx() {
  if (!ctx) {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    ctx = new AC({ latencyHint: "playback" });
  }
  return ctx;
}

function onFirstGesture() {
  const c = audioCtx();
  c?.resume().then(() => {
    waiting.forEach((el) => applyLevel(el, el.__matineeLevel ?? 1));
    waiting.clear();
  }).catch(() => {});
}
["pointerdown", "keydown"].forEach((t) => window.addEventListener(t, onFirstGesture, { capture: true }));

function buildRoute(el) {
  const c = audioCtx();
  const gain = c.createGain();
  gain.connect(c.destination);
  let node;
  const stream = el.srcObject instanceof MediaStream ? el.srcObject : null;
  if (stream) {
    // Live sound (voice, shared screen). Chrome only delivers a remote stream to Web Audio
    // while an element is also playing it, so the element keeps playing, silently.
    if (!stream.getAudioTracks().length) return null;
    node = c.createMediaStreamSource(stream);
    el.muted = true;
  } else {
    // A file or link: route the element itself (only possible once per element).
    // Videos from other websites can't be amplified (the browser would silence them).
    const src = el.currentSrc || el.src || "";
    if (!src.startsWith("blob:") && !src.startsWith(window.location.origin)) return null;
    node = c.createMediaElementSource(el);
    el.volume = 1;
  }
  node.connect(gain);
  const r = { gain, node, stream };
  routes.set(el, r);
  return r;
}

/** level: 0–2. Below or at 1 uses plain element volume unless the amplifier is already on. */
const tracked = new Set();
// Read-only peek for troubleshooting from the browser console: what each player is set to.
window.__matineeSound = () => [...tracked].map((el) => ({
  kind: el.isYouTube ? "youtube" : el.tagName?.toLowerCase(), level: el.__matineeLevel,
  volume: el.volume, muted: el.muted, amplified: routes.has(el),
}));

export function applyLevel(el, level) {
  if (!el) return;
  tracked.add(el);
  const lvl = Math.max(0, Math.min(2, Number(level) || 0));
  if (el.isYouTube) { el.__matineeLevel = lvl; el.volume = Math.min(1, lvl); return; } // YouTube's player tops out at 100%
  el.__matineeLevel = lvl;
  let r = routes.get(el);
  // The live stream changed (e.g. someone re-shared): rebuild the route for the new one.
  if (r?.stream && el.srcObject !== r.stream) {
    try { r.node.disconnect(); r.gain.disconnect(); } catch { /* fine */ }
    routes.delete(el);
    el.muted = false;
    r = null;
  }
  if (!r && lvl <= 1) { el.volume = lvl; return; }
  if (!r) {
    const c = audioCtx();
    if (!c || c.state !== "running") {
      // Not allowed yet: play at 100% for now, boost after the next click.
      el.volume = 1;
      waiting.add(el);
      c?.resume().catch(() => {});
      return;
    }
    r = buildRoute(el);
    if (!r) { el.volume = Math.min(1, lvl); return; }
  }
  r.gain.gain.setTargetAtTime(lvl, ctx.currentTime, 0.05);
}

// Element removed: stop its amplifier route.
export function releaseLevel(el) {
  const r = el && routes.get(el);
  if (!r) return;
  try { r.node.disconnect(); r.gain.disconnect(); } catch { /* fine */ }
  routes.delete(el);
  waiting.delete(el);
  tracked.delete(el);
}

/**
 * The movie's level on one player, with "ducking": while someone else talks the movie dips to
 * 30% so you can hear them, then fades back. getEl returns the element (or YouTube player);
 * key changes when the player is replaced. Off = leave it alone (e.g. the sharer's muted preview).
 */
export function useMovieLevel(getEl, duck, key, on = true) {
  const l = useLevels();
  const cur = useRef(null);
  const lastDuck = useRef(duck);
  useEffect(() => {
    const el = getEl();
    if (!el || !on) return;
    const target = (l.movie ?? 1) * (duck ? 0.3 : 1);
    if (cur.current == null) cur.current = target;
    // Dip fast when someone talks, come back slowly after; your own slider moves respond at once.
    const speed = duck !== lastDuck.current ? (duck ? 0.25 : 0.08) : 0.5;
    lastDuck.current = duck;
    let raf;
    const step = () => {
      const d = target - cur.current;
      cur.current = Math.abs(d) < 0.01 ? target : cur.current + d * speed;
      applyLevel(el, cur.current);
      if (cur.current !== target) raf = requestAnimationFrame(step);
    };
    step();
    return () => cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [l.movie, duck, key, on]);
}
