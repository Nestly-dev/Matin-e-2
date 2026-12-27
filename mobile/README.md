# Matinée for iPhone

A real iPhone app for Matinée. It's a native app with its own icon and start screen that opens
your live Matinée (https://matinee-oszl.onrender.com) inside it. So:

- **Everything you push to GitHub shows up in the app straight away.** You only rebuild the
  app when something in this `mobile/` folder changes.
- While the free server wakes up, the app shows "Waking Matinée up…" instead of a blank screen.
- Voice chat and the movie keep playing when you switch to another app.
- The screen stays awake while you're in a room.

Built with Capacitor 8 (needs Xcode 26 or newer).

## What you need (once)

1. **Xcode** from the Mac App Store (free, large download). If the App Store says your macOS is
   too old, update macOS first.
2. **Node.js 22 or newer** (`node -v` in Terminal to check; get it from nodejs.org).
3. A **USB cable** for each iPhone (the first time; after that Wi-Fi works).

## Build and install (about 10 minutes the first time)

In Terminal:

```bash
cd ~/Desktop/Projects/Matin-e-2/mobile
npm install
npx cap sync ios
npx cap open ios
```

Xcode opens the project. Then:

1. **Sign in:** Xcode → Settings → Accounts → **+** → Apple Account. Your normal Apple ID works.
2. **Sign the app:** in the left sidebar click **App** (blue icon) → target **App** →
   **Signing & Capabilities** → tick *Automatically manage signing* → Team: **your name (Personal Team)**.
   If Xcode complains about the bundle identifier, change `com.nestly.matinee` to something
   unique like `com.acher.matinee`.
3. **Prepare the iPhone:** plug it in, unlock it, tap **Trust**. Then on the iPhone:
   Settings → Privacy & Security → **Developer Mode** → On (it restarts).
4. **Run:** pick the iPhone at the top of Xcode (next to "App"), press **▶** (or ⌘R).
5. **First launch only:** iPhone Settings → General → **VPN & Device Management** → your Apple ID →
   **Trust**. Then open Matinée from the Home Screen.

Repeat steps 3–5 with your partner's iPhone plugged into the same Mac.

**Wireless next time:** with the phone plugged in, Xcode → Window → Devices and Simulators →
select it → tick *Connect via network*. After that it can install over Wi-Fi.

## The 7-day limit (free Apple ID)

Apple makes apps installed with a free Apple ID stop opening after **7 days**. To renew, open
the project in Xcode and press ▶ again for each phone (over Wi-Fi once set up). Your
data is kept; it's the same app.

To avoid this, join the **Apple Developer Program** ($99/year). Then:
- In Signing & Capabilities, pick your paid team instead of the Personal Team.
- **Product → Archive → Distribute App → TestFlight & App Store** uploads it.
- In App Store Connect (appstoreconnect.apple.com) → your app → TestFlight, add your partner as a
  tester. They install Apple's **TestFlight** app and get Matinée there, no cable needed.
  Builds last 90 days, and you upload a new one when needed.

## Changing things

- The website address lives in `www/index.html` (`SITE`) and `capacitor.config.json`
  (`allowNavigation`). Change both if Matinée moves.
- App name, permissions text and background audio: `ios/App/App/Info.plist`.
- Icon: `ios/App/App/Assets.xcassets/AppIcon.appiconset/` (1024×1024, no transparency).
- After changing anything in this folder: `npx cap sync ios`, then ▶ in Xcode.
