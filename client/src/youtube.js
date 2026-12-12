// YouTube in movie sync: each person plays the video in YouTube's own embedded player,
// and Matinée keeps the players at the same moment, exactly like a movie file.
//
// The player is wrapped so it looks like a <video> element to the sync code:
// currentTime, duration, paused, readyState, volume, play(), pause().

// Works for youtube.com/watch?v=…, youtu.be/…, /shorts/…, /live/…, /embed/…, music.youtube.com.
export function parseYouTube(url) {
  let u;
  try { u = new URL(url.trim()); } catch { return null; }
  const host = u.hostname.replace(/^(www|m|music)\./, "");
  let id = null;
  if (host === "youtu.be") id = u.pathname.slice(1).split("/")[0];
  else if (host === "youtube.com" || host === "youtube-nocookie.com") {
    if (u.pathname === "/watch") id = u.searchParams.get("v");
    else {
      const m = u.pathname.match(/^\/(shorts|live|embed|v)\/([^/?#]+)/);
      if (m) id = m[2];
    }
  }
  if (!id || !/^[A-Za-z0-9_-]{6,20}$/.test(id)) return null;
  // ?t=90, ?t=1m30s, &start=90
  const t = u.searchParams.get("t") || u.searchParams.get("start");
  let start = 0;
  if (t) {
    const m = String(t).match(/^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s?)?$/);
    if (m) start = (Number(m[1]) || 0) * 3600 + (Number(m[2]) || 0) * 60 + (Number(m[3]) || 0);
  }
  return { id, start, url: `https://www.youtube.com/watch?v=${id}` };
}

export const isYouTube = (url) => !!parseYouTube(url || "");

let apiPromise = null;
function loadApi() {
  if (window.YT?.Player) return Promise.resolve(window.YT);
  if (apiPromise) return apiPromise;
  apiPromise = new Promise((resolve, reject) => {
    const prev = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => { prev?.(); resolve(window.YT); };
    const s = document.createElement("script");
    s.src = "https://www.youtube.com/iframe_api";
    s.async = true;
    s.onerror = () => { apiPromise = null; reject(new Error("YouTube didn't load")); };
    document.head.appendChild(s);
  });
  return apiPromise;
}

const STATE = { UNSTARTED: -1, ENDED: 0, PLAYING: 1, PAUSED: 2, BUFFERING: 3, CUED: 5 };

/**
 * Puts a YouTube player inside `mount` and returns a <video>-like object.
 * on: { loadedmetadata, waiting, canplay, timeupdate, error, title }
 */
export async function createYouTubePlayer(mount, { id, start }, on = {}) {
  const YT = await loadApi();
  const el = document.createElement("div");
  mount.replaceChildren(el);
  let player;
  let ready = false;
  let state = STATE.UNSTARTED;
  let vol = 1;
  let rate = 1;
  let timer = null;
  let announced = false;
  // Tell the sync code the length once YouTube knows it (sometimes only a moment after cueing).
  const announce = () => {
    if (announced || !ready || !(player.getDuration?.() > 0)) return;
    announced = true;
    on.title?.(player.getVideoData?.().title || "YouTube video");
    on.loadedmetadata?.();
  };

  await new Promise((resolve, reject) => {
    player = new YT.Player(el, {
      videoId: id,
      width: "100%",
      height: "100%",
      playerVars: {
        start: Math.floor(start || 0),
        controls: 0, // Matinée's own bar controls play/pause/seek for everyone
        disablekb: 1,
        rel: 0,
        playsinline: 1,
        iv_load_policy: 3,
        origin: window.location.origin,
      },
      events: {
        onReady: () => {
          ready = true;
          player.getIframe()?.setAttribute("allow", "autoplay; encrypted-media; picture-in-picture; fullscreen");
          player.setVolume(Math.round(vol * 100));
          // Cue so the length is known without starting playback.
          player.cueVideoById({ videoId: id, startSeconds: start || 0 });
          resolve();
        },
        onStateChange: (e) => {
          state = e.data;
          if (state === STATE.BUFFERING) on.waiting?.();
          if (state === STATE.PLAYING) on.canplay?.();
          announce();
        },
        onError: (e) => {
          const why = { 2: "That YouTube link isn't valid.", 5: "This video can't play in an embedded player.", 100: "That YouTube video was removed or is private.", 101: "The owner of this video doesn't allow it to be played outside YouTube.", 150: "The owner of this video doesn't allow it to be played outside YouTube." }[e.data];
          on.error?.(why || "YouTube couldn't play this video.");
          reject(new Error(why));
        },
      },
    });
  });

  timer = setInterval(() => { announce(); on.timeupdate?.(); }, 250);

  const api = {
    isYouTube: true,
    get currentTime() { return ready ? player.getCurrentTime() || 0 : 0; },
    set currentTime(t) { if (ready) player.seekTo(Math.max(0, t), true); },
    get duration() { return ready ? player.getDuration() || NaN : NaN; },
    get paused() { return state !== STATE.PLAYING && state !== STATE.BUFFERING; },
    // 1 = length known (like HAVE_METADATA), 4 = playing smoothly
    get readyState() { return !ready || !(player.getDuration() > 0) ? 0 : state === STATE.BUFFERING ? 2 : 4; },
    get volume() { return vol; },
    set volume(v) { vol = Math.max(0, Math.min(1, v)); if (ready) player.setVolume(Math.round(vol * 100)); },
    get muted() { return ready ? player.isMuted() : false; },
    get playbackRate() { return rate; },
    // YouTube only supports a few speeds; small sync nudges are done by jumping instead.
    set playbackRate(r) { rate = 1; },
    play() {
      if (!ready) return Promise.reject(new Error("not ready"));
      player.playVideo();
      // Browsers can block playing with sound until you've tapped the page: report that.
      return new Promise((resolve, reject) => setTimeout(() => (state === STATE.PLAYING || state === STATE.BUFFERING ? resolve() : reject(new Error("blocked"))), 1200));
    },
    pause() { if (ready) player.pauseVideo(); },
    destroy() { clearInterval(timer); try { player.destroy(); } catch { /* fine */ } },
  };
  return api;
}
