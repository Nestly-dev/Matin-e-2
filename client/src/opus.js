/**
 * Better sound over the connection.
 *
 * Browsers set up audio for phone-style calls by default: mono, about 32 kbps, fine for speech
 * but flat and muddy for a movie. The two sides agree on audio settings in a text "description"
 * (SDP); adding these settings to the Opus codec line asks for:
 *   stereo=1 / sprop-stereo=1  – left and right channels (movie sound)
 *   maxaveragebitrate          – much more data for the sound (256 kbps for movies)
 *   useinbandfec=1             – hides small network hiccups instead of clicking
 *   usedtx=0                   – never drop "quiet" parts (quiet movie scenes stay intact)
 */
export function hifiOpus(sdp, { stereo = true, kbps = 256 } = {}) {
  if (!sdp) return sdp;
  const lines = sdp.split("\r\n");
  const opus = new Set();
  lines.forEach((l) => {
    const m = l.match(/^a=rtpmap:(\d+) opus\/48000/i);
    if (m) opus.add(m[1]);
  });
  const want = {
    stereo: stereo ? "1" : "0",
    "sprop-stereo": stereo ? "1" : "0",
    maxaveragebitrate: String(kbps * 1000),
    maxplaybackrate: "48000",
    useinbandfec: "1",
    usedtx: "0",
  };
  return lines.map((l) => {
    const m = l.match(/^a=fmtp:(\d+) (.*)$/);
    if (!m || !opus.has(m[1])) return l;
    const params = new Map(m[2].split(";").map((p) => p.trim()).filter(Boolean).map((p) => {
      const i = p.indexOf("=");
      return i < 0 ? [p, ""] : [p.slice(0, i), p.slice(i + 1)];
    }));
    Object.entries(want).forEach(([k, v]) => params.set(k, v));
    return `a=fmtp:${m[1]} ${[...params].map(([k, v]) => (v === "" ? k : `${k}=${v}`)).join(";")}`;
  }).join("\r\n");
}
