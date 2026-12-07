import { useEffect, useState } from "react";
import { API } from "./socket.js";

// Your Matinée account. When you're signed in, the things below are saved to your account,
// so they survive server restarts and follow you to any device. Signed out, they stay on
// this device only (as before).
//   browser storage key        → saved on the account as
export const SYNCED = {
  "matinee-lolo-taste": "lolo-taste",
  "matinee-lolo-chat": "lolo-chat",
  "matinee-my-list": "my-list",
  "matinee-recent-rooms": "recent-rooms",
};

let user = null;
let loaded = false;
const listeners = new Set();
const emit = () => listeners.forEach((fn) => fn({ user, loaded }));

const api = async (path, opts = {}) => {
  const res = await fetch(`${API}/api/auth${path}`, {
    credentials: "include",
    headers: { "content-type": "application/json" },
    ...opts,
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error || "Something went wrong. Try again.");
  return body;
};

const setLocal = (key, value) => {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* storage blocked */ }
  window.dispatchEvent(new Event(`matinee:${key}`));
};

// After signing in: bring the account's saved things onto this device. Anything you made on
// this device before signing in (and the account doesn't have yet) gets saved to the account.
async function pullData() {
  const { data } = await api("/me/data");
  for (const [local, remote] of Object.entries(SYNCED)) {
    if (data[remote] !== undefined) setLocal(local, data[remote]);
    else {
      let mine = null;
      try { mine = JSON.parse(localStorage.getItem(local)); } catch { /* nothing */ }
      if (mine && (!Array.isArray(mine) || mine.length)) pushNow(local, mine);
    }
  }
}

// ---------- Saving changes to the account (a moment after the last change) ----------
const timers = new Map();
function pushNow(localKey, value) {
  return api(`/me/data/${SYNCED[localKey]}`, { method: "PUT", body: JSON.stringify({ value }) }).catch((e) => console.warn("Couldn't save:", e.message));
}
export function pushKey(localKey, value) {
  if (!user || !SYNCED[localKey]) return;
  clearTimeout(timers.get(localKey));
  timers.set(localKey, setTimeout(() => { timers.delete(localKey); pushNow(localKey, value); }, 800));
}

// ---------- Sign in / out ----------
export async function loadAccount() {
  try {
    ({ user } = await api("/me"));
    if (user) {
      try { localStorage.setItem("matinee-name", user.displayName); } catch { /* fine */ }
      await pullData();
    }
  } catch { user = null; }
  loaded = true;
  emit();
}

export async function signIn(mode, fields) {
  const res = await api(mode === "signup" ? "/signup" : "/login", { method: "POST", body: JSON.stringify(fields) });
  user = res.user;
  try { localStorage.setItem("matinee-name", user.displayName); } catch { /* fine */ }
  await pullData();
  emit();
  return user;
}

export async function signOut() {
  await api("/logout", { method: "POST" }).catch(() => {});
  user = null;
  // Your saved things stay on your account; clear them from this device.
  for (const key of Object.keys(SYNCED)) {
    try { localStorage.removeItem(key); } catch { /* fine */ }
    window.dispatchEvent(new Event(`matinee:${key}`));
  }
  emit();
}

export const getSignupConfig = () => api("/config");

export function useAccount() {
  const [state, setState] = useState({ user, loaded });
  useEffect(() => {
    listeners.add(setState);
    setState({ user, loaded });
    return () => listeners.delete(setState);
  }, []);
  return state;
}

loadAccount();
