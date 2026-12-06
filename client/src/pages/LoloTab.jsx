import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { API } from "../socket.js";
import { createRoom, loloPost, tasteForServer, useCatalog, useLoloTaste } from "../catalog.js";
import { useOpenDetails } from "../components/Rows.jsx";
import SetupNotice from "../components/SetupNotice.jsx";

// Lolo: a movie-picking friend that learns her taste.
// First a short quiz (genres + three rounds of posters), then a chat: "what should I watch tonight?"

export function LoloMark({ size = 40 }) {
  // Lolo's face: the two O's of the name are the eyes.
  return (
    <svg width={size} height={size} viewBox="0 0 40 40" aria-hidden="true" className="lolo-mark">
      <circle cx="20" cy="20" r="19" fill="var(--brass)" />
      <circle cx="14" cy="17" r="4.2" fill="none" stroke="var(--ink)" strokeWidth="2.6" />
      <circle cx="26" cy="17" r="4.2" fill="none" stroke="var(--ink)" strokeWidth="2.6" />
      <path d="M14 27c3.5 3 8.5 3 12 0" fill="none" stroke="var(--ink)" strokeWidth="2.6" strokeLinecap="round" />
    </svg>
  );
}

export default function LoloTab() {
  const [status, setStatus] = useState(null); // { ai, catalog } from the server
  const lolo = useLoloTaste();
  // Stay in the quiz until she finishes it (picking genres alone already counts as "ready").
  const [quiz, setQuiz] = useState(() => !lolo.ready);
  const [firstAsk, setFirstAsk] = useState(null);

  useEffect(() => {
    fetch(`${API}/api/lolo/status`).then((r) => r.json()).then(setStatus).catch(() => setStatus({ ai: false, catalog: false, offline: true }));
  }, []);

  if (!status) return <div className="lolo-page"><p className="hint">Waking Lolo up…</p></div>;
  if (!status.catalog) {
    return (
      <div className="lolo-page">
        <SetupNotice error={status.offline ? { code: "network", message: "Can't reach the Matinée server." } : { code: "not_configured" }} />
      </div>
    );
  }

  if (quiz || !lolo.ready) {
    return (
      <div className="lolo-page">
        <TasteQuiz lolo={lolo} onDone={() => { setQuiz(false); setFirstAsk("What should I watch tonight?"); }}
          onCancel={lolo.ready ? () => setQuiz(false) : null} />
      </div>
    );
  }

  return (
    <div className="lolo-page">
      <LoloChat lolo={lolo} ai={status.ai} firstAsk={firstAsk} onAsked={() => setFirstAsk(null)} onRetakeQuiz={() => setQuiz(true)} />
    </div>
  );
}

// ---------------------------------------------------------------- Quiz
const ROUNDS = 3;

