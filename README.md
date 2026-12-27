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

## Accounts and saved data

Sign in from the top-right corner. Signed in, Lolo's taste, your chats with her, My list and
recent rooms are saved to your account, so they survive server restarts and follow you to any
device. Room chat is saved too, so it's still there when you come back to a room.

Where it's saved:

- **With `DATABASE_URL` set** (recommended): in Postgres. A free database from
  [neon.tech](https://neon.tech) works well. Create a project, copy its connection string
  (starts with `postgresql://`), and paste it into Render → Environment as `DATABASE_URL`.
  Tables are created automatically on startup.
- **Without it**: in `data/matinee.json`. Fine on your laptop, but Render's free plan wipes
  that file on every deploy and restart.

Other settings (Render → Environment):

- `SESSION_SECRET`: any long random text; keeps people signed in across deploys (the Blueprint generates one).
- `SIGNUP_CODE`: optional. If set, new accounts need this word, so only the people you tell can sign up.

Passwords are stored as salted scrypt hashes, never as plain text.

## Lolo: new on streaming, and asking her things

Lolo leans towards big, new, well-rated movies (this year and last, high ratings with lots of
votes), and knows what's on Netflix, Prime Video, Disney+, Apple TV+ and Max in your country.
Set `WATCH_REGION` (two letters, e.g. `US`, `GB`, `ZA`) for your country; it defaults to
`TMDB_REGION`, then `US`. Streaming availability comes from JustWatch via TMDB.

You can also just ask her things: "is it scary?", "how long is it?", "who's in it?". When your
request is vague she may ask one quick question with tap-able answers. After you watch a pick
together, she asks how it was and learns from your answer.

## Camera bubbles

Tap **Camera** in a room and your face appears in a round bubble over the movie for everyone.
Drag the bubbles anywhere; the ⤢ button changes their size. The video is small (240p, about
0.25 Mbps), so it doesn't take bandwidth from the movie.

## Games

Tap **🎲 Games** in a room (or open the Games tab). Two-player games run on the server so both
screens always agree:

- **Connect Four** and **Tic-tac-toe**, with a running score.
- **Question cards**: Would you rather, This or that, Who's more likely to…, Deep talk, Movie
  talk. You both answer; answers are revealed together.
- **Draw & guess**: one draws a secret word, the other guesses; take turns.

**Poucouuu and the Master Wolf** is single-player and lives at `/poucouuu/index.html`. To update
it, replace `client/public/poucouuu/index.html` with the game's file and push. Its saves are kept
in the browser, per website address.

To add questions or draw words, edit `server/decks.js`.

## YouTube together

In **Movie sync**, paste a YouTube link (youtube.com/watch, youtu.be, Shorts, Live). Everyone else
opens the same video automatically, each in YouTube's own embedded player, and play, pause and
seeking happen for everyone. Some videos can't be played outside YouTube (their owner turned
embedding off); Matinée tells you when that happens.

## Sound

- **Sound panel** (🔈 Sound in a room): the movie, everyone's voices, and each person separately,
  0–200%. Above 100% is an amplifier, for quiet movies or a friend with a weak mic. Settings are
  saved on your device and only change what *you* hear. (YouTube's player tops out at 100%.)
- **Better movie sound when screen sharing**: stereo at up to 256 kbps (browsers default to
  mono at about 32 kbps for calls), sent ahead of video when the connection is busy.
- **Clearer voices**: 64 kbps with protection against small network drop-outs.

## Matinée on your phone

Matinée is an installable web app: it gets its own icon and opens full-screen, like any app.
No app store, and every update you push reaches the phones automatically.

- **iPhone:** open Matinée in Safari → tap **Share** (under **⋯** if you don't see it) →
  **Add to Home Screen**. Matinée shows a small card with these steps until it's installed.
- **Android:** open it in Chrome and tap **Install app** in the top bar (or Chrome's menu →
  **Install app** / **Add to Home screen**).

On a phone you can watch shared screens, use Movie sync (videos and YouTube), voice, camera
bubbles, chat, games and Lolo. Sharing a screen and Stremio sync need a computer: phone
browsers don't allow screen capture.

Files: `client/public/manifest.webmanifest` (name, colours, icons), `client/public/icons/`,
`client/public/sw.js` (only shows an offline page; never caches the app, so updates are instant).

## iPhone app

There's also a real iPhone app in [`mobile/`](mobile/README.md): Matinée with its own icon and a
"waking up" start screen, background audio and keep-awake. It opens the live site, so web
updates reach it instantly. Build it from your Mac with Xcode; the steps are in `mobile/README.md`.
