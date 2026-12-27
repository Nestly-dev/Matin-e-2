import { useEffect, useRef, useState } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import { socket, clientId } from "../socket.js";
import { useScreenShare, QUALITY } from "../useScreenShare.js";
import { useVoice } from "../useVoice.js";
import { useCamera } from "../useCamera.js";
import { setLevels, useLevels, useMovieLevel } from "../sound-levels.js";
import SoundPanel from "../components/SoundPanel.jsx";
import { isYouTube } from "../youtube.js";
import { isPhone } from "../install.js";
import VideoBubbles from "../components/VideoBubbles.jsx";
import { GameBoard, GamePicker } from "../components/Games.jsx";
import SyncStage, { syncSnapshot } from "../SyncStage.jsx";
import { rememberRoom } from "../catalog.js";
import { playChime } from "../sound.js";
import ChatPanel from "../components/ChatPanel.jsx";
import { FloatingChat, pipSupported, usePictureInPicture } from "../components/FloatingChat.jsx";

const EMOJIS = ["😂", "😱", "😭", "❤️", "🔥", "🍿"];
// Phones and tablets can't share their screen from a browser (Android's says it can, then refuses).
const canShare = typeof navigator !== "undefined" && !!navigator.mediaDevices?.getDisplayMedia && !isPhone;

