import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { createRoom } from "../catalog.js";
import { GAME_LIST } from "../components/Games.jsx";

// Games: the two-player games run inside a room (so you can see and hear each other while
// you play). Poucouuu is single-player and opens in its own page.
export default function GamesTab() {
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  const open = async () => {
    setBusy(true);
    try { navigate(`/room/${await createRoom()}?games=1`); } catch { setBusy(false); }
  };
  return (
    <div className="games-page">
      <header className="games-hero">
        <p className="eyebrow">Game night</p>
        <h1>Play together</h1>
        <p className="lede">Open a room, send the link, then pick a game. Turn your cameras on and play face to face, or keep a movie going behind it.</p>
        <button className="btn btn-primary btn-lg" onClick={open} disabled={busy}>{busy ? "Opening…" : "Open a game room"}</button>
      </header>

      <section className="games-list" aria-label="Games">
        {GAME_LIST.map((g) => (
          <article key={g.kind} className="game-tile big">
            <span className="game-icon" aria-hidden="true">{g.icon}</span>
            <h3>{g.name}</h3>
            <p>{g.blurb}</p>
            <span className="tag">2 players · in a room</span>
          </article>
        ))}
        <article className="game-tile big pou">
          <span className="game-icon" aria-hidden="true">🐒</span>
          <h3>Poucouuu and the Master Wolf</h3>
          <p>Poucouuu and Max's adventure to find the Master Wolf. Five chapters, saves as you go.</p>
          <a className="btn btn-primary btn-sm" href="/poucouuu/index.html" target="_blank" rel="noreferrer">Play</a>
        </article>
      </section>
    </div>
  );
}
