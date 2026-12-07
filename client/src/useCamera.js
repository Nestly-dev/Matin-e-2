import { useCallback, useEffect, useRef, useState } from "react";
import { socket, clientId } from "./socket.js";
import { loadIceServers } from "./ice.js";

/**
 * Webcam bubbles: everyone's face in a little floating circle.
 *
 * Works just like voice (see useVoice.js): every pair of people gets its own small video line
 * as soon as both are in the room, with no camera plugged in. Turning your camera on just plugs
 * it into the lines that already exist, so it shows up instantly. Small (240p) and light, so it
 * never steals bandwidth from the movie.
 */

const isInitiator = (otherId) => clientId < otherId;
const CAMERA = { width: { ideal: 320 }, height: { ideal: 240 }, frameRate: { ideal: 20, max: 24 }, facingMode: "user" };

export function useCamera({ selfId, members }) {
  const [camOn, setCamOn] = useState(false);
  const [camError, setCamError] = useState("");
  const [localStream, setLocalStream] = useState(null);
  const [streams, setStreams] = useState({}); // otherId -> MediaStream

  const peers = useRef(new Map()); // otherId -> { pc, pending, retry }
  const camRef = useRef(null);
  const camOnRef = useRef(false);
  const chain = useRef(Promise.resolve());
  const run = (fn) => {
    chain.current = chain.current.then(fn).catch((e) => console.warn("camera error", e));
    return chain.current;
  };

  const sendSignal = (to, data) => socket.emit("cam-signal", { to, data });
  const videoTransceiver = (pc) => pc.getTransceivers().find((t) => t.receiver.track?.kind === "video");

  const closePeer = (id) => {
    const p = peers.current.get(id);
    if (!p) return;
    clearTimeout(p.retry);
    p.pc.close();
    peers.current.delete(id);
    setStreams((s) => { const { [id]: _, ...rest } = s; return rest; });
  };

  const limitBitrate = (sender) => {
    try {
      const params = sender.getParameters();
      if (!params.encodings?.length) params.encodings = [{}];
      params.encodings[0].maxBitrate = 250_000; // a face in a bubble doesn't need more
      params.degradationPreference = "maintain-framerate";
      sender.setParameters(params).catch(() => {});
    } catch { /* fine */ }
  };

  const createPeer = async (id) => {
    const iceServers = await loadIceServers();
    closePeer(id);
    const pc = new RTCPeerConnection({ iceServers });
    const entry = { pc, pending: [], retry: null };
    peers.current.set(id, entry);
    pc.onicecandidate = (e) => { if (e.candidate) sendSignal(id, { type: "candidate", candidate: e.candidate }); };
    pc.ontrack = (e) => {
      const stream = e.streams[0] || new MediaStream([e.track]);
      setStreams((s) => ({ ...s, [id]: stream }));
    };
    pc.onconnectionstatechange = () => {
      if (peers.current.get(id) !== entry) return;
      const s = pc.connectionState;
      if (s === "connected") clearTimeout(entry.retry);
      if (s === "failed" || s === "disconnected") {
        clearTimeout(entry.retry);
        entry.retry = setTimeout(() => {
          if (peers.current.get(id) === entry && pc.connectionState !== "connected") redial(id);
        }, s === "failed" ? 1000 : 6000);
      }
    };
    return entry;
  };

  const startCall = async (id) => {
    const { pc } = await createPeer(id);
    const t = pc.addTransceiver("video", { direction: "sendrecv" });
    if (camRef.current) { await t.sender.replaceTrack(camRef.current); limitBitrate(t.sender); }
    await pc.setLocalDescription(await pc.createOffer());
    sendSignal(id, { type: "offer", sdp: pc.localDescription });
  };

  const redial = (id) => {
    if (isInitiator(id)) run(() => startCall(id));
    else sendSignal(id, { type: "request" });
  };

  const flush = async (entry) => {
    for (const c of entry.pending.splice(0)) await entry.pc.addIceCandidate(c).catch(() => {});
  };

  const handleSignal = async ({ from, data }) => {
    if (data.type === "request") {
      if (isInitiator(from)) await startCall(from);
      return;
    }
    if (data.type === "offer") {
      const entry = await createPeer(from);
      const { pc } = entry;
      await pc.setRemoteDescription(data.sdp);
      const t = videoTransceiver(pc);
      if (t) {
        t.direction = "sendrecv";
        if (camRef.current) { await t.sender.replaceTrack(camRef.current); limitBitrate(t.sender); }
      }
      await pc.setLocalDescription(await pc.createAnswer());
      sendSignal(from, { type: "answer", sdp: pc.localDescription });
      await flush(entry);
      return;
    }
    const entry = peers.current.get(from);
    if (!entry) return;
    if (data.type === "answer") {
      if (entry.pc.signalingState !== "have-local-offer") return;
      await entry.pc.setRemoteDescription(data.sdp);
      await flush(entry);
    } else if (data.type === "candidate") {
      if (entry.pc.remoteDescription) await entry.pc.addIceCandidate(data.candidate).catch(() => {});
      else entry.pending.push(data.candidate);
    }
  };

  useEffect(() => {
    const onSignal = (msg) => run(() => handleSignal(msg));
    socket.on("cam-signal", onSignal);
    return () => socket.off("cam-signal", onSignal);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // A line to everyone in the room, none to people who left.
  useEffect(() => {
    if (!selfId) return;
    const others = members.filter((m) => m.id !== clientId);
    const ids = new Set(others.map((m) => m.id));
    for (const id of [...peers.current.keys()]) if (!ids.has(id)) closePeer(id);
    const timers = [];
    for (const m of others) {
      if (m.online === false || peers.current.has(m.id)) continue;
      if (isInitiator(m.id)) run(() => (peers.current.has(m.id) ? null : startCall(m.id)));
      else timers.push(setTimeout(() => { if (!peers.current.has(m.id)) sendSignal(m.id, { type: "request" }); }, 1800));
    }
    return () => timers.forEach(clearTimeout);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [members, selfId]);

  const setState = (on) => {
    camOnRef.current = on;
    setCamOn(on);
    socket.emit("cam-state", { cam: on });
  };

  const plug = (track) => Promise.all([...peers.current.values()].map(({ pc }) => {
    const t = videoTransceiver(pc);
    if (!t) return null;
    return t.sender.replaceTrack(track).then(() => track && limitBitrate(t.sender)).catch(() => {});
  }));

  const toggleCam = useCallback(async () => {
    setCamError("");
    if (camOnRef.current) {
      // Fully release the camera so its light goes off.
      await plug(null);
      camRef.current?.stop();
      camRef.current = null;
      setLocalStream(null);
      setState(false);
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia) {
      setCamError("This browser can't use a camera here. It needs a secure (https) link.");
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: CAMERA, audio: false });
      const track = stream.getVideoTracks()[0];
      track.contentHint = "motion";
      track.addEventListener("ended", () => {
        camRef.current = null;
        setLocalStream(null);
        setState(false);
      });
      camRef.current = track;
      setLocalStream(stream);
      await plug(track);
      setState(true);
    } catch (e) {
      setCamError(e?.name === "NotAllowedError"
        ? "Camera is blocked. Allow it from the icon in the address bar, then try again."
        : "Couldn't open your camera. Is another app using it?");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => () => {
    [...peers.current.keys()].forEach(closePeer);
    camRef.current?.stop();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return { camOn, camError, toggleCam, localStream, streams };
}
