import { useState } from "react";
import type { FlagDetailWire } from "../api";
import { Back, Button } from "../components/ui";

/** Flag detail (Figma C2): why it fired, the rule, and what the clinician can do. Flags inform; the clinician decides (RISK-8). */
export function FlagDetail({ flag, offline, onBack, onAcknowledge, onRecordHb, onReferral }: {
  flag: FlagDetailWire; offline: boolean; onBack: () => void;
  onAcknowledge: () => Promise<void>; onRecordHb: (value: number) => Promise<void>; onReferral: () => void;
}) {
  const [hb, setHb] = useState("");
  const [recording, setRecording] = useState(false);
  const [busy, setBusy] = useState(false);
  const isHb = flag.ruleCode === "MISSING_HB";
  const status = flag.status === "OPEN" ? "Open · not acknowledged" : flag.status === "ACKNOWLEDGED" ? `Acknowledged by ${flag.acknowledgedBy ?? "a clinician"}` : "Resolved";
  return (
    <section>
      <Back onClick={onBack} />
      <div className="page-heading"><p className="eyebrow">Risk flag</p><h1>{flag.title}</h1>
        <p className="muted">{flag.contextLabel}</p></div>
      <div className="card form-card">
        <p className="eyebrow">Why this was flagged</p>
        <p>{flag.why}</p>
        <p className="eyebrow">Rule {flag.ruleCode} · v{flag.ruleVersion} · set by your administrator</p>
        <p className="rule-text">{flag.ruleText}</p>
        <div className="detail-grid" style={{ padding: 0 }}><div><span>Status</span><strong>{status}</strong></div><div><span>Raised</span><strong>{new Date(flag.raisedAt).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}</strong></div></div>
        <p className="helper">This informs you. It never blocks your workflow; you decide what to do.{offline ? " Offline: actions are saved on this phone and sent later." : ""}</p>
      </div>
      {flag.status !== "RESOLVED" && (
        <div className="action-grid" style={{ gridTemplateColumns: "1fr" }}>
          {isHb && !recording && <Button onClick={() => setRecording(true)}>Record haemoglobin now</Button>}
          {isHb && recording && (
            <form className="card form-card" onSubmit={async (e) => { e.preventDefault(); if (!hb) return; setBusy(true); try { await onRecordHb(Number(hb)); } finally { setBusy(false); } }}>
              <label>Haemoglobin (g/dL)<input type="number" step="0.1" min="2" max="20" value={hb} onChange={(e) => setHb(e.target.value)} autoFocus required /></label>
              <Button type="submit" disabled={busy}>Save result and resolve flag</Button>
            </form>
          )}
          {flag.status === "OPEN" && <Button variant="outline" onClick={() => void onAcknowledge()}>Acknowledge flag</Button>}
          <Button variant="outline" onClick={onReferral}>Create referral</Button>
        </div>
      )}
    </section>
  );
}
