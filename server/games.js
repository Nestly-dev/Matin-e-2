// Mini games you play together inside a room. The server keeps the one true copy of the game,
// so both screens always agree and nobody can cheat by editing their page.
//
// Games:
//   connect4  – drop discs, four in a row wins
//   tictactoe – the classic, quick
//   questions – a card for both of you; you answer, then both answers are revealed together
//   draw      – one draws a secret word, the other guesses
//
// Every change is sent to the room as "game-state". Drawing strokes go out live as "game-stroke".

const DECKS = require("./decks");

const GAMES = ["connect4", "tictactoe", "questions", "draw"];
const shuffle = (a) => { const b = [...a]; for (let i = b.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [b[i], b[j]] = [b[j], b[i]]; } return b; };

// ---------- Connect Four / tic-tac-toe ----------
function lineWinner(cells, w, h, need) {
  const at = (x, y) => (x >= 0 && y >= 0 && x < w && y < h ? cells[y * w + x] : null);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const v = at(x, y);
    if (v == null) continue;
    for (const [dx, dy] of [[1, 0], [0, 1], [1, 1], [1, -1]]) {
      const line = [];
      for (let k = 0; k < need && at(x + dx * k, y + dy * k) === v; k++) line.push((y + dy * k) * w + x + dx * k);
      if (line.length === need) return { player: v, line };
    }
  }
  return null;
}

function newBoardGame(kind, players, starter = 0) {
  const [w, h] = kind === "connect4" ? [7, 6] : [3, 3];
  return { kind, players, w, h, cells: Array(w * h).fill(null), turn: starter, winner: null, line: [], draw: false, score: [0, 0], round: 1 };
}

function boardMove(g, who, index) {
  const p = g.players.indexOf(who);
  if (p < 0 || g.winner != null || g.draw || g.turn !== p) return false;
  let cell;
  if (g.kind === "connect4") {
    const col = Number(index);
    if (!Number.isInteger(col) || col < 0 || col >= g.w) return false;
    for (let y = g.h - 1; y >= 0; y--) if (g.cells[y * g.w + col] == null) { cell = y * g.w + col; break; }
  } else {
    cell = Number(index);
    if (!Number.isInteger(cell) || cell < 0 || cell >= 9 || g.cells[cell] != null) return false;
  }
  if (cell == null) return false;
  g.cells[cell] = p;
  g.last = cell;
  const win = lineWinner(g.cells, g.w, g.h, g.kind === "connect4" ? 4 : 3);
  if (win) { g.winner = p; g.line = win.line; g.score[p]++; }
  else if (g.cells.every((c) => c != null)) g.draw = true;
  else g.turn = 1 - p;
  return true;
}

function boardRematch(g) {
  const fresh = newBoardGame(g.kind, g.players, g.round % 2); // take turns going first
  return { ...fresh, score: g.score, round: g.round + 1 };
}

// ---------- Question cards ----------
function newQuestions(players, deckId) {
  const deck = DECKS.questions.find((d) => d.id === deckId) || DECKS.questions[0];
  return { kind: "questions", players, deck: deck.id, deckName: deck.name, order: shuffle(deck.cards.map((_, i) => i)), at: 0, answers: {}, matches: 0, played: 0, card: null };
}
const questionCard = (g) => DECKS.questions.find((d) => d.id === g.deck).cards[g.order[g.at % g.order.length]];

function questionAnswer(g, who, answer) {
  if (!g.players.includes(who) || g.answers[who] != null) return false;
  const card = questionCard(g);
  if (card.options) {
    const i = Number(answer);
    if (!Number.isInteger(i) || i < 0 || i >= card.options.length) return false;
    g.answers[who] = i;
  } else {
    const text = String(answer ?? "").trim().slice(0, 280);
    if (!text) return false;
    g.answers[who] = text;
  }
  if (g.players.every((id) => g.answers[id] != null)) {
    g.played++;
    if (card.options && g.players.every((id) => g.answers[id] === g.answers[g.players[0]])) g.matches++;
  }
  return true;
}

// ---------- Draw & guess ----------
function newDraw(players, round = 1, score = [0, 0]) {
  const words = DECKS.drawWords;
  return { kind: "draw", players, drawer: (round - 1) % 2, word: words[Math.floor(Math.random() * words.length)], guesses: [], solved: false, round, score, strokes: [], startedAt: Date.now() };
}

