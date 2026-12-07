import { useEffect, useState } from "react";
import { API } from "../socket.js";
import { Link } from "react-router-dom";
import { loloPost, tasteForServer, useCatalog, useLoloTaste, useMyList } from "../catalog.js";
import { LoloMark } from "./LoloTab.jsx";
import Hero from "../components/Hero.jsx";
import { Row } from "../components/Rows.jsx";
import SetupNotice from "../components/SetupNotice.jsx";

export default function HomeTab() {
  const { data, error } = useCatalog("/list/trending-today");
  const { list } = useMyList();

  if (error) {
    return (
      <>
        <div className="hero hero-empty" />
        <SetupNotice error={error} />
        {list.length > 0 && <Row title="My list" items={list} />}
      </>
    );
  }

  return (
    <>
      <Hero items={data?.results} />
      <div className="rows">
        <LoloRow />
        {list.length > 0 && <Row title="My list" items={list} />}
        <StreamingRow />
        <Row title="Trending this week" path="/list/trending-movies" />
        <Row title="New in cinemas" path="/list/now-playing" />
        <Row title="Coming soon" path="/list/upcoming" />
        <Row title="Shows everyone's watching" path="/list/trending-tv" />
        <Row title="All-time favourites" path="/list/top-movies" />
      </div>
    </>
  );
}

// Lolo's picks for her, right on Home. Before the quiz, a short invitation instead.
let cachedPicks = null; // once per visit, so going back and forth doesn't re-fetch
function LoloRow() {
  const lolo = useLoloTaste();
  const [items, setItems] = useState(cachedPicks);

  useEffect(() => {
    if (!lolo.ready || cachedPicks) return;
    loloPost("/picks", { taste: tasteForServer(lolo.taste), mood: "tonight" })
      .then(({ results }) => { cachedPicks = results; setItems(results); })
      .catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lolo.ready]);

  if (!lolo.ready) {
    return (
      <section className="lolo-invite">
        <LoloMark size={44} />
        <p><b>Not sure what to watch?</b> Lolo learns your taste in two minutes and picks for you.</p>
        <Link className="btn btn-primary btn-sm" to="/lolo">Meet Lolo</Link>
      </section>
    );
  }
  if (!items?.length) return null;
  return <Row title="Lolo picked these for you" items={items} note={<Link to="/lolo" className="row-link">Ask Lolo for more</Link>} />;
}

// Recent, well-rated movies you can stream now on Netflix, Prime Video, Disney+ and co.
let cachedStreaming = null;
function StreamingRow() {
  const [items, setItems] = useState(cachedStreaming);
  useEffect(() => {
    if (cachedStreaming) return;
    fetch(`${API}/api/lolo/streaming`).then((r) => (r.ok ? r.json() : null))
      .then((d) => { if (d?.results?.length) { cachedStreaming = d.results; setItems(d.results); } })
      .catch(() => {});
  }, []);
  if (!items?.length) return null;
  return <Row title="New on Netflix & more" items={items}
    note={<span className="row-note-small">Streaming info from <a href="https://www.justwatch.com" target="_blank" rel="noreferrer">JustWatch</a></span>} />;
}
