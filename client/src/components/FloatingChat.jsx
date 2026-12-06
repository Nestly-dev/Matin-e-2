import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

// The floating mini window: chat + reactions + mic, always on top of your other windows,
// so you can keep talking while you're in Stremio or working on something else.
// It uses Chrome's "Document Picture-in-Picture" (the same thing that floats a Google Meet call).

export const pipSupported = typeof window !== "undefined" && "documentPictureInPicture" in window;

// Copy the page's styles into the mini window so it looks like the rest of Matinée.
function copyStyles(target) {
  for (const sheet of document.styleSheets) {
    try {
      const style = target.document.createElement("style");
      style.textContent = [...sheet.cssRules].map((r) => r.cssText).join("\n");
      target.document.head.appendChild(style);
    } catch {
      // Stylesheets from other sites (e.g. Google Fonts) can't be read: link them instead.
      if (sheet.href) {
        const link = target.document.createElement("link");
        link.rel = "stylesheet";
        link.href = sheet.href;
        target.document.head.appendChild(link);
      }
    }
  }
}

export function usePictureInPicture() {
  const [pipWindow, setPipWindow] = useState(null);
  const openingRef = useRef(false);

  const open = useCallback(async () => {
    if (!pipSupported || openingRef.current) return null;
    if (window.documentPictureInPicture.window) return window.documentPictureInPicture.window;
    openingRef.current = true;
    try {
      const w = await window.documentPictureInPicture.requestWindow({ width: 360, height: 600 });
      copyStyles(w);
      w.document.title = "Matinée chat";
      w.document.body.className = "pip-body";
      w.addEventListener("pagehide", () => setPipWindow(null));
      setPipWindow(w);
      return w;
    } catch (e) {
      console.warn("Couldn't open the floating chat:", e);
      return null;
    } finally {
      openingRef.current = false;
    }
  }, []);

  const close = useCallback(() => { window.documentPictureInPicture?.window?.close(); }, []);

  // Close the mini window if the room page goes away.
  useEffect(() => () => window.documentPictureInPicture?.window?.close(), []);

  return { pipWindow, open, close };
}

// What the mini window shows. Rendered into the other window with a React portal,
// so it shares all the room's live state (messages, who's talking, the mic).
export function FloatingChat({ pipWindow, status, members, speaking, selfId, emojis, onReact, mic, chat, floaters }) {
  if (!pipWindow) return null;
  return createPortal(
    <div className="mini">
      <div className="mini-top">
        <span className="logo small">Matinée<span className="logo-dot">●</span></span>
        {status && <span className="mini-status">{status}</span>}
        <div className="avatars">
          {members.map((m) => (
            <span key={m.id} className={`avatar ${m.online === false ? "away" : ""} ${speaking[m.id] ? "speaking" : ""}`}
              style={{ "--c": m.color }} title={`${m.name}${m.id === selfId ? " (you)" : ""}`}>
              {m.name[0]?.toUpperCase()}
            </span>
          ))}
        </div>
      </div>

      {chat}

      <div className="mini-bottom">
        <button className={`btn mic-btn btn-sm ${mic.on ? "on" : ""}`} onClick={mic.toggle} aria-pressed={mic.on}
          title={mic.on ? "Mute your mic" : "Talk to the room"}>
          {mic.on ? "🎙 On" : "🎙 Off"}
        </button>
        <div className="reactions">
          {emojis.map((e) => (
            <button key={e} className="emoji-btn" onClick={() => onReact(e)} aria-label={`React ${e}`}>{e}</button>
          ))}
        </div>
      </div>

      <div className="floaters" aria-hidden="true">
        {floaters.map((f) => (
          <span key={f.id} className="floater" style={{ left: `${f.left}%` }}>{f.emoji}</span>
        ))}
      </div>
    </div>,
    pipWindow.document.body,
  );
}
