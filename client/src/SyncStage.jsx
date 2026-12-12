import { useCallback, useEffect, useRef, useState } from "react";
import { socket, serverNow, clientId } from "./socket.js";
import { createYouTubePlayer, isYouTube, parseYouTube } from "./youtube.js";
import { setLevels, useLevels, useMovieLevel } from "./sound-levels.js";

/**
 * Movie sync: everyone plays their OWN copy of the movie (a file on their computer, or a link),
 * and this keeps all the players at the same moment. Only tiny "play at 1:02:03" messages
 * travel between you, so everyone gets their copy's full quality no matter how slow the upload.
 */

// Where the movie should be right now, according to the room.
export const expectedPosition = (s) =>
  s.playing ? s.position + Math.max(0, serverNow() - s.updatedAt) / 1000 : s.position;

const fmt = (t) => {
  if (!Number.isFinite(t) || t < 0) t = 0;
  const h = Math.floor(t / 3600);
  const m = Math.floor((t % 3600) / 60);
  const sec = Math.floor(t % 60).toString().padStart(2, "0");
  return h ? `${h}:${m.toString().padStart(2, "0")}:${sec}` : `${m}:${sec}`;
};

const isLocalLink = (url) => /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?\//i.test(url || "");

// ---------- Stremio ----------
// The Stremio app runs a small server on each computer (port 11470) that delivers the movie.
// A Stremio stream link points at YOUR computer's server, so for your partner we swap in theirs:
// same address after the port, served by their own Stremio.
const STREMIO = "http://127.0.0.1:11470";
const isStremioLink = (url) => /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\]):11470\//i.test(url || "");
const forMyStremio = (url) => url.replace(/^https?:\/\/(localhost|127\.0\.0\.1|\[::1\]):11470/i, STREMIO);

// Is the Stremio app running on this computer? (Chrome may ask once for permission to
// "connect to devices on your local network": that's this check, say Allow.)
async function stremioRunning() {
  try {
    await fetch(`${STREMIO}/settings`, { mode: "no-cors", cache: "no-store", targetAddressSpace: "loopback", signal: AbortSignal.timeout(4000) });
    return true;
  } catch {
    return false;
  }
}

const CANT_PLAY_STREAM = "Chrome can't play this stream's format (often MKV/HEVC). In Stremio, pick a different stream: ones marked MP4, x264 or WEB-DL usually work. Or switch to Screen share.";
const NO_SOUND_STREAM = "No sound? This stream's audio (often AC3/DTS) doesn't play in Chrome. Pick another stream in Stremio (AAC audio), or use Screen share.";

// .srt subtitles -> .vtt (the format browsers understand): mostly "," -> "." in the timestamps.
function srtToVtt(text) {
  const body = text.replace(/\r/g, "").replace(/(\d{2}:\d{2}:\d{2}),(\d{3})/g, "$1.$2");
  return body.trimStart().startsWith("WEBVTT") ? body : `WEBVTT\n\n${body}`;
}

