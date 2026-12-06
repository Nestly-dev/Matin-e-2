// Connection helpers for screen sharing and voice ("ICE servers").
//
// STUN: lets two browsers find their public address so they can connect directly. Free.
// TURN: a relay in the middle, for when a direct connection is impossible (strict campus or
//       mobile networks, different countries). Without one, those calls get stuck on
//       "Connecting…" or drop and never come back.
//
// Set ONE of these on the server (Render → Environment):
//   Cloudflare (recommended, 1,000 GB/month free):
//     CLOUDFLARE_TURN_KEY_ID     = the TURN key's ID
//     CLOUDFLARE_TURN_API_TOKEN  = the TURN key's API token
//   Any other TURN provider with a fixed username/password:
//     TURN_URLS = comma-separated, e.g. turn:relay.example.com:3478,turns:relay.example.com:443
//     TURN_USERNAME, TURN_CREDENTIAL
//
// The secrets stay here; browsers only get short-lived credentials made from them.

const STUN = [{ urls: ["stun:stun.cloudflare.com:3478", "stun:stun.l.google.com:19302"] }];
const CLOUDFLARE_API = process.env.CLOUDFLARE_TURN_API_BASE || "https://rtc.live.cloudflare.com"; // override only for testing

let cached = null; // { servers, expires }

// Port 53 is blocked by browsers, so drop those addresses from Cloudflare's list.
const usable = (servers) =>
  servers
    .map((s) => ({ ...s, urls: [].concat(s.urls || []).filter((u) => !/:53(\?|$)/.test(u)) }))
    .filter((s) => s.urls.length);

async function fromCloudflare(keyId, token) {
  if (cached && cached.expires > Date.now()) return cached.servers;
  const res = await fetch(`${CLOUDFLARE_API}/v1/turn/keys/${encodeURIComponent(keyId)}/credentials/generate-ice-servers`, {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify({ ttl: 86400 }), // credentials valid 24h
    signal: AbortSignal.timeout(6000),
  });
  if (!res.ok) throw new Error(`Cloudflare TURN answered ${res.status}`);
  const data = await res.json();
  const servers = usable([].concat(data.iceServers || []));
  if (!servers.length) throw new Error("Cloudflare TURN returned no servers");
  cached = { servers, expires: Date.now() + 12 * 60 * 60 * 1000 }; // refresh well before they expire
  return servers;
}

async function getIceServers() {
  const { CLOUDFLARE_TURN_KEY_ID: keyId, CLOUDFLARE_TURN_API_TOKEN: token } = process.env;
  if (keyId && token) {
    try {
      return await fromCloudflare(keyId, token);
    } catch (e) {
      console.warn("ice: Cloudflare TURN unavailable, using direct connections only:", e.message);
    }
  }
  if (process.env.TURN_URLS) {
    return [
      ...STUN,
      {
        urls: process.env.TURN_URLS.split(",").map((u) => u.trim()).filter(Boolean),
        username: process.env.TURN_USERNAME,
        credential: process.env.TURN_CREDENTIAL,
      },
    ];
  }
  return STUN;
}

const hasRelay = (servers) => servers.some((s) => [].concat(s.urls).some((u) => /^turns?:/.test(u)));

module.exports = { getIceServers, hasRelay };
