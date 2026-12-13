import { useState } from "react";
import { PASSPHRASE_MIN_LENGTH } from "@mama-care/shared";
import { useApp } from "../state/app";
import { AuthLayout } from "./SignInPage";
import { Icon } from "./Icon";

/**
 * First sign-in after an invite (or an administrator's reset): the temporary passphrase only opens this step.
 * The server refuses every other route until the user has chosen their own, so it cannot be skipped.
 */
export function SetPassphrase() {
  const { session, changePassphrase, knowsTemporary, signOut } = useApp();
  const [temp, setTemp] = useState("");
  const [next, setNext] = useState("");
  const [again, setAgain] = useState("");
  const [show, setShow] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const tooShort = next.length > 0 && next.length < PASSPHRASE_MIN_LENGTH;
  const mismatch = again.length > 0 && next !== again;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    if (next.length < PASSPHRASE_MIN_LENGTH) return setError(`Use at least ${PASSPHRASE_MIN_LENGTH} characters.`);
    if (next !== again) return setError("The two passphrases do not match.");
    setBusy(true);
    try { await changePassphrase(next, knowsTemporary ? undefined : temp); }
    catch (err) { setError((err as Error).message); }
    finally { setBusy(false); }
  }

  return (
    <AuthLayout>
      <h1>Choose your passphrase</h1>
      <p className="rd-auth__sub">
        Welcome{session ? `, ${session.user.name.split(" ")[0]}` : ""}. The passphrase you were given is temporary. Set your own to continue.
      </p>
      <form className="rd-auth__fields" onSubmit={submit} noValidate>
        {!knowsTemporary && (
          <label>Temporary passphrase
            <input type={show ? "text" : "password"} value={temp} onChange={(e) => setTemp(e.target.value)} autoComplete="current-password" required />
          </label>
        )}
        <label>New passphrase
          <span className="rd-auth__pass">
            <input type={show ? "text" : "password"} value={next} onChange={(e) => setNext(e.target.value)} autoComplete="new-password" aria-invalid={tooShort} required />
            <button type="button" onClick={() => setShow(!show)}>{show ? "Hide" : "Show"}</button>
          </span>
          <small className={tooShort ? "rd-auth__error-text" : undefined}>At least {PASSPHRASE_MIN_LENGTH} characters. A few words you will remember works well.</small>
        </label>
        <label>Type it again
          <input type={show ? "text" : "password"} value={again} onChange={(e) => setAgain(e.target.value)} autoComplete="new-password" aria-invalid={mismatch} required />
        </label>
        {error && <p role="alert" className="rd-auth__error"><Icon name="alert" size={16} />{error}</p>}
        <button type="submit" className="rd-btn rd-btn--primary rd-btn--lg" disabled={busy}>{busy ? "Saving…" : "Save and continue"}</button>
        <button type="button" className="rd-auth__switch" onClick={signOut}><span>Not you? <b>Sign out</b></span></button>
      </form>
    </AuthLayout>
  );
}
