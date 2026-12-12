import { useEffect, useState } from "react";
import { api } from "../api";
import { Button } from "../components/ui";
import { useApp } from "../state/app";

/** Device needs approval (Figma A3). No patient data is stored on the phone until an administrator approves it. */
export function DevicePending() {
  const { session, signOut } = useApp();
  const [status, setStatus] = useState(session?.device?.status ?? "PENDING");
  const [checked, setChecked] = useState(false);
  const { approveDevice } = useApp();
  async function check() {
    const d = await api.deviceMe();
    setStatus(d.status); setChecked(true);
    if (d.status === "APPROVED") approveDevice();
  }
  useEffect(() => { const t = setInterval(() => void check(), 5000); return () => clearInterval(t); }, []);
  const dev = session?.device;
  return (
    <section className="signin-card">
      <div className="logo-mark" aria-hidden="true">⏳</div>
      <h1>This device needs approval</h1>
      <p className="muted">Your administrator has been notified. Until it is approved, no patient data is stored on this phone.</p>
      <dl className="payload" style={{ textAlign: "left" }}>
        <div><dt>Device</dt><dd>{dev?.label}</dd></div>
        <div><dt>Requested</dt><dd>{dev ? new Date(dev.requestedAt).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : ""}</dd></div>
        <div><dt>Facility</dt><dd>{session?.memberships[0]?.facilityName}</dd></div>
        <div><dt>Signed in as</dt><dd>{session?.user.name}</dd></div>
        <div><dt>Status</dt><dd>{status === "PENDING" ? "Waiting for approval" : status === "REVOKED" ? "Denied or revoked" : "Approved"}</dd></div>
      </dl>
      {checked && status === "PENDING" && <p className="muted" role="status">Still waiting.</p>}
      <Button onClick={() => void check()}>Check status</Button>
      <Button variant="outline" onClick={signOut}>Sign out</Button>
      <p className="muted">If this device is later revoked, the app signs out and erases its local data.</p>
    </section>
  );
}

/** Choose facility (Figma A4): one session, a different role at each facility. Access is checked by the server on every request. */
export function ChooseFacility() {
  const { session, setFacility, membership } = useApp();
  const [picked, setPicked] = useState(membership?.facilityId ?? session!.memberships[0]!.facilityId);
  const roleLabel = (r: string) => (r === "CLINICAL" ? "Receiving clinician" : r === "ADMIN" ? "Administrator" : "Clinician");
  return (
    <section className="signin-card">
      <div className="logo-mark" aria-hidden="true">MC</div>
      <h1>Choose facility</h1>
      <p className="muted">You have access at {session!.memberships.length} facilities. Your role can differ at each one.</p>
      <div className="facility-list" role="radiogroup">
        {session!.memberships.map((m) => (
          <button key={m.facilityId} role="radio" aria-checked={picked === m.facilityId} className={`facility-opt ${picked === m.facilityId ? "on" : ""}`} onClick={() => setPicked(m.facilityId)}>
            <span><strong>{m.facilityName}</strong><small>{roleLabel(m.role)}</small></span><b>{picked === m.facilityId ? "✓" : ""}</b>
          </button>
        ))}
      </div>
      <p className="muted">Switching clears the current screen. Access is checked by the server on every request, not by this app.</p>
      <Button onClick={() => setFacility(picked)}>Continue</Button>
    </section>
  );
}

/** Turn on referral alerts (Figma E6). Shown once to staff who receive referrals. */
export function NotificationPrompt({ onDone }: { onDone: () => void }) {
  return (
    <section className="signin-card">
      <div className="logo-mark" aria-hidden="true">🔔</div>
      <h1>Turn on referral alerts</h1>
      <p className="muted">Urgent referrals reach this phone as a push alert, even when Mama Care is closed.</p>
      <ul className="tick-list">
        <li>Alerts show no mother name or diagnosis</li><li>You can still be called if push fails</li><li>You can turn this off in Settings</li>
      </ul>
      <Button onClick={() => { if (typeof Notification !== "undefined") void Notification.requestPermission().finally(onDone); else onDone(); }}>Allow notifications</Button>
      <Button variant="outline" onClick={onDone}>Not now</Button>
      <p className="muted">If you choose Not now, receiving staff must keep the app open or rely on phone calls.</p>
    </section>
  );
}
