import { useEffect, useRef, useState } from "react";

// Everyone's camera as round bubbles floating over the movie. Drag them anywhere; tap the
// size button to make them bigger or smaller. Your own bubble is mirrored, like a mirror.
const SIZES = [96, 140, 200];

export default function VideoBubbles({ members, selfId, localStream, streams, speaking }) {
  const [size, setSize] = useState(() => Number(localStorage.getItem("matinee-bubble-size")) || 1);
  const [pos, setPos] = useState(() => {
    try { return JSON.parse(localStorage.getItem("matinee-bubble-pos")) || null; } catch { return null; }
  });
  const boxRef = useRef(null);
  const drag = useRef(null);

  const people = members.filter((m) => (m.id === selfId ? !!localStream : m.cam && streams[m.id]));
  if (!people.length) return null;

  const onDown = (e) => {
    if (e.target.closest("button")) return;
    const box = boxRef.current.getBoundingClientRect();
    const parent = boxRef.current.offsetParent.getBoundingClientRect();
    drag.current = { dx: e.clientX - box.left, dy: e.clientY - box.top, parent, w: box.width, h: box.height };
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const onMove = (e) => {
    const d = drag.current;
    if (!d) return;
    const x = Math.min(Math.max(0, e.clientX - d.parent.left - d.dx), d.parent.width - d.w) / d.parent.width;
    const y = Math.min(Math.max(0, e.clientY - d.parent.top - d.dy), d.parent.height - d.h) / d.parent.height;
    setPos({ x, y });
  };
  const onUp = () => {
    if (!drag.current) return;
    drag.current = null;
    try { localStorage.setItem("matinee-bubble-pos", JSON.stringify(pos)); } catch { /* fine */ }
  };
  const nextSize = () => {
    const s = (size + 1) % SIZES.length;
    setSize(s);
    try { localStorage.setItem("matinee-bubble-size", String(s)); } catch { /* fine */ }
  };

  const style = pos ? { left: `${pos.x * 100}%`, top: `${pos.y * 100}%`, right: "auto" } : {};
  return (
    <div className="bubbles" ref={boxRef} style={{ ...style, "--b": `${SIZES[size]}px` }}
      onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp}
      aria-label="Camera bubbles. Drag to move.">
      {people.map((m) => (
        <Bubble key={m.id} name={m.id === selfId ? "You" : m.name} color={m.color}
          stream={m.id === selfId ? localStream : streams[m.id]} mirror={m.id === selfId} muted
          talking={!!speaking[m.id]} />
      ))}
      <button className="bubble-size" onClick={nextSize} title="Bubble size" aria-label="Change bubble size">⤢</button>
    </div>
  );
}

function Bubble({ name, color, stream, mirror, talking }) {
  const ref = useRef(null);
  useEffect(() => {
    const v = ref.current;
    if (!v) return;
    v.srcObject = stream || null;
    v.play().catch(() => {});
  }, [stream]);
  return (
    <figure className={`bubble ${talking ? "talking" : ""}`} style={{ "--c": color }}>
      <video ref={ref} autoPlay playsInline muted className={mirror ? "mirror" : ""} />
      <figcaption>{name}</figcaption>
    </figure>
  );
}
