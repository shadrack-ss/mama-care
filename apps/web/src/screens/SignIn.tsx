import { useState } from "react";
import { Button } from "../components/ui";
import { useApp } from "../state/app";

/** One-tap demo sign-in for reviewers. Build with VITE_DEMO_LOGIN=false before any real data is used. */
const DEMO_LOGIN = import.meta.env.VITE_DEMO_LOGIN !== "false";
const DEMO_PASSPHRASE = "mamacare-demo";

const DEMO = [
  ["KAM-001", "Prossy, nurse at Kamwokya HC III (sender)"],
  ["NAK-001", "Dr. Okello, Nakasero HC IV (receiving desk)"],
  ["ADM-001", "Facility administrator (two facilities)"],
  ["NEW-001", "Ruth, new phone awaiting approval"],
] as const;

function Passphrase({ value, onChange, autoFocus }: { value: string; onChange: (v: string) => void; autoFocus?: boolean }) {
  const [show, setShow] = useState(false);
  return (
    <div className="pass-wrap">
      <input type={show ? "text" : "password"} value={value} onChange={(e) => onChange(e.target.value)} autoComplete="current-password" minLength={8} autoFocus={autoFocus} required aria-label="Passphrase" />
      <button type="button" className="show-btn" onClick={() => setShow(!show)}>{show ? "Hide" : "Show"}</button>
    </div>
  );
}

/** Lean sign-in (Figma A1): staff ID or phone + passphrase. Role and facility come from the server (SDD 8.3). */
export function SignIn() {
  const { signIn } = useApp();
  const [identifier, setIdentifier] = useState("");
  const [passphrase, setPassphrase] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [demoBusy, setDemoBusy] = useState("");

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(""); setBusy(true);
    try { await signIn(identifier.trim(), passphrase); }
    catch (err) { setError((err as Error).message); }
    finally { setBusy(false); }
  }

  async function demoSignIn(id: string) {
    setError(""); setDemoBusy(id);
    try { await signIn(id, DEMO_PASSPHRASE); }
    catch (err) { setError((err as Error).message); }
    finally { setDemoBusy(""); }
  }

  return (
    <section className="signin">
      <div className="proto-banner">Prototype build · synthetic data only, no real patients</div>
      <img src="/logo-mark.svg" width={111} height={120} alt="Mama Care" className="signin-logo" />
      <h1 className="signin-title">Mama Care</h1>
      <p className="signin-sub">Sign in to your facility account</p>
      <form className="signin-card" onSubmit={submit}>
        <label>Staff ID or phone
          <input value={identifier} onChange={(e) => setIdentifier(e.target.value)} placeholder="e.g. NK-0417" autoComplete="username" autoCapitalize="characters" required />
        </label>
        <label>Passphrase<Passphrase value={passphrase} onChange={setPassphrase} /></label>
        {error && <p role="alert" className="error">{error}</p>}
        <Button type="submit" disabled={busy}>{busy ? "Signing in…" : "Sign in"}</Button>
        <p className="hint">Forgot your passphrase? Ask your facility administrator.</p>
      </form>
      <p className="note note--blue">Your role and facility are assigned by your administrator. You do not choose them here.</p>
      {!window.isSecureContext && (
        <p className="note note--amber" role="note">
          Demo mode: this page is on plain http, so the browser has no encryption API and data on this phone is saved <b>unencrypted</b>. Synthetic data only. For encrypted storage open the https:// address (<code>pnpm dev:web:lan</code>).
        </p>
      )}
      {DEMO_LOGIN && (
        <div className="demo-accounts">
          <strong>Tap to sign in · synthetic demo data</strong>
          {DEMO.map(([id, label]) => (
            <button key={id} type="button" className="demo-tap" disabled={!!demoBusy} onClick={() => void demoSignIn(id)}>
              <span><b>{id}</b><small>{label}</small></span><i>{demoBusy === id ? "Signing in…" : "Tap"}</i>
            </button>
          ))}
        </div>
      )}
    </section>
  );
}

/** Returning session (Figma A2). Unlocking needs no connection (SRS 5.4). */
export function Unlock() {
  const { unlock, signOut, session, membership, offline } = useApp();
  const [passphrase, setPassphrase] = useState("");
  const [error, setError] = useState("");
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    try { await unlock(passphrase); } catch (err) { setError((err as Error).message); }
  }
  const name = session?.user.name.replace(/^(Dr|Sr)\.\s*/, "").split(" ")[0] ?? "";
  return (
    <section className="signin">
      <div className="avatar-lg" aria-hidden="true">{(session?.user.name ?? "?").split(" ").map((n) => n[0]).join("").slice(0, 2)}</div>
      <h1 className="signin-title">Welcome back, {name}</h1>
      <p className="signin-sub">{membership?.facilityName} · {membership?.role === "CLINICAL" ? "Receiving clinician" : "Clinician"}</p>
      <form className="signin-card" onSubmit={submit}>
        <label>Passphrase<Passphrase value={passphrase} onChange={setPassphrase} autoFocus /></label>
        {error && <p role="alert" className="error">{error}</p>}
        <Button type="submit">Unlock</Button>
        <p className="hint">Locked after 5 minutes of no activity. Your data stays encrypted on this phone.</p>
      </form>
      {offline && <p className="note note--amber">Offline. Unsent referrals are safe on this phone.</p>}
      <button type="button" className="demo-toggle" onClick={signOut}>Not you? Sign out</button>
    </section>
  );
}