export default function Room() {
  const { roomId } = useParams();
  const [name, setName] = useState(() => localStorage.getItem("matinee-name") || "");
  const [nameDraft, setNameDraft] = useState("");
  const [joined, setJoined] = useState(false);
  const [selfId, setSelfId] = useState(null);
  const [members, setMembers] = useState([]);
  const [sharerId, setSharerId] = useState(null);
  const [messages, setMessages] = useState([]);
  const [draft, setDraft] = useState("");
  const [replyTo, setReplyTo] = useState(null); // the message being replied to, if any
  const pip = usePictureInPicture(); // the floating mini chat window
  // Chat sound on/off, remembered on this device. On by default.
  const [chatSound, setChatSound] = useState(() => {
    try { return localStorage.getItem("matinee-chat-sound") !== "off"; } catch { return true; }
  });
  const chatSoundRef = useRef(chatSound);
  chatSoundRef.current = chatSound;
  const lastChime = useRef(0);
  const hiddenUnread = useRef(0);
  useEffect(() => {
    const onVisible = () => {
      if (!document.hidden && hiddenUnread.current) {
        hiddenUnread.current = 0;
        document.title = "Matinée — watch together";
      }
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, []);
  const toggleChatSound = () => {
    const next = !chatSound;
    setChatSound(next);
    try { localStorage.setItem("matinee-chat-sound", next ? "on" : "off"); } catch { /* fine */ }
    if (next) playChime("message"); // a sample, so you know what it sounds like
  };
  const [floaters, setFloaters] = useState([]);
  const [toast, setToast] = useState("");
  const [chatOpen, setChatOpen] = useState(true);
  const [unread, setUnread] = useState(0);
  const [joinError, setJoinError] = useState("");
  const [offline, setOffline] = useState(false); // our own connection to the server dropped
  const [mode, setMode] = useState("share"); // "share" = screen share, "sync" = movie sync
  const [sync, setSync] = useState(null);
  const [pick, setPick] = useState(null); // "tonight's pick" if the room was opened from a movie
  const lastSync = useRef(null); // last known movie-sync state, to restore after a server restart
  const [params, setParams] = useSearchParams();
  const [game, setGame] = useState(null); // the mini game on in this room, if any
  const [gamePicker, setGamePicker] = useState(() => params.has("games"));
  const [gameHidden, setGameHidden] = useState(false);
  const [soundOpen, setSoundOpen] = useState(false);

  // Keep the screen awake while you're in a room (phones would otherwise dim mid-movie).
  useEffect(() => {
    if (!("wakeLock" in navigator)) return;
    let lock = null;
    let gone = false;
    const take = () => {
      if (gone || document.visibilityState !== "visible") return;
      navigator.wakeLock.request("screen").then((l) => { if (gone) l.release(); else lock = l; }).catch(() => {});
    };
    take();
    document.addEventListener("visibilitychange", take); // the lock drops when you leave the app; take it back
    return () => { gone = true; document.removeEventListener("visibilitychange", take); lock?.release().catch(() => {}); };
  }, []);

  const { isSharer, localStream, remoteStream, connState, hasAudio, quality, setQuality, stats, startShare, stopShare, reconnect, reconcile } =
    useScreenShare({ selfId, sharerId });
  const reconcileRef = useRef(reconcile);
  reconcileRef.current = reconcile;

  const voice = useVoice({ selfId, members });
  const voiceRef = useRef(voice);
  voiceRef.current = voice;
  const cam = useCamera({ selfId, members });

  // ----- Join the room once we have a name -----
  useEffect(() => {
    if (!name) return;
    socket.connect();
    const join = () =>
      // Runs on the first connect AND after every reconnect, with the same clientId,
      // so the server knows it's the same person and nothing gets reset.
      socket.emit("join-room", { roomId, name, clientId, mic: voiceRef.current.getMicOn() }, (res) => {
        if (res?.error) return setJoinError(res.error);
        setOffline(false);
        setSelfId(res.self);
        setMembers(res.state.members);
        setSharerId(res.state.sharerId);
        setMode(res.state.mode);
        setSync(res.state.sync);
        setPick(res.state.pick || null);
        setGame(res.game || null);
        // Recent chat from the server, merged with what we already have (no duplicates).
        if (res.history?.length) {
          setMessages((prev) => {
            const seen = new Set(prev.map((m) => m.id));
            const add = res.history.filter((m) => !seen.has(m.id)).map((m) => ({ kind: "chat", ...m }));
            return add.length ? [...add, ...prev].sort((a, b) => (a.at || 0) - (b.at || 0)).slice(-200) : prev;
          });
        }
        rememberRoom(roomId, res.state.pick);
        setJoined(true);
        reconcileRef.current(res.state.sharerId);
        // Server forgot the movie (it restarted) but we still know it: put it back.
        if (!res.state.sync?.source && lastSync.current?.source) {
          socket.emit("sync-restore", syncSnapshot(lastSync.current));
        }
      });
    socket.on("connect", join);
    if (socket.connected) join();
    const onDisconnect = () => setOffline(true);
    const onReplaced = () => setJoinError("This room is open in another tab, so this one was paused.");
    socket.on("disconnect", onDisconnect);
    socket.on("replaced", onReplaced);

    const onState = (s) => {
      setMembers(s.members);
      setSharerId(s.sharerId);
      setMode(s.mode);
      setSync(s.sync);
      setPick(s.pick || null);
    };
    // A small heads-up when someone else controls the movie.
    const onSyncEvent = (e) => {
      if (e.byId === clientId) return;
      const at = Number.isFinite(e.position) ? ` at ${fmtTime(e.position)}` : "";
      const text = {
        play: `${e.by} pressed play${at}`,
        pause: e.reason === "buffering" ? `Waiting for ${e.by} to catch up…` : `${e.by} paused${at}`,
        seek: `${e.by} jumped to ${fmtTime(e.position)}`,
        source: `${e.by} picked “${e.name}”. Load your copy to watch.`,
        cleared: `${e.by} is choosing a new movie`,
      }[e.action];
      if (text) flashRef.current(text);
    };
    socket.on("sync-event", onSyncEvent);
    const onChat = (m) => {
      setMessages((prev) => [...prev.slice(-199), { kind: "chat", ...m }]);
      if (m.from === clientId) return; // no sound for my own messages
      // Chime for other people's messages, at most once every 1.5s if a burst comes in.
      const now = Date.now();
      if (chatSoundRef.current && now - lastChime.current > 1500) {
        lastChime.current = now;
        playChime(m.reply?.from === clientId ? "reply" : "message");
      }
      // In another tab (e.g. watching in Stremio)? Show the count in this tab's title.
      if (document.hidden) {
        hiddenUnread.current += 1;
        document.title = `(${hiddenUnread.current}) Matinée`;
      }
    };
    const onSystem = (m) => setMessages((prev) => [...prev.slice(-199), { kind: "system", id: `${Date.now()}${Math.random()}`, ...m }]);
    const onReaction = ({ emoji }) => {
      const id = `${Date.now()}${Math.random()}`;
      setFloaters((f) => [...f, { id, emoji, left: 10 + Math.random() * 80 }]);
      setTimeout(() => setFloaters((f) => f.filter((x) => x.id !== id)), 2600);
    };

    const onGame = (g) => {
      setGame(g);
      if (g) setGameHidden(false);
    };
    socket.on("game-state", onGame);
    socket.on("room-state", onState);
    socket.on("chat", onChat);
    socket.on("system", onSystem);
    socket.on("reaction", onReaction);
    return () => {
      socket.off("connect", join);
      socket.off("disconnect", onDisconnect);
      socket.off("replaced", onReplaced);
      socket.off("room-state", onState);
      socket.off("game-state", onGame);
      socket.off("sync-event", onSyncEvent);
      socket.off("chat", onChat);
      socket.off("system", onSystem);
      socket.off("reaction", onReaction);
      socket.disconnect();
    };
  }, [name, roomId]);

  // Count unread messages while the chat is closed.
  const lastCount = useRef(0);
  useEffect(() => {
    const newOnes = messages.length - lastCount.current;
    lastCount.current = messages.length;
    if (!chatOpen && newOnes > 0) setUnread((u) => u + newOnes);
  }, [messages, chatOpen]);

  // The hide-timer lives in a ref so a newer notice cancels the older notice's timer
  // (otherwise the old timer could wipe out the new notice early).
  const toastTimer = useRef(null);
  const flash = (t) => {
    setToast(t);
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(""), 2800);
  };
  const flashRef = useRef(flash);
  flashRef.current = flash;

  // Remember the latest movie-sync state (used to restore it after a server restart).
  useEffect(() => {
    if (sync?.source) lastSync.current = sync;
    else if (sync) lastSync.current = null;
  }, [sync]);

  // Screen sharing and movie sync don't run together: switching to sync ends my share.
  useEffect(() => {
    if (mode === "sync" && localStream) stopShare();
  }, [mode, localStream, stopShare]);

  const switchMode = (m) => socket.emit("set-mode", { mode: m });

  const copyLink = async () => {
    const link = window.location.href;
    try {
      if (navigator.share && /Mobi/i.test(navigator.userAgent)) {
        await navigator.share({ title: "Watch with me on Matinée", url: link });
      } else {
        await navigator.clipboard.writeText(link);
        flash("Invite link copied. Send it over!");
      }
    } catch {
      /* user cancelled share sheet */
    }
  };

  const onShare = async (source) => {
    try {
      const { hasAudio, surface } = await startShare({ source: source === "app" ? "app" : "tab" });
      if (!hasAudio) {
        flash(surface === "browser"
          ? "No sound captured. Stop, then share again with “Also share tab audio” on."
          : "No sound captured. Stop, share again and turn on “Also share system audio”. Don't see it? Update Chrome, or use Stremio Web in a tab.");
      }
    } catch (e) {
      if (e?.name !== "NotAllowedError") flash(e.message || "Couldn't start sharing.");
    }
  };

  const onMic = async () => {
    const res = await voice.toggleMic();
    if (res?.firstTime) flash("Mic on. Tip: wear headphones so the movie doesn't echo back to them.");
  };
  useEffect(() => {
    if (cam.camError) flash(cam.camError);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cam.camError]);
  useEffect(() => {
    if (voice.micError) flash(voice.micError);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [voice.micError]);

  const sendChat = () => {
    if (!draft.trim()) return;
    socket.emit("chat", { text: draft, replyTo: replyTo?.id || null });
    setReplyTo(null);
    setDraft("");
  };

  // Pop the mini chat out on its own when you switch to another tab or app. Chrome only allows
  // this while your mic is on or the room is playing sound; otherwise use the "Pop out" button.
  useEffect(() => {
    if (!pipSupported || !("mediaSession" in navigator)) return;
    try { navigator.mediaSession.setActionHandler("enterpictureinpicture", () => { pip.open(); }); } catch { /* not supported */ }
    return () => {
      try { navigator.mediaSession.setActionHandler("enterpictureinpicture", null); } catch { /* fine */ }
    };
  }, [pip.open]);

  // ----- Name gate -----
  if (!name) {
    return (
      <div className="gate">
        <form
          className="gate-card"
          onSubmit={(e) => {
            e.preventDefault();
            const n = nameDraft.trim();
            if (!n) return;
            localStorage.setItem("matinee-name", n);
            setName(n);
          }}
        >
          <span className="logo">Matinée<span className="logo-dot">●</span></span>
          <h2>You're invited to a screening</h2>
          <p>Room <code>{roomId}</code>. What should we call you?</p>
          <input autoFocus value={nameDraft} onChange={(e) => setNameDraft(e.target.value)} placeholder="Your name" maxLength={24} />
          <button className="btn btn-primary btn-lg" type="submit">Take my seat</button>
        </form>
      </div>
    );
  }

  if (joinError) {
    return (
      <div className="gate">
        <div className="gate-card">
          <h2>Can't get in</h2>
          <p>{joinError}</p>
          <Link className="btn btn-ghost" to="/">Back home</Link>
        </div>
      </div>
    );
  }

  const sharer = members.find((m) => m.id === sharerId);
  // One line for the floating window: what's on screen right now.
  const miniStatus = mode === "sync"
    ? (sync?.source ? (sync.playing ? "▶ Playing" : "❚❚ Paused") : "Choosing a movie")
    : (sharerId ? (sharerId === selfId ? "● You're sharing" : `● Live from ${sharer?.name || "someone"}`) : "Nothing shared yet");
  const someoneElseSharing = sharerId && !isSharer;

  return (
    <div className={`room ${chatOpen ? "" : "chat-closed"}`}>
      <header className="room-top">
        <Link to="/" className="logo small">Matinée<span className="logo-dot">●</span></Link>
        <div className="room-code" title="Room code">
          <span className="label">Room</span> {roomId}
        </div>
        {pick && (
          <span className="pick-chip" title={`Tonight's pick: ${pick.title}`}>
            {pick.poster && <img src={pick.poster} alt="" />}
            <span>Tonight</span> <b>{pick.title}</b>
          </span>
        )}
        {offline && <span className="reconnecting">Reconnecting…</span>}
        {game && gameHidden && (
          <button className="btn btn-ghost btn-sm game-back" onClick={() => setGameHidden(false)}>🎲 Back to the game</button>
        )}
        {voice.needsUnlock && (
          <button className="btn btn-ghost btn-sm unlock" onClick={voice.unlock}>🔊 Tap to hear voices</button>
        )}
        <div className="avatars">
          {members.map((m) => (
            <span key={m.id}
              className={`avatar ${m.online === false ? "away" : ""} ${voice.speaking[m.id] ? "speaking" : ""}`}
              style={{ "--c": m.color }}
              title={`${m.name}${m.id === selfId ? " (you)" : ""}${m.online === false ? " · reconnecting…" : ""}${m.mic ? " · mic on" : " · muted"}`}>
              {m.name[0]?.toUpperCase()}
              {m.id === sharerId && <i className="avatar-live" />}
              {m.mic && <i className="avatar-mic" aria-hidden="true">🎙</i>}
              {m.cam && <i className="avatar-cam" aria-hidden="true">📷</i>}
            </span>
          ))}
        </div>
        <button className="btn btn-primary btn-sm" onClick={copyLink}>Invite</button>
        <button className="btn btn-ghost btn-sm chat-toggle" onClick={() => { setChatOpen((o) => !o); setUnread(0); }}>
          Chat{unread > 0 && !chatOpen && <span className="badge">{unread}</span>}
        </button>
      </header>

      <main className="stage-wrap">
        <div className="stage-area">
        {mode === "sync" ? (
          <SyncStage sync={sync} duck={voice.othersSpeaking} floaters={floaters} flash={flash} members={members} pick={pick} />
        ) : (
        <Stage
          isSharer={isSharer}
          localStream={localStream}
          remoteStream={remoteStream}
          connState={connState}
          sharerName={sharer?.name}
          someoneElseSharing={someoneElseSharing}
          hasAudio={hasAudio}
          onShare={onShare}
          onReconnect={reconnect}
          floaters={floaters}
          stats={stats}
          joined={joined}
          alone={members.length <= 1}
          onInvite={copyLink}
          duck={voice.othersSpeaking}
        />
        )}

        <VideoBubbles members={members} selfId={selfId} localStream={cam.localStream} streams={cam.streams} speaking={voice.speaking} />

        {game && !gameHidden && (
          <GameBoard game={game} selfId={selfId} members={members} onMinimize={() => setGameHidden(true)} />
        )}
        {!game && gamePicker && (
          <GamePicker alone={members.filter((m) => m.online !== false).length < 2} flash={flash}
            onClose={() => { setGamePicker(false); if (params.has("games")) setParams({}, { replace: true }); }} />
        )}
        </div>

        <div className="controls">
          <button className={`btn mic-btn ${voice.micOn ? "on" : ""}`} onClick={onMic}
            aria-pressed={voice.micOn} title={voice.micOn ? "Mute your mic" : "Talk to the room"}>
            <MicIcon off={!voice.micOn} />
            <span className="lbl">{voice.micOn ? (voice.speaking[selfId] ? "Talking…" : "Mic on") : "Mic off"}</span>
          </button>
          <button className={`btn mic-btn ${cam.camOn ? "on" : ""}`} onClick={cam.toggleCam}
            aria-pressed={cam.camOn} title={cam.camOn ? "Turn your camera off" : "Show your face in a bubble"}>
            <CamIcon off={!cam.camOn} />
            <span className="lbl">{cam.camOn ? "Camera on" : "Camera"}</span>
          </button>
          <button className={`btn btn-ghost games-btn ${game ? "on" : ""}`}
            onClick={() => (game ? setGameHidden((h) => !h) : setGamePicker(true))}
            title="Mini games for the two of you"><span aria-hidden="true">🎲</span> <span className="lbl">{game ? (gameHidden ? "Show game" : "Hide game") : "Games"}</span></button>
          <div className="sound-wrap">
            <button className={`btn btn-ghost sound-btn ${soundOpen ? "on" : ""}`} onClick={() => setSoundOpen((o) => !o)}
              aria-expanded={soundOpen} title="Volume of the movie and of each person">
              <SpeakerIcon /> <span className="lbl">Sound</span>
            </button>
            {soundOpen && (
              <SoundPanel members={members} selfId={selfId} onClose={() => setSoundOpen(false)}
                youtube={mode === "sync" && isYouTube(sync?.source?.url)} />
            )}
          </div>
          <div className="mode-switch" role="radiogroup" aria-label="How to watch">
            <button role="radio" aria-checked={mode === "share"} className={mode === "share" ? "active" : ""}
              onClick={() => switchMode("share")} title="Share any tab: YouTube, websites, anything"><span className="long">Screen share</span><span className="short">Screen</span></button>
            <button role="radio" aria-checked={mode === "sync"} className={mode === "sync" ? "active" : ""}
              onClick={() => switchMode("sync")} title="Everyone plays their own copy in full quality"><span className="long">Movie sync</span><span className="short">Sync</span></button>
          </div>
          {mode === "sync" ? (
            sync?.source && (
              <button className="btn btn-ghost" onClick={() => socket.emit("sync-source", null)}
                title="Clear the current movie so someone can pick another">New movie</button>
            )
          ) : isSharer ? (
            <>
              <button className="btn btn-danger" onClick={stopShare}>■ Stop sharing</button>
              <div className="quality" role="radiogroup" aria-label="Stream quality">
                {Object.entries(QUALITY).map(([key, q]) => (
                  <button key={key} role="radio" aria-checked={quality === key}
                    className={quality === key ? "active" : ""} onClick={() => setQuality(key)}>
                    {q.label}
                  </button>
                ))}
              </div>
            </>
          ) : (
            canShare && (
              <button className="btn btn-primary" onClick={onShare} disabled={!!someoneElseSharing}>
                ▶ Share a tab
              </button>
            )
          )}
          <div className="reactions">
            {EMOJIS.map((e) => (
              <button key={e} className="emoji-btn" onClick={() => socket.emit("reaction", { emoji: e })} aria-label={`React ${e}`}>
                {e}
              </button>
            ))}
          </div>
        </div>
      </main>

      <ChatPanel hidden={!chatOpen} messages={messages} selfId={selfId} peopleCount={members.length}
          chatSound={chatSound} onToggleSound={toggleChatSound} replyTo={replyTo} setReplyTo={setReplyTo}
          draft={draft} setDraft={setDraft} onSend={sendChat}
          headExtra={pipSupported && (
            <button type="button" className="sound-toggle popout" onClick={() => (pip.pipWindow ? pip.close() : pip.open())}
              title={pip.pipWindow ? "Close the floating chat" : "Pop the chat out into a small window that stays on top"}
              aria-label={pip.pipWindow ? "Close floating chat" : "Pop out chat"} aria-pressed={!!pip.pipWindow}>
              <PopOutIcon />
            </button>
          )} />

      <FloatingChat
        pipWindow={pip.pipWindow}
        status={miniStatus}
        members={members}
        speaking={voice.speaking}
        selfId={selfId}
        emojis={EMOJIS}
        onReact={(e) => socket.emit("reaction", { emoji: e })}
        mic={{ on: voice.micOn, toggle: onMic }}
        floaters={floaters}
        chat={<ChatPanel className="chat mini-chat" messages={messages} selfId={selfId} peopleCount={members.length}
          chatSound={chatSound} onToggleSound={toggleChatSound} replyTo={replyTo} setReplyTo={setReplyTo}
          draft={draft} setDraft={setDraft} onSend={sendChat} />}
      />

      {toast && <div className="toast">{toast}</div>}
    </div>
  );
}

function fmtTime(t) {
  t = Math.max(0, Math.floor(t || 0));
  const h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), s = String(t % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${s}` : `${m}:${s}`;
}

function PopOutIcon() {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="3" y="5" width="14" height="14" rx="2" />
      <path d="M13 3h8v8M21 3l-9 9" />
    </svg>
  );
}

function SpeakerIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M11 5L6 9H2v6h4l5 4V5z" />
      <path d="M15.5 8.5a5 5 0 0 1 0 7M19 5a10 10 0 0 1 0 14" />
    </svg>
  );
}

function CamIcon({ off }) {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="2" y="6" width="14" height="12" rx="2" />
      <path d="M16 10l6-3v10l-6-3" />
      {off && <path d="M3 3l18 18" />}
    </svg>
  );
}

function MicIcon({ off }) {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="9" y="2" width="6" height="12" rx="3" />
      <path d="M5 11a7 7 0 0 0 14 0M12 18v4" />
      {off && <path d="M3 3l18 18" />}
    </svg>
  );
}

function StatsPill({ stats, isSharer }) {
  if (!stats || !stats.width) return null;
  const h = stats.height;
  const p = h >= 1000 ? "1080p" : h >= 700 ? "720p" : h >= 530 ? "540p" : h >= 470 ? "480p" : h >= 350 ? "360p" : `${h}p`;
  const reason = { cpu: "computer is busy", bandwidth: "connection is slow" }[stats.limitedBy];
  return (
    <span className="stats-pill" title={`${stats.width}×${stats.height} · ${stats.codec}${stats.rttMs != null ? ` · ${stats.rttMs} ms delay` : ""}`}>
      {isSharer ? "Sending " : ""}{isSharer && stats.auto ? "Auto " : ""}{p} · {stats.fps} fps · {stats.mbps.toFixed(1)} Mbps
      {isSharer && stats.uploadMbps != null && <> · upload ≈ {stats.uploadMbps.toFixed(1)} Mbps</>}
      {isSharer && reason && <em> · lowered: {reason}</em>}
      {stats.relayed && <span className="via-relay" title="Your networks couldn't connect directly, so the video goes through the relay server"> · via relay</span>}
    </span>
  );
}

function Stage({ isSharer, localStream, remoteStream, connState, sharerName, someoneElseSharing, hasAudio,
  onShare, onReconnect, floaters, stats, joined, alone, onInvite, duck }) {
  const [shareHelp, setShareHelp] = useState("tab"); // which how-to the empty stage shows
  const videoRef = useRef(null);
  const boxRef = useRef(null);
  const [needsTap, setNeedsTap] = useState(false);
  const levels = useLevels();

  const stream = isSharer ? localStream : remoteStream;

  useEffect(() => {
    const v = videoRef.current;
    if (!v) return;
    v.srcObject = stream || null;
    if (!stream) return;
    // The sharer's preview is muted so they don't hear the movie twice.
    v.muted = isSharer;
    v.play().then(() => setNeedsTap(false)).catch(() => setNeedsTap(true)); // browsers block sound until a tap
  }, [stream, isSharer]);

  // Movie volume (0–200%, from the Sound panel), dipping while someone else talks.
  // The sharer's own preview stays muted so they don't hear the movie twice.
  useMovieLevel(() => videoRef.current, duck, stream, !isSharer && !!stream);

  const fullscreen = () => {
    const el = boxRef.current;
    if (document.fullscreenElement) document.exitFullscreen();
    else if (el?.requestFullscreen) el.requestFullscreen();
    else videoRef.current?.webkitEnterFullscreen?.(); // iPhone
  };

  return (
    <div className="stage" ref={boxRef}>
      <video ref={videoRef} playsInline className={stream ? "on" : ""} />

      {!stream && (
        <div className="stage-empty">
          {someoneElseSharing ? (
            <>
              <div className="spinner" />
              <h2>Connecting to {sharerName}'s screen…</h2>
              {connState === "failed" && (
                <>
                  <p>The connection didn't go through. This can happen on strict networks.</p>
                  <button className="btn btn-ghost" onClick={onReconnect}>Try again</button>
                </>
              )}
            </>
          ) : (
            <>
              <div className="curtain" aria-hidden="true" />
              <h2>{!joined ? "Finding your seat…" : alone ? "The house is empty. For now." : "The screen is dark"}</h2>
              <p>
                {alone
                  ? (canShare ? "Send the invite link to your person. When they arrive, one of you shares a movie tab." : "Send the invite link to your person. Then pick a YouTube video or a movie in Movie sync, or wait for them to share their screen.")
                  : canShare ? "Open your movie in a Chrome tab (Stremio Web works great), then share it here."
                  : "When someone shares their screen from a computer, it plays right here. Or switch to Movie sync to watch YouTube or a video together."}
              </p>
              <div className="stage-actions">
                {alone && <button className="btn btn-ghost" onClick={onInvite}>Copy invite link</button>}
                {canShare ? (
                  <>
                    <button className="btn btn-primary" onClick={() => { setShareHelp("tab"); onShare("tab"); }}>▶ Share a tab</button>
                    <button className="btn btn-ghost" onClick={() => { setShareHelp("app"); onShare("app"); }}
                      title="For the Stremio desktop app or any other app">Share an app</button>
                  </>
                ) : (
                  <p className="hint">Sharing a screen needs a computer. You can watch it here.</p>
                )}
              </div>
              {canShare && (
                <div className="share-help">
                  <div className="seg small" role="tablist" aria-label="How to share">
                    <button role="tab" aria-selected={shareHelp === "tab"} className={shareHelp === "tab" ? "on" : ""} onClick={() => setShareHelp("tab")}>A browser tab</button>
                    <button role="tab" aria-selected={shareHelp === "app"} className={shareHelp === "app" ? "on" : ""} onClick={() => setShareHelp("app")}>The Stremio app</button>
                  </div>
                  {shareHelp === "tab" ? (
                    <ol className="tips">
                      <li>Tap <b>Share a tab</b> and pick the <b>Chrome Tab</b> option.</li>
                      <li>Choose your movie tab (web.stremio.com, YouTube…).</li>
                      <li>Make sure <b>Also share tab audio</b> is on.</li>
                    </ol>
                  ) : (
                    <ol className="tips">
                      <li>Open the movie in the Stremio app and pause it.</li>
                      <li>Tap <b>Share an app</b>, pick <b>Window</b> → Stremio (or <b>Entire screen</b>).</li>
                      <li>Turn on <b>Also share system audio</b>, then press play in Stremio.</li>
                      <li>On voice chat? Wear headphones so nothing echoes.</li>
                    </ol>
                  )}
                </div>
              )}
            </>
          )}
        </div>
      )}

      {stream && (
        <div className="stage-overlay">
          <span className="live-pill">● {isSharer ? "You're sharing" : `Live from ${sharerName ?? "host"}`}</span>
          {isSharer && !hasAudio && <span className="warn-pill">No sound captured</span>}
          <StatsPill stats={stats} isSharer={isSharer} />
          <div className="stage-tools">
            {!isSharer && (
              <input className="volume" type="range" min="0" max="2" step="0.05" value={levels.movie}
                onChange={(e) => setLevels({ movie: Number(e.target.value) })} aria-label="Movie volume"
                title={`Movie volume ${Math.round(levels.movie * 100)}%`} />
            )}
            <button className="icon-btn" onClick={fullscreen} aria-label="Fullscreen">⛶</button>
          </div>
        </div>
      )}

      {needsTap && stream && !isSharer && (
        <button className="tap-to-watch" onClick={() => videoRef.current?.play().then(() => setNeedsTap(false))}>
          <span>▶</span> Tap to watch with sound
        </button>
      )}

      {isSharer && stream && (
        <p className="sharer-note">Keep watching in your movie tab. This is just a preview of what they see.</p>
      )}

      <div className="floaters" aria-hidden="true">
        {floaters.map((f) => (
          <span key={f.id} className="floater" style={{ left: `${f.left}%` }}>{f.emoji}</span>
        ))}
      </div>
    </div>
  );
}