export default function SyncStage({ sync, duck, floaters, flash, members, pick }) {
  const videoRef = useRef(null);
  const boxRef = useRef(null);
  const hlsRef = useRef(null);
  const ytRef = useRef(null); // the YouTube player, when the room is watching YouTube
  const ytMountRef = useRef(null);
  const titleRef = useRef(null);
  const syncRef = useRef(sync);
  syncRef.current = sync;

  const [local, setLocal] = useState(null); // { name, src, isFile, url? } — MY copy of the movie
  const [linkDraft, setLinkDraft] = useState("");
  const [duration, setDuration] = useState(0);
  const [current, setCurrent] = useState(0);
  const [scrub, setScrub] = useState(null); // position while dragging the seek bar
  const levels = useLevels();
  const [needsTap, setNeedsTap] = useState(false);
  const [status, setStatus] = useState("idle"); // idle | synced | syncing | waiting | paused
  const [subsUrl, setSubsUrl] = useState(null);
  const [loadError, setLoadError] = useState("");
  const waitingTimer = useRef(null);
  const iPausedForBuffering = useRef(false);

  const source = sync?.source;
  // The thing that plays: the <video>, or the YouTube player wrapped to look like one.
  const player = () => (local?.youtube ? ytRef.current : videoRef.current);

  // ---------- Loading my copy ----------
  const loadFile = (file) => {
    if (!file) return;
    setLoadError("");
    setLocal({ name: file.name, src: URL.createObjectURL(file), isFile: true });
  };

  const [stremio, setStremio] = useState(null); // null = not checked, true/false = running?
  const loadLink = async (url, name) => {
    let u = (url || "").trim();
    if (!/^https?:\/\//i.test(u)) return setLoadError("That doesn't look like a video link (it should start with http).");
    setLoadError("");
    const yt = parseYouTube(u);
    if (yt) {
      titleRef.current = name || null;
      return setLocal({ name: name || "YouTube video", src: null, isFile: false, url: yt.url, youtube: yt });
    }
    if (isStremioLink(u)) {
      u = forMyStremio(u);
      const ok = await stremioRunning();
      setStremio(ok);
      if (!ok) return setLoadError("Stremio isn't running on this computer. Open the Stremio app (it can stay minimised), then try again. If Chrome asked to connect to devices on your network, choose Allow.");
    }
    const fallback = decodeURIComponent(u.split(/[?#]/)[0].split("/").filter(Boolean).pop() || "Video link");
    const pretty = /^\d+$/.test(fallback) || /^[a-f0-9]{32,}$/i.test(fallback) ? "Stremio movie" : fallback;
    setLocal({ name: name || pretty, src: u, isFile: false, url: u, stremio: isStremioLink(u) });
  };

  // The room is watching YouTube: nothing to choose, just open the same video.
  useEffect(() => {
    if (source?.url && !local && source.byId !== clientId && isYouTube(source.url)) loadLink(source.url, source.name);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [source?.url]);

  // When the room's movie is cleared ("New movie"), drop my copy too.
  useEffect(() => {
    if (!source && local) {
      setLocal(null);
      setSubsUrl(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [source]);

  // Attach my copy to the <video>. Streaming playlists (.m3u8) need hls.js in most browsers.
  useEffect(() => {
    const v = videoRef.current;
    if (!v || !local) return;
    let cancelled = false;
    hlsRef.current?.destroy();
    hlsRef.current = null;
    if (local.youtube) {
      v.removeAttribute("src");
      createYouTubePlayer(ytMountRef.current, local.youtube, {
        loadedmetadata: () => { if (!cancelled) onLoadedMetadataRef.current(); },
        waiting: () => onWaitingRef.current(),
        canplay: () => onCanPlayRef.current(),
        timeupdate: () => setCurrent(ytRef.current?.currentTime || 0),
        title: (t) => { titleRef.current = t; },
        error: (msg) => setLoadError(msg),
      }).then((p) => {
        if (cancelled) return p.destroy();
        ytRef.current = p;
      }).catch((e) => { if (!cancelled && e?.message) setLoadError(e.message); });
      return () => {
        cancelled = true;
        ytRef.current?.destroy();
        ytRef.current = null;
      };
    }
    const isHls = /\.m3u8(\?|$)/i.test(local.src);
    if (isHls && !v.canPlayType("application/vnd.apple.mpegurl")) {
      import("hls.js").then(({ default: Hls }) => {
        if (cancelled) return;
        if (!Hls.isSupported()) return setLoadError("This browser can't play streaming (.m3u8) links.");
        const hls = new Hls();
        hls.loadSource(local.src);
        hls.attachMedia(v);
        hls.on(Hls.Events.ERROR, (_, d) => { if (d.fatal) setLoadError("The stream link stopped working."); });
        hlsRef.current = hls;
      });
    } else {
      v.src = local.src;
    }
    return () => {
      cancelled = true;
      if (local.isFile) URL.revokeObjectURL(local.src);
    };
  }, [local]);

  useEffect(() => () => hlsRef.current?.destroy(), []);

  // ---------- Following the room ----------
  // hard = a new instruction from the room (seek if we're off by more than a blink).
  // Otherwise it's the 1-second check: small drift is fixed by playing 5% faster/slower,
  // which nobody notices; big drift (>1s) is fixed by jumping.
  const align = useCallback((hard) => {
    const v = player();
    const s = syncRef.current;
    if (!v || !local || !s?.source || v.readyState < 1) return;
    const target = Math.min(expectedPosition(s), (v.duration || Infinity) - 0.25);
    const diff = v.currentTime - target;

    if (!s.playing) {
      if (!v.paused) v.pause();
      v.playbackRate = 1;
      if (Math.abs(diff) > 0.25) v.currentTime = target;
      setStatus(s.reason === "buffering" && s.byId !== clientId ? "waiting" : "paused");
      return;
    }
    if (Math.abs(diff) > (hard ? 0.4 : v.isYouTube ? 0.7 : 1)) {
      v.currentTime = target;
      v.playbackRate = 1;
      setStatus("syncing");
    } else if (Math.abs(diff) > 0.15 && !v.isYouTube) { // YouTube can't do tiny speed nudges
      v.playbackRate = diff > 0 ? 0.95 : 1.05;
      setStatus("syncing");
    } else {
      v.playbackRate = 1;
      setStatus("synced");
    }
    if (v.paused) v.play().then(() => setNeedsTap(false)).catch(() => setNeedsTap(true));
  }, [local]);

  useEffect(() => { align(true); }, [sync?.updatedAt, sync?.playing, sync?.position, align]);
  useEffect(() => {
    const t = setInterval(() => align(false), 1000);
    return () => clearInterval(t);
  }, [align]);

  // ---------- Things the <video> tells us ----------
  const onLoadedMetadata = () => {
    const v = player();
    if (!v) return;
    setDuration(v.duration || 0);
    // First person to load a movie makes it the room's movie.
    const s = syncRef.current;
    if (!s?.source) {
      socket.emit("sync-source", { name: (local.youtube && titleRef.current) || local.name, duration: v.duration, url: local.url || null });
    } else if (!s.source.duration && v.duration) {
      socket.emit("sync-duration", { duration: v.duration });
    }
    align(true);
  };

  const onError = () => {
    setLoadError(local?.isFile
      ? "Your browser can't play this file. MP4 files work best; some MKV files have sound or video the browser can't decode. Screen share still works for those."
      : local?.stremio ? CANT_PLAY_STREAM
      : "That link didn't load. It must point straight at a video file or stream, not a web page.");
  };

  // A stream can have picture but audio Chrome can't decode: notice that and say what to do.
  useEffect(() => {
    if (!local || local.youtube) return;
    const t = setInterval(() => {
      const v = videoRef.current;
      if (!v || v.paused || v.currentTime < 6 || typeof v.webkitAudioDecodedByteCount !== "number") return;
      if (v.webkitAudioDecodedByteCount === 0 && !v.muted) setLoadError(local.stremio || !local.isFile ? NO_SOUND_STREAM : "No sound? This file's audio format doesn't play in Chrome. Screen share still works for it.");
      clearInterval(t);
    }, 2000);
    return () => clearInterval(t);
  }, [local]);

  // If MY player stalls for more than 1.5s, pause everyone until I've caught up.
  const onWaiting = () => {
    clearTimeout(waitingTimer.current);
    waitingTimer.current = setTimeout(() => {
      const v = player();
      if (syncRef.current?.playing && v && v.readyState < 3) {
        iPausedForBuffering.current = true;
        socket.emit("sync-action", { action: "pause", position: v.currentTime, reason: "buffering" });
      }
    }, 1500);
  };
  const onCanPlay = () => {
    clearTimeout(waitingTimer.current);
    const s = syncRef.current;
    if (iPausedForBuffering.current && s && !s.playing && s.reason === "buffering" && s.byId === clientId) {
      iPausedForBuffering.current = false;
      socket.emit("sync-action", { action: "play", position: player()?.currentTime || 0 });
    }
  };

  const onLoadedMetadataRef = useRef(onLoadedMetadata);
  onLoadedMetadataRef.current = onLoadedMetadata;
  const onWaitingRef = useRef(onWaiting);
  onWaitingRef.current = onWaiting;
  const onCanPlayRef = useRef(onCanPlay);
  onCanPlayRef.current = onCanPlay;

  // ---------- My controls (these are the only things that send to the room) ----------
  const togglePlay = () => {
    const v = player();
    if (!v || !source) return;
    const playing = syncRef.current.playing;
    socket.emit("sync-action", { action: playing ? "pause" : "play", position: v.currentTime });
    // Respond instantly here; the room confirms a moment later.
    if (playing) v.pause();
    else v.play().catch(() => setNeedsTap(true));
  };
  const seekTo = (t) => {
    const v = player();
    if (!v) return;
    const pos = Math.max(0, Math.min(t, (v.duration || t) - 0.5));
    v.currentTime = pos;
    socket.emit("sync-action", { action: "seek", position: pos });
  };

  const onKey = (e) => {
    if (e.target.tagName === "INPUT") return;
    if (e.code === "Space" || e.key === "k") { e.preventDefault(); togglePlay(); }
    if (e.key === "ArrowRight") { e.preventDefault(); seekTo((player()?.currentTime || 0) + 10); }
    if (e.key === "ArrowLeft") { e.preventDefault(); seekTo((player()?.currentTime || 0) - 10); }
    if (e.key === "f") fullscreen();
  };

  const fullscreen = () => {
    const el = boxRef.current;
    if (document.fullscreenElement) document.exitFullscreen();
    else if (el?.requestFullscreen) el.requestFullscreen();
    else videoRef.current?.webkitEnterFullscreen?.();
  };

  const loadSubs = async (file) => {
    if (!file) return;
    const text = await file.text();
    const vtt = file.name.toLowerCase().endsWith(".srt") ? srtToVtt(text) : text;
    setSubsUrl((old) => {
      if (old) URL.revokeObjectURL(old);
      return URL.createObjectURL(new Blob([vtt], { type: "text/vtt" }));
    });
    flash("Subtitles on (only for you).");
  };
  // Make sure the subtitle track is actually showing once it's attached.
  useEffect(() => {
    const tracks = videoRef.current?.textTracks;
    if (tracks?.length) tracks[0].mode = subsUrl ? "showing" : "disabled";
  }, [subsUrl]);

  // Movie volume (0–200%, same setting as the Sound panel), dipping while someone else talks.
  useMovieLevel(player, duck, `${local?.src || local?.url}|${!!ytRef.current}|${duration}`, !!local);

  // Duration mismatch = probably a different cut or a different file.
  const mismatch = source?.duration && duration && Math.abs(source.duration - duration) > 5;
  const sourceOwner = members.find((m) => m.id === source?.byId)?.name || source?.by;
  const waitingName = sync?.reason === "buffering" ? (members.find((m) => m.id === sync.byId)?.name || sync.by) : null;
  const shown = scrub ?? current;

  return (
    <div className="stage sync-stage" ref={boxRef} tabIndex={0} onKeyDown={onKey}>
      <video
        ref={videoRef}
        className={local && !local.youtube ? "on" : ""}
        playsInline
        onLoadedMetadata={onLoadedMetadata}
        onTimeUpdate={(e) => setCurrent(e.currentTarget.currentTime)}
        onWaiting={onWaiting}
        onCanPlay={onCanPlay}
        onPlaying={onCanPlay}
        onError={onError}
        onClick={togglePlay}
      >
        {subsUrl && <track kind="subtitles" src={subsUrl} srcLang="en" label="Subtitles" default />}
      </video>
      <div className={`yt-mount ${local?.youtube ? "on" : ""}`} ref={ytMountRef} />
      {local?.youtube && <div className="yt-shield" onClick={togglePlay} aria-hidden="true" />}

      {!local && (
        <div className={`stage-empty sync-pick ${pick?.backdrop ? "has-pick" : ""}`}
          style={pick?.backdrop ? { "--pick-bg": `url("${pick.backdrop}")` } : undefined}>
          <div className="curtain" aria-hidden="true" />
          <h2>
            {source ? `The room is watching “${source.name}”`
              : pick ? `Tonight: ${pick.title}${pick.year ? ` (${pick.year})` : ""}`
              : "Pick tonight's movie"}
          </h2>
          <p>
            {source
              ? `Load your own copy and you'll jump straight to where ${sourceOwner ? `${sourceOwner} is` : "they are"}${source.duration ? ` (${fmt(source.duration)} long)` : ""}.`
              : pick
                ? `Load your copy of ${pick.title}. Everyone plays their own copy in full quality, and Matinée keeps you at the same moment.`
                : "Everyone plays their own copy, so it's full HD no matter how slow the internet is. Matinée just keeps you together."}
          </p>
          <div className="pick-options">
            <label className="btn btn-primary">
              Choose a video file
              <input type="file" accept="video/*,.mkv,.mp4,.webm,.mov,.m4v" hidden onChange={(e) => loadFile(e.target.files?.[0])} />
            </label>
            <form className="link-form" onSubmit={(e) => { e.preventDefault(); loadLink(linkDraft); }}>
              <input value={linkDraft} onChange={(e) => setLinkDraft(e.target.value)} placeholder="…or paste a YouTube, video or Stremio link" />
              <button className="btn btn-ghost" type="submit">Load</button>
            </form>
            {source?.url && source.byId !== clientId && (
              isStremioLink(source.url) ? (
                <button className="btn btn-primary stremio-btn" onClick={() => loadLink(source.url, source.name)}>
                  Play it from my Stremio
                </button>
              ) : isYouTube(source.url) ? (
                <button className="btn btn-primary" onClick={() => loadLink(source.url, source.name)}>▶ Watch on YouTube together</button>
              ) : isLocalLink(source.url) ? (
                <p className="hint">{sourceOwner}'s link only works on their computer. Load your own copy instead.</p>
              ) : (
                <button className="btn btn-ghost" onClick={() => loadLink(source.url, source.name)}>Use {sourceOwner}'s link</button>
              )
            )}
          </div>
          {source?.url && isStremioLink(source.url) && source.byId !== clientId && (
            <p className="hint small">{sourceOwner} is playing it from Stremio. Open the Stremio app on your computer too, then tap the button: you'll each stream your own copy in full quality.</p>
          )}
          {!source && (
            <details className="stremio-help">
              <summary>Watching with Stremio?</summary>
              <ol>
                <li>You both open the Stremio app (it can stay minimised).</li>
                <li>One of you starts the movie in Stremio, copies the stream link (Stremio links start with <code>http://127.0.0.1:11470/</code>) and pastes it above.</li>
                <li>The other taps <b>Play it from my Stremio</b>. Each of you streams your own copy, and Matinée keeps you together.</li>
                <li>If Chrome asks to connect to devices on your network, choose Allow.</li>
                <li>Some streams won't play in a browser (MKV/HEVC, or AC3/DTS sound). Matinée will tell you; pick an MP4 / x264 / WEB-DL stream instead.</li>
              </ol>
            </details>
          )}
          {stremio === false && <p className="hint small">Stremio not found on this computer.</p>}
          {loadError && <p className="error-text">{loadError}</p>}
        </div>
      )}

      {local && (
        <>
          <div className="stage-overlay">
            <span className={`sync-pill ${status}`}>
              {status === "waiting" ? `Waiting for ${waitingName || "someone"}…`
                : status === "synced" ? "● In sync"
                : status === "syncing" ? "Catching up…"
                : status === "paused" ? "Paused" : "Loading…"}
            </span>
            {mismatch && <span className="warn-pill" title="Your copy's length is different from the room's movie">Different length: {fmt(duration)} vs {fmt(source.duration)}</span>}
            <div className="stage-tools">
              {!local.youtube && <label className="icon-btn" title="Add subtitles (.srt or .vtt) — just for you">
                CC
                <input type="file" accept=".srt,.vtt" hidden onChange={(e) => loadSubs(e.target.files?.[0])} />
              </label>}
              <button className="icon-btn" onClick={fullscreen} aria-label="Fullscreen">⛶</button>
            </div>
          </div>

          <div className="player-bar">
            <button className="play-btn" onClick={togglePlay} aria-label={sync?.playing ? "Pause for everyone" : "Play for everyone"}>
              {sync?.playing ? "❚❚" : "▶"}
            </button>
            <span className="time">{fmt(shown)}</span>
            <input
              className="seek" type="range" min="0" max={duration || 0} step="0.1" value={Math.min(shown, duration || 0)}
              onChange={(e) => setScrub(Number(e.target.value))}
              onPointerUp={(e) => { seekTo(Number(e.currentTarget.value)); setScrub(null); }}
              onKeyUp={(e) => { seekTo(Number(e.currentTarget.value)); setScrub(null); }}
              aria-label="Seek for everyone"
              style={{ "--pct": `${duration ? (Math.min(shown, duration) / duration) * 100 : 0}%` }}
            />
            <span className="time">{fmt(duration)}</span>
            <input className="volume" type="range" min="0" max="2" step="0.05" value={levels.movie}
              onChange={(e) => setLevels({ movie: Number(e.target.value) })} aria-label="Volume (just for you)"
              title={`Volume ${Math.round(levels.movie * 100)}% (just for you)`} />
          </div>

          {loadError && <p className="sync-error">{loadError}</p>}
        </>
      )}

      {needsTap && local && sync?.playing && (
        <button className="tap-to-watch" onClick={() => player()?.play().then(() => setNeedsTap(false)).catch(() => {})}>
          <span>▶</span> Tap to join the movie
        </button>
      )}

      <div className="floaters" aria-hidden="true">
        {floaters.map((f) => (
          <span key={f.id} className="floater" style={{ left: `${f.left}%` }}>{f.emoji}</span>
        ))}
      </div>
    </div>
  );
}

// Used after a server restart: what we last knew, so the room can be put back.
export function syncSnapshot(sync) {
  if (!sync?.source) return null;
  return { source: sync.source, playing: sync.playing, position: expectedPosition(sync) };
}