function drawGuess(g, who, text) {
  const p = g.players.indexOf(who);
  if (p < 0 || p === g.drawer || g.solved) return false;
  const guess = String(text ?? "").trim().slice(0, 40);
  if (!guess) return false;
  const norm = (s) => s.toLowerCase().replace(/[^a-z]/g, "");
  const right = norm(guess) === norm(g.word);
  g.guesses = [...g.guesses.slice(-11), { text: guess, right }];
  if (right) { g.solved = true; g.score[p]++; g.score[g.drawer]++; }
  return true;
}

// ---------- What each person gets to see ----------
// The secret word only goes to the drawer; answers stay hidden until both have answered.
function viewFor(g, viewerId) {
  if (!g) return null;
  if (g.kind === "questions") {
    const card = questionCard(g);
    const all = g.players.every((id) => g.answers[id] != null);
    return {
      kind: g.kind, players: g.players, deck: g.deck, deckName: g.deckName, card, matches: g.matches, played: g.played,
      answered: Object.fromEntries(g.players.map((id) => [id, g.answers[id] != null])),
      answers: all ? g.answers : (g.answers[viewerId] != null ? { [viewerId]: g.answers[viewerId] } : {}),
      revealed: all,
    };
  }
  if (g.kind === "draw") {
    const { word, strokes, ...rest } = g;
    const isDrawer = g.players[g.drawer] === viewerId;
    return { ...rest, word: isDrawer || g.solved ? word : null, hint: word.replace(/[a-z]/gi, "_ ").trim(), strokes };
  }
  return g;
}

// players: pick the starter plus one other person who's online.
function pickPlayers(room, starterId) {
  const others = [...room.members].filter(([id, m]) => id !== starterId && m.socketId).map(([id]) => id);
  return others.length ? [starterId, others[0]] : null;
}

module.exports = {
  GAMES, DECKS, viewFor, pickPlayers,
  start(kind, players, opts = {}) {
    if (kind === "connect4" || kind === "tictactoe") return newBoardGame(kind, players);
    if (kind === "questions") return newQuestions(players, opts.deck);
    if (kind === "draw") return newDraw(players);
    return null;
  },
  // Returns true if the game changed.
  act(g, who, action = {}) {
    if (!g) return false;
    const a = action.type;
    if (g.kind === "connect4" || g.kind === "tictactoe") {
      if (a === "move") return boardMove(g, who, action.index);
      if (a === "rematch" && (g.winner != null || g.draw)) { Object.assign(g, boardRematch(g)); return true; }
    }
    if (g.kind === "questions") {
      if (a === "answer") return questionAnswer(g, who, action.answer);
      if (a === "next") { g.at++; g.answers = {}; return true; }
      if (a === "deck") { const d = DECKS.questions.find((x) => x.id === action.deck); if (!d) return false; Object.assign(g, newQuestions(g.players, d.id)); return true; }
    }
    if (g.kind === "draw") {
      const isDrawer = g.players[g.drawer] === who;
      if (a === "guess") return drawGuess(g, who, action.text);
      if (a === "clear" && isDrawer) { g.strokes = []; return true; }
      if (a === "skip" && isDrawer && !g.solved) { g.solved = true; g.skipped = true; return true; }
      if (a === "next" && g.solved) { Object.assign(g, newDraw(g.players, g.round + 1, g.score)); return true; }
    }
    return false;
  },
  // A finished line from the drawer. Kept (up to a limit) so someone who reloads sees the drawing.
  stroke(g, who, s) {
    if (g?.kind !== "draw" || g.players[g.drawer] !== who || g.solved) return null;
    const pts = (Array.isArray(s?.p) ? s.p : []).slice(0, 400).map(Number).filter(Number.isFinite).map((n) => Math.max(0, Math.min(1000, Math.round(n))));
    if (pts.length < 2) return null;
    const clean = { p: pts, c: /^#[0-9a-f]{6}$/i.test(s?.c) ? s.c : "#1a1a1a", w: Math.max(2, Math.min(40, Number(s?.w) || 6)) };
    if (g.strokes.length < 600) g.strokes.push(clean);
    return clean;
  },
};
