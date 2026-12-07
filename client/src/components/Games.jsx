import { useEffect, useRef, useState } from "react";
import { socket } from "../socket.js";

// Mini games inside a room. The server holds the game; these screens just show it and send moves.

export const GAME_LIST = [
  { kind: "connect4", name: "Connect Four", blurb: "Drop discs. Four in a row wins.", icon: "🔴" },
  { kind: "tictactoe", name: "Tic-tac-toe", blurb: "Quick rounds while the movie loads.", icon: "❌" },
  { kind: "questions", name: "Question cards", blurb: "Would you rather, deep talk, who's more likely…", icon: "💬" },
  { kind: "draw", name: "Draw & guess", blurb: "One draws, the other guesses.", icon: "✏️" },
];

export const DECKS = [
  { id: "wyr", name: "Would you rather" },
  { id: "tot", name: "This or that" },
  { id: "likely", name: "Who's more likely to…" },
  { id: "deep", name: "Deep talk" },
  { id: "movie", name: "Movie talk" },
];

const act = (action) => socket.emit("game-act", action);

// The menu of games, plus Poucouuu (single player, opens in its own page).
export function GamePicker({ onClose, flash, alone }) {
  const [deck, setDeck] = useState("wyr");
  const start = (kind) => socket.emit("game-start", { kind, deck }, (res) => {
    if (res?.error) flash(res.error);
    else onClose();
  });
  return (
    <div className="game-layer" role="dialog" aria-label="Pick a game">
      <div className="game-card picker">
        <div className="game-head">
          <h2>Play together</h2>
          <button className="icon-btn" onClick={onClose} aria-label="Close">✕</button>
        </div>
        {alone && <p className="hint">Games need two of you. Send the invite link, then pick one.</p>}
        <div className="game-grid">
          {GAME_LIST.map((g) => (
            <div key={g.kind} className="game-tile">
              <span className="game-icon" aria-hidden="true">{g.icon}</span>
              <h3>{g.name}</h3>
              <p>{g.blurb}</p>
              {g.kind === "questions" && (
                <select value={deck} onChange={(e) => setDeck(e.target.value)} aria-label="Question deck">
                  {DECKS.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
                </select>
              )}
              <button className="btn btn-primary btn-sm" onClick={() => start(g.kind)} disabled={alone}>Play</button>
            </div>
          ))}
          <div className="game-tile pou">
            <span className="game-icon" aria-hidden="true">🐒</span>
            <h3>Poucouuu and the Master Wolf</h3>
            <p>Your adventure game. One player, opens in a new tab.</p>
            <a className="btn btn-ghost btn-sm" href="/poucouuu/index.html" target="_blank" rel="noreferrer">Play</a>
          </div>
        </div>
      </div>
    </div>
  );
}

// The game that's on in the room right now.
export function GameBoard({ game, selfId, members, onMinimize }) {
  const nameOf = (id) => (id === selfId ? "You" : members.find((m) => m.id === id)?.name || "Them");
  const colorOf = (id) => members.find((m) => m.id === id)?.color || "#888";
  const playing = game.players.includes(selfId);
  const title = { connect4: "Connect Four", tictactoe: "Tic-tac-toe", questions: game.deckName, draw: "Draw & guess" }[game.kind];
  return (
    <div className="game-layer">
      <div className={`game-card ${game.kind}`}>
        <div className="game-head">
          <h2>{title}</h2>
          {game.score && <span className="score">{nameOf(game.players[0])} {game.score[0]} · {game.score[1]} {nameOf(game.players[1])}</span>}
          {game.kind === "questions" && <span className="score">{game.matches} match{game.matches === 1 ? "" : "es"} out of {game.played}</span>}
          <div className="game-head-tools">
            <button className="btn btn-ghost btn-sm" onClick={onMinimize} title="Hide the game and see the movie">Hide</button>
            <button className="btn btn-ghost btn-sm" onClick={() => socket.emit("game-end")}>End game</button>
          </div>
        </div>
        {!playing && <p className="hint">You're watching this one. {nameOf(game.players[0])} and {nameOf(game.players[1])} are playing.</p>}
        {(game.kind === "connect4" || game.kind === "tictactoe") && <Board game={game} selfId={selfId} nameOf={nameOf} colorOf={colorOf} />}
        {game.kind === "questions" && <Questions game={game} selfId={selfId} nameOf={nameOf} />}
        {game.kind === "draw" && <Draw game={game} selfId={selfId} nameOf={nameOf} />}
      </div>
    </div>
  );
}

function Board({ game, selfId, nameOf, colorOf }) {
  const me = game.players.indexOf(selfId);
  const myTurn = me === game.turn && game.winner == null && !game.draw;
  const status = game.winner != null
    ? (game.winner === me ? "You win! 🎉" : `${nameOf(game.players[game.winner])} wins`)
    : game.draw ? "It's a draw" : myTurn ? "Your turn" : `${nameOf(game.players[game.turn])}'s turn`;
  const mark = (p) => (game.kind === "tictactoe" ? (p === 0 ? "✕" : "◯") : null);
  const win = new Set(game.line || []);
  return (
    <>
      <p className={`game-status ${myTurn ? "go" : ""}`} aria-live="polite">{status}</p>
      <div className={`board ${game.kind}`} style={{ "--w": game.w, "--h": game.h }}>
        {game.cells.map((c, i) => (
          <button key={i} className={`cell ${c != null ? "full" : ""} ${win.has(i) ? "win" : ""} ${game.last === i ? "last" : ""}`}
            style={c != null ? { "--c": colorOf(game.players[c]) } : undefined}
            disabled={!myTurn || (game.kind === "tictactoe" && c != null)}
            onClick={() => act({ type: "move", index: game.kind === "connect4" ? i % game.w : i })}
            aria-label={`${game.kind === "connect4" ? `Column ${(i % game.w) + 1}` : `Square ${i + 1}`}${c != null ? `, ${nameOf(game.players[c])}` : ""}`}>
            {c != null && (game.kind === "tictactoe" ? mark(c) : <i className="disc" />)}
          </button>
        ))}
      </div>
      {(game.winner != null || game.draw) && (
        <button className="btn btn-primary" onClick={() => act({ type: "rematch" })}>Play again</button>
      )}
    </>
  );
}

function Questions({ game, selfId, nameOf }) {
  const [text, setText] = useState("");
  const card = game.card;
  const playing = game.players.includes(selfId);
  const mine = game.answers[selfId];
  const label = (o) => (card.who ? nameOf(game.players[Number(o.slice(1, -1))]) : o);
  const other = game.players.find((id) => id !== selfId);
  useEffect(() => setText(""), [card.text]);

  return (
    <div className="qcard">
      <p className="qtext">{card.text}</p>
      {card.options ? (
        <div className="qoptions">
          {card.options.map((o, i) => {
            const picks = game.revealed ? game.players.filter((id) => game.answers[id] === i) : (mine === i ? [selfId] : []);
            return (
              <button key={i} className={`qopt ${mine === i ? "mine" : ""}`} disabled={!playing || mine != null} onClick={() => act({ type: "answer", answer: i })}>
                <span>{label(o)}</span>
                {picks.length > 0 && <small>{picks.map(nameOf).join(" & ")}</small>}
              </button>
            );
          })}
        </div>
      ) : game.revealed ? (
        <div className="qanswers">
          {game.players.map((id) => <blockquote key={id}><b>{nameOf(id)}</b>{game.answers[id]}</blockquote>)}
        </div>
      ) : mine != null ? (
        <blockquote className="qmine"><b>You</b>{mine}</blockquote>
      ) : playing ? (
        <form className="qform" onSubmit={(e) => { e.preventDefault(); if (text.trim()) act({ type: "answer", answer: text }); }}>
          <textarea value={text} onChange={(e) => setText(e.target.value)} maxLength={280} rows={3} placeholder="Your answer… (they'll see it when they've answered too)" />
          <button className="btn btn-primary btn-sm" disabled={!text.trim()}>Lock it in</button>
        </form>
      ) : null}

      <p className="game-status" aria-live="polite">
        {game.revealed
          ? (card.options ? (game.answers[game.players[0]] === game.answers[game.players[1]] ? "You match! 💞" : "Different picks. Discuss! 😄") : "Talk about it ❤️")
          : mine != null ? `Waiting for ${nameOf(other)}…` : game.answered[other] ? `${nameOf(other)} has answered` : "Both answer, then it's revealed"}
      </p>
      <div className="qfoot">
        <select value={game.deck} onChange={(e) => act({ type: "deck", deck: e.target.value })} aria-label="Change deck">
          {DECKS.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
        </select>
        <button className={`btn ${game.revealed ? "btn-primary" : "btn-ghost"} btn-sm`} onClick={() => act({ type: "next" })}>
          {game.revealed ? "Next card" : "Skip"}
        </button>
      </div>
    </div>
  );
}

const COLORS = ["#1a1a1a", "#e2483d", "#2f7de1", "#2fae5b", "#f2b33d", "#9b51e0"];

function Draw({ game, selfId, nameOf }) {
  const canvasRef = useRef(null);
  const [color, setColor] = useState(COLORS[0]);
  const [guess, setGuess] = useState("");
  const drawerId = game.players[game.drawer];
  const isDrawer = drawerId === selfId;
  const guesserId = game.players[1 - game.drawer];
  const current = useRef(null);
  const strokes = useRef([]);

  const paint = (s) => {
    const cv = canvasRef.current;
    if (!cv) return;
    const ctx = cv.getContext("2d");
    const k = cv.width / 1000;
    ctx.strokeStyle = s.c;
    ctx.lineWidth = s.w * k;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.beginPath();
    ctx.moveTo(s.p[0] * k, s.p[1] * k);
    for (let i = 2; i < s.p.length; i += 2) ctx.lineTo(s.p[i] * k, s.p[i + 1] * k);
    ctx.stroke();
  };
  const repaint = () => {
    const cv = canvasRef.current;
    if (!cv) return;
    cv.getContext("2d").clearRect(0, 0, cv.width, cv.height);
    strokes.current.forEach(paint);
  };

  // Strokes from the server (on join / after "clear"), and new ones live.
  useEffect(() => { strokes.current = [...(game.strokes || [])]; repaint(); }, [game.strokes, game.round]);
  useEffect(() => {
    const onStroke = (s) => { strokes.current.push(s); paint(s); };
    socket.on("game-stroke", onStroke);
    return () => socket.off("game-stroke", onStroke);
  }, []);
  useEffect(() => setGuess(""), [game.round]);

  const point = (e) => {
    const r = canvasRef.current.getBoundingClientRect();
    return [Math.round(((e.clientX - r.left) / r.width) * 1000), Math.round(((e.clientY - r.top) / r.height) * 1000)];
  };
  const down = (e) => {
    if (!isDrawer || game.solved) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    current.current = { p: point(e), c: color, w: color === "#ffffff" ? 30 : 7 };
  };
  const move = (e) => {
    const s = current.current;
    if (!s) return;
    const [x, y] = point(e);
    const n = s.p.length;
    s.p.push(x, y);
    paint({ ...s, p: s.p.slice(n - 2) });
    if (s.p.length >= 120) { // send long lines in pieces so the other side sees them appear
      socket.emit("game-stroke", s);
      strokes.current.push({ ...s });
      current.current = { ...s, p: [x, y] };
    }
  };
  const up = () => {
    const s = current.current;
    current.current = null;
    if (s && s.p.length >= 4) { socket.emit("game-stroke", s); strokes.current.push(s); }
  };

  return (
    <div className="draw">
      <p className="game-status" aria-live="polite">
        {game.solved
          ? (game.skipped ? `Skipped. It was “${game.word}”.` : `${nameOf(guesserId)} got it: “${game.word}” 🎉`)
          : isDrawer ? <>Draw: <b className="secret">{game.word}</b></> : `${nameOf(drawerId)} is drawing… ${game.hint}`}
      </p>
      <canvas ref={canvasRef} width={1000} height={1000} className={isDrawer && !game.solved ? "can-draw" : ""}
        onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} aria-label="Drawing board" />
      {isDrawer && !game.solved && (
        <div className="draw-tools">
          {COLORS.map((c) => (
            <button key={c} className={`swatch ${color === c ? "on" : ""}`} style={{ background: c }} onClick={() => setColor(c)} aria-label={`Colour ${c}`} />
          ))}
          <button className={`swatch eraser ${color === "#ffffff" ? "on" : ""}`} onClick={() => setColor("#ffffff")} aria-label="Eraser">⌫</button>
          <button className="btn btn-ghost btn-sm" onClick={() => act({ type: "clear" })}>Clear</button>
          <button className="btn btn-ghost btn-sm" onClick={() => act({ type: "skip" })}>Skip word</button>
        </div>
      )}
      {!isDrawer && !game.solved && game.players.includes(selfId) && (
        <form className="guess" onSubmit={(e) => { e.preventDefault(); if (guess.trim()) { act({ type: "guess", text: guess }); setGuess(""); } }}>
          <input value={guess} onChange={(e) => setGuess(e.target.value)} maxLength={40} placeholder="Your guess" aria-label="Your guess" autoFocus />
          <button className="btn btn-primary btn-sm">Guess</button>
        </form>
      )}
      {game.guesses.length > 0 && (
        <p className="guesses">{game.guesses.map((g, i) => <span key={i} className={g.right ? "right" : ""}>{g.text}</span>)}</p>
      )}
      {game.solved && <button className="btn btn-primary" onClick={() => act({ type: "next" })}>Next round: {nameOf(guesserId)} draws</button>}
    </div>
  );
}