function TasteQuiz({ lolo, onDone, onCancel }) {
  const genreData = useCatalog("/genres");
  const [step, setStep] = useState(0); // 0 = genres, 1..ROUNDS = poster rounds
  const [genreState, setGenreState] = useState(() => {
    const s = {};
    lolo.taste.lovedGenres.forEach((g) => { s[g.id] = "love"; });
    lolo.taste.avoidGenres.forEach((g) => { s[g.id] = "avoid"; });
    return s;
  });
  const [movies, setMovies] = useState([]);
  const [marks, setMarks] = useState({}); // movieId -> "love" | "no"
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const shown = useRef(new Set(lolo.taste.likes.map((m) => m.id)));

  const genres = genreData.data?.movie || [];
  const cycle = (id) => setGenreState((s) => ({ ...s, [id]: s[id] === "love" ? "avoid" : s[id] === "avoid" ? undefined : "love" }));

  const loadRound = async (round, likeIds) => {
    setLoading(true);
    setError("");
    const love = Object.entries(genreState).filter(([, v]) => v === "love").map(([id]) => id);
    const qs = new URLSearchParams({ round, love: love.join(","), likes: likeIds.join(","), exclude: [...shown.current].join(",") });
    try {
      const res = await fetch(`${API}/api/lolo/quiz?${qs}`);
      const data = await res.json();
      if (!res.ok) throw new Error(data.message || "Couldn't load movies.");
      data.results.forEach((m) => shown.current.add(m.id));
      setMovies(data.results);
      setMarks({});
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  };

  const finishGenres = () => {
    const pick = (v) => genres.filter((g) => genreState[g.id] === v).map(({ id, name }) => ({ id, name }));
    lolo.setGenres(pick("love"), pick("avoid"));
    setStep(1);
    loadRound(1, lolo.taste.likes.map((m) => m.id));
  };

  const finishRound = () => {
    const loved = movies.filter((m) => marks[m.id] === "love");
    loved.forEach(lolo.love);
    movies.filter((m) => marks[m.id] === "no").forEach(lolo.notForMe);
    const likeIds = [...lolo.taste.likes.map((m) => m.id), ...loved.map((m) => m.id)];
    if (step >= ROUNDS) return onDone();
    setStep(step + 1);
    loadRound(step + 1, likeIds);
  };

  const toggle = (id, kind) => setMarks((m) => ({ ...m, [id]: m[id] === kind ? undefined : kind }));
  const lovedThisRound = Object.values(marks).filter((v) => v === "love").length;

  return (
    <section className="quiz" aria-label="Teach Lolo your taste">
      <div className="quiz-head">
        <LoloMark size={48} />
        <div>
          <p className="quiz-step">Step {step + 1} of {ROUNDS + 1}</p>
          <h1>{step === 0 ? "What do you love watching?" : step === 1 ? "Which of these did you love?" : "A few more, based on what you picked"}</h1>
          <p className="lede">
            {step === 0
              ? "Tap a genre once if you love it, twice if it's not for you. Skip any you don't mind either way."
              : "Tap the ones you loved. Mark the ones you didn't like with ✕. Leave the ones you haven't seen."}
          </p>
        </div>
        {onCancel && <button className="btn btn-ghost btn-sm quiz-cancel" onClick={onCancel}>Cancel</button>}
      </div>

      {step === 0 ? (
        <div className="genre-picker">
          {genreData.error ? <SetupNotice error={genreData.error} /> : genres.map((g) => (
            <button key={g.id} className={`genre-chip ${genreState[g.id] || ""}`} onClick={() => cycle(g.id)}
              aria-pressed={!!genreState[g.id]} aria-label={`${g.name}${genreState[g.id] === "love" ? ", loved" : genreState[g.id] === "avoid" ? ", not for me" : ""}`}>
              {genreState[g.id] === "love" ? "♥ " : genreState[g.id] === "avoid" ? "✕ " : ""}{g.name}
            </button>
          ))}
        </div>
      ) : loading ? (
        <p className="hint">Finding movies for you…</p>
      ) : error ? (
        <p className="hint">{error} <button className="btn btn-ghost btn-sm" onClick={() => loadRound(step, lolo.taste.likes.map((m) => m.id))}>Try again</button></p>
      ) : (
        <div className="quiz-grid">
          {movies.map((m) => (
            <div key={m.id} className={`quiz-card ${marks[m.id] || ""}`}>
              <button className="quiz-poster" onClick={() => toggle(m.id, "love")} aria-pressed={marks[m.id] === "love"}
                aria-label={`${m.title}${m.year ? ` (${m.year})` : ""}: ${marks[m.id] === "love" ? "loved" : "tap if you loved it"}`}>
                <img src={m.poster} alt="" loading="lazy" />
                {marks[m.id] === "love" && <span className="quiz-badge love">♥</span>}
                {marks[m.id] === "no" && <span className="quiz-badge no">✕</span>}
              </button>
              <span className="quiz-title">{m.title}{m.year ? <small> {m.year}</small> : null}</span>
              <button className="quiz-no" onClick={() => toggle(m.id, "no")} aria-pressed={marks[m.id] === "no"}>✕ Not for me</button>
            </div>
          ))}
        </div>
      )}

      <div className="quiz-foot">
        {step > 0 && <span className="hint">{lovedThisRound ? `${lovedThisRound} loved this round` : "Haven't seen these? Skip ahead."}</span>}
        <button className="btn btn-primary" onClick={step === 0 ? finishGenres : finishRound} disabled={loading || (step === 0 && genreData.loading)}>
          {step === 0 ? "Next" : step >= ROUNDS ? "Done, ask Lolo" : "Next round"}
        </button>
      </div>
    </section>
  );
}

// ---------------------------------------------------------------- Chat
const CHAT_KEY = "matinee-lolo-chat";
const IDEAS = [
  { label: "What should I watch tonight?", mood: "tonight" },
  { label: "Something trending", mood: "trending" },
  { label: "Make me laugh", mood: "laugh" },
  { label: "What's new in cinemas?", mood: "new" },
  { label: "Surprise me", mood: "surprise" },
];

function LoloChat({ lolo, ai, firstAsk, onAsked, onRetakeQuiz }) {
  const name = (() => { try { return localStorage.getItem("matinee-name") || ""; } catch { return ""; } })();
  const [messages, setMessages] = useState(() => {
    try { return JSON.parse(sessionStorage.getItem(CHAT_KEY)) || []; } catch { return []; }
  });
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const endRef = useRef(null);

  useEffect(() => {
    try { sessionStorage.setItem(CHAT_KEY, JSON.stringify(messages.slice(-30))); } catch { /* fine */ }
    endRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [messages]);

  // Quick picks without the AI (also the fallback when the AI isn't set up).
  const quick = async (mood, label) => {
    setMessages((m) => [...m, { role: "user", text: label }]);
    setBusy(true);
    try {
      const { results } = await loloPost("/picks", { taste: tasteForServer(lolo.taste), mood });
      setMessages((m) => [...m, { role: "lolo", text: results.length ? "Here's what I'd pick for you:" : "I couldn't find anything new for you. Try another idea?", picks: results }]);
    } catch (e) {
      setMessages((m) => [...m, { role: "lolo", text: e.message, error: true }]);
    } finally {
      setBusy(false);
    }
  };

  const ask = async (text) => {
    const t = text.trim();
    if (!t || busy) return;
    if (!ai) {
      const idea = IDEAS.find((i) => i.label === t);
      return quick(idea?.mood || "tonight", t);
    }
    const next = [...messages, { role: "user", text: t }];
    setMessages(next);
    setDraft("");
    setBusy(true);
    try {
      // Lolo sees the conversation as text; picks it showed are summarised by title.
      const history = next.filter((m) => !m.error).map((m) => ({
        role: m.role,
        text: m.picks?.length ? `${m.text}\n(Showed: ${m.picks.map((p) => `${p.title} (${p.year || "?"})`).join(", ")})` : m.text,
      }));
      const res = await loloPost("/chat", { messages: history, taste: tasteForServer(lolo.taste) });
      if (res.notes?.length) lolo.addNotes(res.notes);
      setMessages((m) => [...m, { role: "lolo", text: res.text, picks: res.picks, notes: res.notes }]);
    } catch (e) {
      if (e.code === "ai_not_configured") return quick("tonight", t);
      setMessages((m) => [...m, { role: "lolo", text: e.message, error: true }]);
    } finally {
      setBusy(false);
    }
  };

  // Coming straight from the quiz: ask the first question for her.
  useEffect(() => {
    if (firstAsk) {
      onAsked();
      ask(firstAsk);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [firstAsk]);

  const lastLiked = lolo.taste.likes[lolo.taste.likes.length - 1];
  const ideas = ai && lastLiked ? [...IDEAS.slice(0, 2), { label: `Something like ${lastLiked.title}` }, ...IDEAS.slice(2)] : IDEAS;

  return (
    <div className="lolo-layout">
      <section className="lolo-chat" aria-label="Chat with Lolo">
        <div className="lolo-chat-head">
          <LoloMark size={44} />
          <div>
            <h1>Lolo</h1>
            <p>Your movie-picking friend. {ai ? "Ask for anything: a mood, a genre, something like a movie you love." : "Tap an idea and Lolo picks from your taste."}</p>
          </div>
        </div>

        <div className="lolo-thread">
          <div className="lolo-msg lolo">
            <p>Hey{name ? ` ${name}` : ""}! Tell me what you're in the mood for, or tap an idea below.</p>
          </div>
          {messages.map((m, i) => (
            <div key={i} className={`lolo-msg ${m.role}${m.error ? " error" : ""}`}>
              {m.text && <p>{m.text}</p>}
              {m.notes?.length > 0 && <p className="lolo-noted">Noted: {m.notes.join("; ")}</p>}
              {m.picks?.length > 0 && (
                <div className="pick-cards">
                  {m.picks.map((p) => <PickCard key={p.id} pick={p} lolo={lolo} />)}
                </div>
              )}
            </div>
          ))}
          {busy && <div className="lolo-msg lolo typing" aria-live="polite"><p>Lolo is looking…</p></div>}
          <div ref={endRef} />
        </div>

        <div className="lolo-ideas">
          {ideas.map((i) => (
            <button key={i.label} className="idea" onClick={() => ask(i.label)} disabled={busy}>{i.label}</button>
          ))}
        </div>

        {ai ? (
          <form className="lolo-input" onSubmit={(e) => { e.preventDefault(); ask(draft); }}>
            <input value={draft} onChange={(e) => setDraft(e.target.value)} maxLength={500}
              placeholder="Ask Lolo… e.g. “a cosy romance, not too long”" aria-label="Ask Lolo" />
            <button className="btn btn-primary" type="submit" disabled={busy || !draft.trim()}>Ask</button>
          </form>
        ) : (
          <p className="hint lolo-off">Lolo's chat turns on once the server has an Anthropic API key. Until then, the ideas above give picks from your taste.</p>
        )}
      </section>

      <TasteSummary lolo={lolo} onRetakeQuiz={onRetakeQuiz} />
    </div>
  );
}

function PickCard({ pick, lolo }) {
  const navigate = useNavigate();
  const open = useOpenDetails();
  const [busy, setBusy] = useState(false);
  const loved = lolo.taste.likes.some((m) => m.id === pick.id);
  const nope = lolo.taste.dislikes.some((m) => m.id === pick.id);

  const watchTogether = async () => {
    setBusy(true);
    lolo.love(pick); // choosing to watch it tells Lolo she's into it
    try {
      navigate(`/room/${await createRoom(pick)}`);
    } catch {
      setBusy(false);
    }
  };

  return (
    <article className={`pick-card ${nope ? "nope" : ""}`}>
      <button className="pick-poster" onClick={() => open(pick)} aria-label={`More about ${pick.title}`}>
        {pick.poster ? <img src={pick.poster} alt="" loading="lazy" /> : <span className="poster-fallback">{pick.title}</span>}
      </button>
      <div className="pick-body">
        <h3>{pick.title}</h3>
        <p className="hero-meta">
          {pick.rating ? <span className="stars">★ {pick.rating.toFixed(1)}</span> : null}
          {pick.year ? <span>{pick.year}</span> : null}
        </p>
        {pick.why && <p className="pick-why">{pick.why}</p>}
        <div className="pick-actions">
          <button className="btn btn-primary btn-sm" onClick={watchTogether} disabled={busy}>{busy ? "Opening…" : "Watch together"}</button>
          <button className={`icon-toggle small ${loved ? "on" : ""}`} onClick={() => (loved ? lolo.unlike(pick.id) : lolo.love(pick))}
            aria-pressed={loved} title={loved ? "You love this" : "Love it: Lolo learns from this"} aria-label={loved ? "Loved" : "Love it"}>{loved ? "♥" : "♡"}</button>
          <button className={`icon-toggle small ${nope ? "on-no" : ""}`} onClick={() => (nope ? lolo.undislike(pick.id) : lolo.notForMe(pick))}
            aria-pressed={nope} title="Not for me: Lolo won't suggest things like this as much" aria-label="Not for me">✕</button>
        </div>
      </div>
    </article>
  );
}

function TasteSummary({ lolo, onRetakeQuiz }) {
  const { taste } = lolo;
  const [confirm, setConfirm] = useState(false);
  return (
    <aside className="taste" aria-label="What Lolo knows about you">
      <h2>What Lolo knows about you</h2>
      {taste.lovedGenres.length > 0 && (
        <>
          <h3>You love</h3>
          <ul className="chips">{taste.lovedGenres.map((g) => <li key={g.id}>{g.name}</li>)}</ul>
        </>
      )}
      {taste.avoidGenres.length > 0 && (
        <>
          <h3>Not your thing</h3>
          <ul className="chips muted">{taste.avoidGenres.map((g) => <li key={g.id}>{g.name}</li>)}</ul>
        </>
      )}
      {taste.likes.length > 0 && (
        <>
          <h3>Movies you loved ({taste.likes.length})</h3>
          <ul className="taste-movies">
            {[...taste.likes].reverse().slice(0, 12).map((m) => (
              <li key={m.id} title={`${m.title}${m.year ? ` (${m.year})` : ""}`}>
                {m.poster ? <img src={m.poster} alt="" /> : <span className="poster-fallback">{m.title}</span>}
                <button onClick={() => lolo.unlike(m.id)} aria-label={`Remove ${m.title}`}>✕</button>
              </li>
            ))}
          </ul>
        </>
      )}
      {taste.notes.length > 0 && (
        <>
          <h3>Things you told Lolo</h3>
          <ul className="taste-notes">
            {taste.notes.map((n) => (
              <li key={n}>{n} <button onClick={() => lolo.removeNote(n)} aria-label={`Forget: ${n}`}>✕</button></li>
            ))}
          </ul>
        </>
      )}
      <p className="hint small">Saved on this device only. Every ♥ and ✕ on a pick teaches Lolo a little more.</p>
      <div className="taste-actions">
        <button className="btn btn-ghost btn-sm" onClick={onRetakeQuiz}>Retake the quiz</button>
        {confirm ? (
          <button className="btn btn-danger btn-sm" onClick={() => { lolo.reset(); setConfirm(false); onRetakeQuiz(); }}>Yes, forget it all</button>
        ) : (
          <button className="btn btn-ghost btn-sm" onClick={() => setConfirm(true)}>Start over</button>
        )}
      </div>
    </aside>
  );
}
