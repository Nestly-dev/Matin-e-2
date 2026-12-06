// Shared by screen sharing and voice chat.
// The connection servers (STUN, plus a TURN relay if the server has one set up) come from
// our own server at /api/ice, so relay passwords never live in the website's code.
import { API } from "./socket.js";

const FALLBACK = [{ urls: ["stun:stun.cloudflare.com:3478", "stun:stun.l.google.com:19302"] }];
const REFRESH_MS = 6 * 60 * 60 * 1000; // relay credentials last 24h; refresh every 6h

let current = FALLBACK;
let fetchedAt = 0;
let inflight = null;

// Resolves to the latest list (fetching it if it's missing or old). Never fails: on any
// problem it falls back to direct connections only.
export function loadIceServers() {
  if (inflight) return inflight;
  if (fetchedAt && Date.now() - fetchedAt < REFRESH_MS) return Promise.resolve(current);
  inflight = fetch(`${API}/api/ice`)
    .then((r) => (r.ok ? r.json() : null))
    .then((d) => {
      if (Array.isArray(d?.iceServers) && d.iceServers.length) {
        current = d.iceServers;
        fetchedAt = Date.now();
      }
      return current;
    })
    .catch(() => current)
    .finally(() => { inflight = null; });
  return inflight;
}

export const iceServersNow = () => current;

// Start fetching as soon as the app loads, so it's ready before anyone shares.
loadIceServers();
