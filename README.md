# Matinée 🍿

Watch movies together. One person shares a browser tab (for example Stremio Web) with its sound; everyone in the room sees and hears it live, with chat and emoji reactions.

## How it works

- **server/**: Node + Express + Socket.io. Creates rooms, tracks who's in them, relays chat/reactions, and passes WebRTC setup messages ("signaling") between browsers.
- **client/**: React + Vite. The UI, plus `useScreenShare.js`, which captures the tab with `getDisplayMedia` and sends it peer-to-peer with WebRTC.

The movie never goes through your server. It streams directly from the sharer's browser to each viewer.

## Run it locally

```bash
npm run install:all

# terminal 1
npm run dev:server     # http://localhost:4000

# terminal 2
npm run dev:client     # http://localhost:5173
```

Open http://localhost:5173, start a room, and open the link in a second tab to test.

## Watching a movie

1. Open your movie in **Chrome or Edge on a computer** (for Stremio, use https://web.stremio.com).
2. In the Matinée room, click **Share a tab** → choose the **Chrome Tab** option → pick the movie tab → make sure **Share tab audio** is on.
3. Play the movie in its own tab. Your friend sees and hears it in the room.

Viewers can watch on any device, including phones. Sharing needs a desktop Chrome/Edge (Safari and phones can't capture tab audio).

## Put it online (so your friend can join from anywhere)

It's one Node app that also serves the built React site. On Render, Railway or similar:

- **Build command:** `npm run build`
- **Start command:** `npm start`

It must be served over **HTTPS** (those hosts do this for you), because browsers only allow screen capture on secure pages.

## If the video won't connect (relay server)

Screen sharing and voice connect the browsers directly. Across strict networks (campus Wi-Fi, mobile data, different countries) that often fails: you get stuck on "Connecting…" or the video drops. A **TURN relay** fixes it. The settings live on the server, so no passwords end up in the website's code.

Cloudflare's relay is free up to 1,000 GB a month:

1. Cloudflare dashboard → Realtime (may be called Calls) → TURN Server → create a TURN key.
2. Render → your service → Environment → add `CLOUDFLARE_TURN_KEY_ID` (the key's ID) and `CLOUDFLARE_TURN_API_TOKEN` (its API token) → Save.
3. Check it: open `https://<your-app>.onrender.com/api/ice`. It should say `"relay":true`.

Any other TURN provider with a fixed login works too: set `TURN_URLS` (comma-separated), `TURN_USERNAME`, `TURN_CREDENTIAL`.

When a connection wobbles, the sharer now finds a new route on the same connection ("ICE restart") instead of restarting the video. The stats on the video say "via relay" when the relay is in use.

## Floating chat

The ⧉ button in the chat header pops the chat (with replies, reactions and the mic) into a small window that stays on top of other apps. Chrome can also open it by itself when you switch tabs, if your mic is on or the room is playing sound. Needs Chrome or Edge on a computer.

## Limits worth knowing

- Up to 8 people per room. The sharer uploads one copy of the stream per viewer, so for 1–3 friends it's great; for big groups you'd need a media server (SFU).
- Netflix, Disney+ and similar block screen capture (you'll see a black screen). Stremio and most sites without DRM work.
- Rooms live in memory, so restarting the server clears them (links still work, since the room is recreated on join).

## Movie listings (TMDB)

The Home, Movies and TV shows tabs get trending, new and upcoming titles from TMDB (The Movie Database).
It's free for non-commercial projects.

1. Make an account at themoviedb.org → Settings → API → request a key.
2. Copy the **API Read Access Token** (the long one).
3. Render → your service → Environment → add `TMDB_READ_TOKEN` = that token → Save.
   Locally: `TMDB_READ_TOKEN=... npm start`.
4. Optional: `TMDB_REGION=RW` (or US, GB…) for "New in cinemas" and "Coming soon" in your country.

The key stays on the server; the browser only talks to `/api/catalog`. Without a key, the tabs show setup steps and everything else still works.

TMDB requires credit: the footer shows the notice. Download TMDB's official logo from their site and save it unchanged as `client/public/tmdb-logo.svg` to show it there.

## Lolo, the movie picker

Lolo learns someone's taste with a two-minute quiz (genres, then three rounds of posters) and recommends movies, getting better with every ♥ and ✕ on a pick. The taste profile is saved on that person's device only.

- **Quick picks** work with just the TMDB key.
- **Chatting with Lolo** ("something funny, not too long") uses Claude. Create an API key at platform.claude.com → Settings → API keys, then add `ANTHROPIC_API_KEY` in Render → Environment. Lolo uses `claude-haiku-5-5` (change with `LOLO_MODEL`). Each person is limited to 30 questions per 10 minutes, so the bill stays tiny.
