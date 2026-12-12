import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { api, facilities, type MotherDto, type ReferralDto } from "../api";
import { LadderBadge } from "../components/Banners";
import { FlagList } from "./Anc";
import { Back, Button } from "../components/ui";
import { formatDuration, isOpen, isUrgent, stateLabel, urgencyLabel, useNow } from "../lib/labels";

const facilityName = (id: string) => facilities.find((f) => f.id === id)?.name ?? "Unknown facility";

export function CreateReferral({ mother, fromFacilityId, offline, onBack, onSend }: {
  mother: MotherDto; fromFacilityId: string; offline: boolean; onBack: () => void;
  onSend: (f: { urgency: "URGENT" | "ROUTINE"; toFacilityId: string; reason: string }) => Promise<void>;
}) {
  const receiving = facilities.filter((f) => ["HC IV", "RRH"].includes(f.level) && f.id !== fromFacilityId);
  const [urgency, setUrgency] = useState<"URGENT" | "ROUTINE">("URGENT");
  const [toFacilityId, setTo] = useState(receiving[0]!.id);
  const [reason, setReason] = useState(mother.flags.some((f) => f.ruleCode.startsWith("BP")) ? "Pre-eclampsia suspected" : "");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!reason.trim()) return setError("Reason is required.");
    setBusy(true);
    try { await onSend({ urgency, toFacilityId, reason }); } finally { setBusy(false); }
  }

  return (
    <section>
      <Back onClick={onBack} />
      <div className="page-heading"><p className="eyebrow">Referral · {mother.name}</p><h1>Create referral</h1><p className="muted">Send a clear handover to the receiving team.</p></div>
      <form className="card form-card" onSubmit={submit}>
        <fieldset><legend>Urgency</legend><div className="toggle">
          <button type="button" className={urgency === "URGENT" ? "urgent selected" : ""} role="switch" aria-checked={urgency === "URGENT"} onClick={() => setUrgency("URGENT")}>Urgent</button>
          <button type="button" className={urgency === "ROUTINE" ? "routine selected" : ""} role="switch" aria-checked={urgency === "ROUTINE"} onClick={() => setUrgency("ROUTINE")}>Routine</button>
        </div></fieldset>
        <label>Receiving facility<select value={toFacilityId} onChange={(e) => setTo(e.target.value)}>{receiving.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}</select></label>
        <label>Reason for referral<textarea value={reason} onChange={(e) => setReason(e.target.value)} rows={3} />{error && <small className="error">{error}</small>}</label>

        <div className="card payload" aria-label="What the receiving clinician will see">
          <p className="eyebrow">Payload preview</p>
          <p className="muted">Sent encrypted. Alerts by push and SMS carry only the facility and a reference code.</p>
          <dl>
            <div><dt>Mother</dt><dd>{mother.name}, {mother.age} y, G{mother.gravida}</dd></div>
            <div><dt>Blood group</dt><dd>{mother.bloodGroup}</dd></div>
            <div><dt>Latest BP</dt><dd>{mother.latestBp} mmHg</dd></div>
            <div><dt>Haemoglobin</dt><dd className={mother.latestHb === "Not performed" ? "not-performed" : ""}>{mother.latestHb}</dd></div>
            <div><dt>EDD</dt><dd>{mother.edd}</dd></div>
          </dl>
          <FlagList flags={mother.flags} />
        </div>

        <div className="helper">
          {offline
            ? "You are offline. The referral is saved on this phone and shown as NOT YET SENT until you reconnect. Nobody is alerted until then, so phone the receiving facility."
            : "The escalation clock starts when the server accepts the referral."}
        </div>
        <Button type="submit" disabled={busy}>{offline ? "Save referral (will send on reconnect)" : "Send referral"}</Button>
      </form>
    </section>
  );
}

const PIPELINE = ["DISPATCHED", "DELIVERED", "ACKNOWLEDGED", "ARRIVED", "CLOSED"] as const;
const stepIndex = (r: ReferralDto) => (r.state === "ESCALATING" ? 1 : PIPELINE.indexOf(r.state as (typeof PIPELINE)[number]));

export function Tracker({ referral, onBack }: { referral: ReferralDto; onBack: () => void }) {
  const now = useNow(1000);
  const active = referral.notYetSent ? -1 : stepIndex(referral);
  const names = ["Sent", "Delivered", "Acknowledged", "Arrived", "Closed"];
  return (
    <section>
      <Back onClick={onBack} />
      <div className="page-heading"><p className="eyebrow">Live handover</p><h1>Referral status</h1></div>
      {referral.notYetSent && <div className="helper prominent">NOT YET SENT. It is saved on this phone and will go out when you reconnect. Call the receiving facility now.</div>}
      {referral.state === "ESCALATING" && <div className="alert"><strong>Not acknowledged in time.</strong><span>The server is widening the circle of people alerted.</span></div>}
      <LadderBadge referral={referral} />
      <div className="card referral-summary">
        <div>
          <span className={`tag ${isUrgent(referral.urgency) ? "tag--high" : "tag--low"}`}>{urgencyLabel(referral.urgency)}</span>
          <h2>{referral.motherName}</h2><p>{facilityName(referral.toFacilityId)}</p>
        </div>
        <dl>
          <div><dt>Reason</dt><dd>{referral.reason}</dd></div>
          <div><dt>Code</dt><dd>{referral.referenceCode}</dd></div>
          <div><dt>Status</dt><dd>{stateLabel(referral)}</dd></div>
          {referral.acknowledgedBy && <div><dt>Acknowledged</dt><dd>{referral.acknowledgedBy} after {formatDuration((referral.acknowledgedAt ?? now) - referral.dispatchedAt)}</dd></div>}
          {referral.closedReason && <div><dt>Outcome</dt><dd>{referral.closedReason}</dd></div>}
        </dl>
      </div>
      <div className="card timeline">
        {names.slice(0, 4).map((step, i) => (
          <div className={i <= active ? "complete" : ""} key={step}>
            <span>{i < active ? "✓" : i + 1}</span>
            <p><strong>{step}</strong><small>{i <= active ? (i === active ? "Current status" : "Completed") : "Waiting"}</small></p>
          </div>
        ))}
      </div>
    </section>
  );
}

