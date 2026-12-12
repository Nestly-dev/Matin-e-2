import { useEffect, useRef } from "react";
import { setLevels, useLevels } from "../sound-levels.js";

// Volume controls, just for you: the movie, everyone's voices, and each person separately.
// 0–200%: above 100% is an amplifier, handy for a quiet movie or a friend with a weak mic.
export default function SoundPanel({ members, selfId, onClose, youtube }) {
  const l = useLevels();
  const ref = useRef(null);

  useEffect(() => {
    const away = (e) => { if (!ref.current?.contains(e.target) && !e.target.closest?.(".sound-btn")) onClose(); };
    const esc = (e) => { if (e.key === "Escape") onClose(); };
    document.addEventListener("pointerdown", away);
    document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("pointerdown", away); document.removeEventListener("keydown", esc); };
  }, [onClose]);

  const others = members.filter((m) => m.id !== selfId);
  return (
    <div className="sound-panel" ref={ref} role="dialog" aria-label="Sound">
      <div className="sound-head">
        <h3>Sound</h3>
        <span className="hint small">Only changes what you hear</span>
      </div>
      <Level label="Movie" icon="🎬" value={l.movie} onChange={(v) => setLevels({ movie: v })}
        note={youtube && l.movie > 1 ? "YouTube's player stops at 100%" : null} />
      <Level label="Voices" icon="🎙" value={l.voices} onChange={(v) => setLevels({ voices: v })} />
      {others.length > 0 && <p className="sound-sub">Each person</p>}
      {others.map((m) => (
        <Level key={m.id} label={m.name} color={m.color} value={l.people?.[m.id] ?? 1}
          onChange={(v) => setLevels({ people: { [m.id]: v } })} dim={!m.mic} />
      ))}
      <button className="btn btn-ghost btn-sm sound-reset"
        onClick={() => setLevels({ movie: 1, voices: 1, people: Object.fromEntries(Object.keys(l.people || {}).map((k) => [k, 1])) })}>
        Reset to 100%
      </button>
    </div>
  );
}

function Level({ label, icon, color, value, onChange, note, dim }) {
  const pct = Math.round(value * 100);
  const muted = value === 0;
  return (
    <div className={`level ${dim ? "dim" : ""}`}>
      <button className={`level-mute ${muted ? "on" : ""}`} onClick={() => onChange(muted ? 1 : 0)}
        aria-label={muted ? `Unmute ${label}` : `Mute ${label}`} title={muted ? "Unmute" : "Mute"}
        style={color ? { "--c": color } : undefined}>
        {muted ? "🔇" : icon || <span className="level-dot">{label.slice(0, 1).toUpperCase()}</span>}
      </button>
      <div className="level-body">
        <div className="level-top">
          <span className="level-name">{label}</span>
          <span className={`level-pct ${value > 1 ? "boost" : ""}`}>{pct}%</span>
        </div>
        <input type="range" min="0" max="2" step="0.05" value={value} onChange={(e) => onChange(Number(e.target.value))}
          aria-label={`${label} volume`} style={{ "--pct": `${(value / 2) * 100}%` }} />
        {note && <span className="hint small">{note}</span>}
      </div>
    </div>
  );
}
