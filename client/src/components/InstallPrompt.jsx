import { useState } from "react";
import { useInstall } from "../install.js";

// "Install app" in the top bar (Android / Chrome).
export function InstallButton() {
  const { canInstall, install } = useInstall();
  if (!canInstall) return null;
  return (
    <button className="btn btn-ghost btn-sm install-btn" onClick={install} title="Add Matinée to your home screen">
      <PhoneIcon /> Install app
    </button>
  );
}

// iPhone: a small card explaining the two taps, until you install it or close the card.
const DISMISS_KEY = "matinee-install-hint";
export function IOSInstallHint() {
  const { needsManualIOS } = useInstall();
  const [hidden, setHidden] = useState(() => {
    try { return Number(localStorage.getItem(DISMISS_KEY)) > Date.now(); } catch { return false; }
  });
  if (!needsManualIOS || hidden) return null;
  const close = () => {
    setHidden(true);
    try { localStorage.setItem(DISMISS_KEY, String(Date.now() + 14 * 864e5)); } catch { /* fine */ }
  };
  return (
    <aside className="ios-hint" role="note" aria-label="Install Matinée">
      <img src="/icons/icon-192.png" alt="" />
      <div>
        <b>Put Matinée on your Home Screen</b>
        <p>In Safari, tap <ShareIcon /> <b>Share</b> (under <b>⋯</b> if you don't see it), then <b>Add to Home Screen</b>.</p>
      </div>
      <button className="icon-btn" onClick={close} aria-label="Close">✕</button>
    </aside>
  );
}

function PhoneIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
      <rect x="6" y="2" width="12" height="20" rx="2.5" /><path d="M11 18h2" />
    </svg>
  );
}
function ShareIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-label="Share icon" style={{ verticalAlign: "-2px" }}>
      <path d="M12 3v12M8 7l4-4 4 4" /><path d="M5 12v7a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-7" />
    </svg>
  );
}
