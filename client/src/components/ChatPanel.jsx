import { useEffect, useRef } from "react";

// The room chat: messages, replies, and the box to type in. Used in two places:
// the side panel in the room, and the floating mini window (FloatingChat.jsx).
export default function ChatPanel({
  className = "chat", messages, selfId, peopleCount, chatSound, onToggleSound,
  replyTo, setReplyTo, draft, setDraft, onSend, headExtra, hidden,
}) {
  const inputRef = useRef(null);

  const send = (e) => {
    e.preventDefault();
    onSend();
    inputRef.current?.focus();
  };

  return (
    <aside className={className} aria-hidden={hidden || undefined}>
      <div className="chat-head">
        <h3>Lobby chat</h3>
        <span>{peopleCount} here</span>
        <button type="button" className={`sound-toggle ${chatSound ? "" : "off"}`} onClick={onToggleSound}
          aria-pressed={chatSound} title={chatSound ? "Message sounds on (click to mute)" : "Message sounds off (click to turn on)"}
          aria-label={chatSound ? "Mute message sounds" : "Turn on message sounds"}>
          <BellIcon off={!chatSound} />
        </button>
        {headExtra}
      </div>
      <ChatList messages={messages} selfId={selfId}
        onReply={(m) => { setReplyTo(m); inputRef.current?.focus(); }} />
      {replyTo && (
        <div className="reply-bar">
          <span className="reply-bar-text">
            Replying to <b style={{ color: replyTo.color }}>{replyTo.from === selfId ? "yourself" : replyTo.name}</b>
            <span className="reply-bar-quote">{replyTo.text}</span>
          </span>
          <button type="button" onClick={() => setReplyTo(null)} aria-label="Cancel reply">✕</button>
        </div>
      )}
      <form className="chat-form" onSubmit={send}>
        <input ref={inputRef} value={draft} onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Escape" && replyTo) setReplyTo(null); }}
          placeholder={replyTo ? `Reply to ${replyTo.from === selfId ? "yourself" : replyTo.name}…` : "Say something…"} maxLength={500} />
        <button className="btn btn-primary btn-sm" type="submit">Send</button>
      </form>
    </aside>
  );
}

export function ChatList({ messages, selfId, onReply }) {
  const endRef = useRef(null);
  const listRef = useRef(null);

  // Tapping a quote scrolls to the original message and briefly highlights it.
  const jumpTo = (id) => {
    const el = listRef.current?.querySelector(`[data-msg="${CSS.escape(id)}"]`);
    if (!el) return;
    el.scrollIntoView({ behavior: "smooth", block: "center" });
    el.classList.remove("flash");
    void el.offsetWidth; // restart the highlight if it's tapped twice
    el.classList.add("flash");
    setTimeout(() => el.classList.remove("flash"), 1600);
  };
  // Braces matter: an effect may only return a cleanup function. Newer Chrome makes
  // scrollIntoView return a Promise, which React would later try to call and crash.
  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages]);
  return (
    <div className="chat-list" ref={listRef}>
      {messages.length === 0 && <p className="chat-empty">No messages yet. Say hi 👋</p>}
      {messages.map((m) =>
        m.kind === "system" ? (
          <p key={m.id} className="msg-system">{m.text}</p>
        ) : (
          <div key={m.id} className={`msg-row ${m.from === selfId ? "mine" : ""}`}>
            <div className={`msg ${m.from === selfId ? "mine" : ""}`} data-msg={m.id}>
              <span className="msg-name" style={{ color: m.color }}>{m.from === selfId ? "You" : m.name}</span>
              {m.reply && (
                <button type="button" className="msg-quote" style={{ "--qc": m.reply.color }} onClick={() => jumpTo(m.reply.id)}
                  title="Show the original message">
                  <b>{m.reply.from === selfId ? "You" : m.reply.name}</b>
                  <span>{m.reply.text}</span>
                </button>
              )}
              <p>{m.text}</p>
            </div>
            <button type="button" className="msg-reply-btn" onClick={() => onReply(m)}
              aria-label={`Reply to ${m.from === selfId ? "your message" : m.name}`} title="Reply">↩</button>
          </div>
        )
      )}
      <div ref={endRef} />
    </div>
  );
}

export function BellIcon({ off }) {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" />
      <path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" />
      {off && <path d="M3 3l18 18" />}
    </svg>
  );
}
