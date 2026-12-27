import { useEffect, useState } from "react";

/**
 * Matinée as an app on your phone.
 * - Android / Chrome: the browser offers a one-tap "Install" (we keep that offer for our button).
 * - iPhone / iPad: Apple only allows installing by hand: Share → "Add to Home Screen".
 * Once installed, Matinée opens full-screen from its own icon.
 */

// Register the small service worker that makes Matinée installable (production only).
if ("serviceWorker" in navigator && !import.meta.env.DEV) {
  window.addEventListener("load", () => navigator.serviceWorker.register("/sw.js").catch(() => {}));
}

let deferred = null; // the browser's install offer, kept for when you tap our button
const listeners = new Set();
const emit = () => listeners.forEach((fn) => fn());
window.addEventListener("beforeinstallprompt", (e) => {
  e.preventDefault(); // we show our own button instead of the browser's mini bar
  deferred = e;
  emit();
});
window.addEventListener("appinstalled", () => { deferred = null; emit(); });

// Opened from the Matinée iPhone app (its start screen adds ?source=ios)? Remember it,
// so the app never shows "install me" hints.
try {
  if (new URLSearchParams(window.location.search).get("source") === "ios") localStorage.setItem("matinee-native", "ios");
} catch { /* fine */ }
export const isNativeApp = () => { try { return localStorage.getItem("matinee-native") === "ios"; } catch { return false; } };

export const isStandalone = () =>
  isNativeApp() || window.matchMedia?.("(display-mode: standalone)").matches || window.navigator.standalone === true;
const ua = navigator.userAgent;
export const isIOS = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
export const isPhone = isIOS || /Android/i.test(ua);

export function useInstall() {
  const [, tick] = useState(0);
  useEffect(() => {
    const fn = () => tick((n) => n + 1);
    listeners.add(fn);
    return () => listeners.delete(fn);
  }, []);
  return {
    installed: isStandalone(),
    canInstall: !!deferred && !isStandalone(),
    needsManualIOS: isIOS && !isStandalone(),
    install: async () => {
      if (!deferred) return false;
      deferred.prompt();
      const { outcome } = await deferred.userChoice.catch(() => ({ outcome: "dismissed" }));
      deferred = null;
      emit();
      return outcome === "accepted";
    },
  };
}
