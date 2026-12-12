import { useState } from "react";
import { Button } from "../components/ui";
import { useApp } from "../state/app";

const DEMO = [
  ["KAM-001", "Prossy, nurse at Kamwokya HC III (sender)"],
  ["NAK-001", "Dr. Okello, Nakasero HC IV (receiving desk)"],
  ["ADM-001", "Facility administrator (two facilities)"],
  ["NEW-001", "Ruth, new phone awaiting approval"],
] as const;

/** Staff ID or phone + passphrase. Role and facility come from the server (SDD 8.3). */
export function SignIn() {
  const { signIn } = useApp();
  const [identifier, setIdentifier] = useState("");
  const [passphrase, setPassphrase] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(""); setBusy(true);
    try { await signIn(identifier.trim(), passphrase); }
    catch (err) { setError((err as Error).message); }
    finally { setBusy(false); }
  }

  return (
    <section className="signin-card">
      <div className="logo-mark" aria-hidden="true">MC</div>
      <p className="eyebrow">Uganda maternal care network</p>
      <h1>Welcome to Mama Care</h1>
      <p className="muted">Sign in with your staff ID or phone number.</p>
      <form onSubmit={submit}>
        <label>Staff ID or phone
          <input value={identifier} onChange={(e) => setIdentifier(e.target.value)} autoComplete="username" autoCapitalize="characters" required />
        </label>
        <label>Passphrase
          <input type="password" value={passphrase} onChange={(e) => setPassphrase(e.target.value)} autoComplete="current-password" minLength={8} required />
        </label>
        {error && <p role="alert" className="error">{error}</p>}
        <Button type="submit" disabled={busy}>{busy ? "Signing in…" : "Sign in"}</Button>
      </form>
      <div className="demo-accounts">
        <strong>Demo accounts (synthetic data only)</strong>
        {DEMO.map(([id, label]) => (
          <button key={id} type="button" onClick={() => { setIdentifier(id); setPassphrase("mamacare-demo"); }}>{id}: {label}</button>
        ))}
      </div>
    </section>
  );
}

/** Shown after the idle lock; unlocking needs no connection (SRS 5.4). */
export function Unlock() {
  const { unlock, signOut, session } = useApp();
  const [passphrase, setPassphrase] = useState("");
  const [error, setError] = useState("");
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    try { await unlock(passphrase); } catch (err) { setError((err as Error).message); }
  }
  return (
    <section className="signin-card">
      <div className="logo-mark" aria-hidden="true">MC</div>
      <h1>Phone locked</h1>
      <p className="muted">Locked after 5 minutes idle. {session?.user.name}, enter your passphrase. Unsent referrals are safe on this phone.</p>
      <form onSubmit={submit}>
        <label>Passphrase
          <input type="password" value={passphrase} onChange={(e) => setPassphrase(e.target.value)} autoComplete="current-password" autoFocus required />
        </label>
        {error && <p role="alert" className="error">{error}</p>}
        <Button type="submit">Unlock</Button>
        <Button type="button" variant="outline" onClick={signOut}>Sign out</Button>
      </form>
    </section>
  );
}
