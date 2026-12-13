import { useState } from "react";
import { useApp } from "../state/app";
import { Icon } from "./Icon";
import { AuthLayout } from "./SignInPage";

const roleLabel = (r?: string) => (r === "CLINICAL" ? "Receiving clinician" : r === "ADMIN" ? "Administrator" : "Nurse");

/** Idle lock: the data on this device stays encrypted until the passphrase is entered again. */
export function UnlockScreen() {
  const { unlock, signOut, session, membership, offline } = useApp();
  const [passphrase, setPassphrase] = useState("");
  const [show, setShow] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const first = session?.user.name.replace(/^(Dr|Sr)\.\s*/, "").split(" ")[0] ?? "";
  async function submit(e: React.FormEvent) {
    e.preventDefault(); setError(""); setBusy(true);
    try { await unlock(passphrase); } catch (err) { setError((err as Error).message); } finally { setBusy(false); }
  }
  return (
    <AuthLayout>
      <h1>Welcome back, {first}</h1>
      <p className="rd-auth__sub">{membership?.facilityName} · {roleLabel(membership?.role)}. Locked after 5 minutes without activity.</p>
      <form className="rd-auth__fields" onSubmit={submit}>
        <label>Passphrase
          <span className="rd-auth__pass">
            <input type={show ? "text" : "password"} value={passphrase} onChange={(e) => setPassphrase(e.target.value)} autoComplete="current-password" autoFocus required />
            <button type="button" onClick={() => setShow(!show)}>{show ? "Hide" : "Show"}</button>
          </span>
        </label>
        {error && <p role="alert" className="rd-auth__error"><Icon name="alert" size={16} />{error}</p>}
        <button type="submit" className="rd-btn rd-btn--primary rd-btn--lg" disabled={busy}>{busy ? "Unlocking…" : "Unlock"}</button>
        {offline && <p className="rd-auth__hint">Offline. Anything not yet sent is safe on this device.</p>}
        <button type="button" className="rd-auth__switch" onClick={signOut}><span>Not you? <b>Sign out</b></span></button>
      </form>
    </AuthLayout>
  );
}

/** One session, a different role at each facility. The server checks access on every request. */
export function ChooseFacilityScreen() {
  const { session, setFacility, membership } = useApp();
  const [picked, setPicked] = useState(membership?.facilityId ?? session!.memberships[0]!.facilityId);
  return (
    <AuthLayout>
      <h1>Choose facility</h1>
      <p className="rd-auth__sub">You work at {session!.memberships.length} facilities. Your role can differ at each one.</p>
      <div className="rd-auth__fields">
        <div className="rd-pick rd-pick--stack" role="radiogroup" aria-label="Facility">
          {session!.memberships.map((m) => (
            <button key={m.facilityId} type="button" role="radio" aria-checked={picked === m.facilityId} onClick={() => setPicked(m.facilityId)}>
              <span className="rd-fac__radio" /><span><strong>{m.facilityName}</strong><small>{roleLabel(m.role)}</small></span>
            </button>
          ))}
        </div>
        <button type="button" className="rd-btn rd-btn--primary rd-btn--lg" onClick={() => setFacility(picked)}>Continue</button>
      </div>
    </AuthLayout>
  );
}

/** Shown once to hospital staff: urgent referrals arrive as an alert even when the app is closed. */
export function AlertsPrompt({ onDone }: { onDone: () => void }) {
  return (
    <AuthLayout>
      <span className="rd-auth__bell"><Icon name="bell" size={26} /></span>
      <h1>Turn on referral alerts</h1>
      <p className="rd-auth__sub">When a clinic refers a mother to you, this device alerts you at once, even when Mama Care is closed.</p>
      <ul className="rd-auth__ticks">
        <li><Icon name="check" size={15} />Alerts carry the clinic name and a reference code only, never patient details</li>
        <li><Icon name="check" size={15} />If nobody answers, the alert climbs to the next person every 15 seconds</li>
        <li><Icon name="check" size={15} />You can still be phoned if an alert fails</li>
      </ul>
      <div className="rd-auth__fields">
        <button type="button" className="rd-btn rd-btn--primary rd-btn--lg" onClick={() => { if (typeof Notification !== "undefined") void Notification.requestPermission().finally(onDone); else onDone(); }}>
          <Icon name="bell" />Allow alerts
        </button>
        <button type="button" className="rd-btn rd-btn--ghost" onClick={onDone}>Not now</button>
      </div>
    </AuthLayout>
  );
}