/** Clinical summary from the referral payload (REF-10). It comes from the server, not from the sender's mothers list. */
function PayloadSummary({ id }: { id: string }) {
  const q = useQuery({ queryKey: ["referral", id], queryFn: () => api.getReferral(id), staleTime: 30_000 });
  const p = q.data?.payload;
  if (!p) return <div className="latest"><span>Loading handover…</span></div>;
  const hb = !p.latestHb ? "Not recorded" : p.latestHb.status === "RECORDED" ? `${p.latestHb.value} g/dL` : p.latestHb.status === "PENDING" ? "Result pending" : "Not performed";
  return (
    <div className="latest">
      <span>Gestation <b>{p.gestationalWeeks !== null ? `${p.gestationalWeeks} wk` : "n/a"}</b></span>
      <span>Blood group <b>{p.bloodGroup ?? "Unknown"}</b></span>
      <span>Latest BP <b>{p.latestBp ? `${p.latestBp.systolic}/${p.latestBp.diastolic}` : "n/a"}</b></span>
      <span>Haemoglobin <b className={hb === "Not performed" || hb === "Not recorded" ? "not-performed" : ""}>{hb}</b></span>
      {p.flags.length > 0 && <span>Flags <b>{p.flags.map((f) => f.message).join("; ")}</b></span>}
      <span>Sent by <b>{p.sentBy}</b></span>
    </div>
  );
}

const OUTCOMES = ["Delivered safely, mother and baby well", "Treated and discharged", "Admitted", "Transferred onward", "Other"];

/** Receiving desk and sent list, with live server-derived timers (M3). */
export function ReferralsScreen({ referrals, mothers, facilityId, actor, onAction, onTrack }: {
  referrals: ReferralDto[]; mothers: MotherDto[]; facilityId: string; actor: string;
  onAction: (a: { type: "ack" | "arrive" | "close"; id: string; reason?: string }) => Promise<void>;
  onTrack: (id: string) => void;
}) {
  const [tab, setTab] = useState<"in" | "out">("in");
  const [outcome, setOutcome] = useState<Record<string, string>>({});
  const shown = referrals
    .filter((r) => (tab === "in" ? r.toFacilityId === facilityId && !r.notYetSent : r.fromFacilityId === facilityId))
    .sort((a, b) => Number(isOpen(b)) - Number(isOpen(a)) || b.dispatchedAt - a.dispatchedAt);
  const awaiting = referrals.filter((r) => r.toFacilityId === facilityId && isOpen(r)).length;

  return (
    <section>
      <div className="page-heading"><p className="eyebrow">{facilityName(facilityId)}</p><h1>Referrals</h1>
        <p className="muted">{awaiting ? `${awaiting} awaiting acknowledgement` : "Nothing waiting for acknowledgement."}</p></div>
      <div className="tabs" role="tablist">
        <button role="tab" aria-selected={tab === "in"} className={tab === "in" ? "active" : ""} onClick={() => setTab("in")}>Incoming</button>
        <button role="tab" aria-selected={tab === "out"} className={tab === "out" ? "active" : ""} onClick={() => setTab("out")}>Sent by us</button>
      </div>
      <div className="referral-list">
        {shown.length === 0 && <div className="card empty">No referrals here.</div>}
        {shown.map((r) => {
          const open = isOpen(r);
          const canAct = tab === "in";
          return (
            <article className={`card referral-card ${open && isUrgent(r.urgency) ? "urgent-card" : ""}`} key={r.id}>
              {open && <div className="urgent-heading">{urgencyLabel(r.urgency)} · awaiting acknowledgement</div>}
              <div className="referral-top"><div><h2>{r.motherName}{r.motherAge ? `, ${r.motherAge} y` : ""}</h2><p>{r.reason}</p></div><span className={`tag ${isUrgent(r.urgency) ? "tag--high" : "tag--low"}`}>{urgencyLabel(r.urgency)}</span></div>
              <LadderBadge referral={r} />
              <div className="meta"><span>From <b>{facilityName(r.fromFacilityId)}</b></span><span>Status <b>{stateLabel(r)}</b></span></div>
              {tab === "in" && !r.notYetSent && <PayloadSummary id={r.id} />}
              {canAct && r.state === "ARRIVED" && (
                <label>Outcome
                  <select value={outcome[r.id] ?? OUTCOMES[0]} onChange={(e) => setOutcome({ ...outcome, [r.id]: e.target.value })}>{OUTCOMES.map((o) => <option key={o}>{o}</option>)}</select>
                </label>
              )}
              <div className="card-actions">
                {canAct && open && <Button onClick={() => onAction({ type: "ack", id: r.id })}>Acknowledge</Button>}
                {canAct && r.state === "ACKNOWLEDGED" && <Button onClick={() => onAction({ type: "arrive", id: r.id })}>Mark arrived</Button>}
                {canAct && r.state === "ARRIVED" && <Button onClick={() => onAction({ type: "close", id: r.id, reason: outcome[r.id] ?? OUTCOMES[0] })}>Record outcome and close</Button>}
                <Button variant="outline" onClick={() => onTrack(r.id)}>Track</Button>
              </div>
            </article>
          );
        })}
      </div>
    </section>
  );
}
