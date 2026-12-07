import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { getSignupConfig, signIn, signOut, useAccount } from "../account.js";
import { LoloMark } from "./LoloTab.jsx";

// Sign in / create an account. Kept simple: a username, the name people see, and a password.
// Signed in, Lolo's taste, your chats with her, My list and recent rooms are saved to your account.
export default function AccountPage() {
  const { user, loaded } = useAccount();
  const navigate = useNavigate();
  const [mode, setMode] = useState("login");
  const [config, setConfig] = useState({ needsCode: false });
  const [form, setForm] = useState({ username: "", displayName: "", password: "", code: "" });
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => { getSignupConfig().then(setConfig).catch(() => {}); }, []);
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      await signIn(mode, mode === "signup" ? form : { username: form.username, password: form.password });
      navigate("/lolo");
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  if (!loaded) return <div className="account-page"><p className="hint">One moment…</p></div>;

  if (user) {
    return (
      <div className="account-page">
        <section className="account-card">
          <div className="avatar big" aria-hidden="true">{user.displayName.slice(0, 1).toUpperCase()}</div>
          <h1>Hi, {user.displayName}</h1>
          <p className="lede">You're signed in as <b>@{user.username}</b>. Lolo's taste, your chats with her, My list and your recent rooms are saved to this account, so they're there on any device.</p>
          <div className="account-actions">
            <Link className="btn btn-primary" to="/lolo">Talk to Lolo</Link>
            <Link className="btn btn-ghost" to="/together">Start a room</Link>
            <button className="btn btn-ghost" onClick={() => signOut()}>Sign out</button>
          </div>
          {config.storage === "file" && (
            <p className="hint small">Heads-up for whoever runs Matinée: the server is saving to a file. On Render's free plan that file is wiped on each deploy. Add a free DATABASE_URL (see README) to keep accounts for good.</p>
          )}
        </section>
      </div>
    );
  }

  return (
    <div className="account-page">
      <section className="account-card">
        <LoloMark size={56} />
        <h1>{mode === "login" ? "Welcome back" : "Make your account"}</h1>
        <p className="lede">{mode === "login" ? "Sign in and Lolo remembers your taste, your chats and your list on every device." : "Takes ten seconds. Your taste and chats with Lolo get saved, so they survive everything."}</p>

        <div className="seg" role="tablist" aria-label="Sign in or sign up">
          <button role="tab" aria-selected={mode === "login"} className={mode === "login" ? "on" : ""} onClick={() => { setMode("login"); setError(""); }}>Sign in</button>
          <button role="tab" aria-selected={mode === "signup"} className={mode === "signup" ? "on" : ""} onClick={() => { setMode("signup"); setError(""); }}>New account</button>
        </div>

        <form className="account-form" onSubmit={submit}>
          <label className="afield">Username
            <input value={form.username} onChange={set("username")} autoComplete="username" autoCapitalize="none" required placeholder="e.g. poucouuu" />
          </label>
          {mode === "signup" && (
            <label className="afield">Your name (what others see)
              <input value={form.displayName} onChange={set("displayName")} maxLength={24} required placeholder="e.g. Poucouuu" />
            </label>
          )}
          <label className="afield">Password
            <input type="password" value={form.password} onChange={set("password")} autoComplete={mode === "signup" ? "new-password" : "current-password"} minLength={mode === "signup" ? 6 : undefined} required />
          </label>
          {mode === "signup" && config.needsCode && (
            <label className="afield">Invite code
              <input value={form.code} onChange={set("code")} required placeholder="Ask whoever set up Matinée" />
            </label>
          )}
          {error && <p className="form-error" role="alert">{error}</p>}
          <button className="btn btn-primary btn-lg" disabled={busy}>{busy ? "One moment…" : mode === "login" ? "Sign in" : "Create account"}</button>
        </form>
        <p className="hint small">No account? Everything still works, it's just saved on this device only.</p>
      </section>
    </div>
  );
}
