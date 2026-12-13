import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { api, facilities, type MotherDto, type ReferralDto } from "../api";
import { LadderBadge } from "../components/Banners";
import { Button } from "../components/ui";
import { formatDuration, isOpen, isUrgent, stateLabel, urgencyLabel, useNow } from "../lib/labels";

const facilityName = (id: string) => facilities.find((f) => f.id === id)?.name ?? "Unknown facility";
const clock = (ms: number) => new Date(ms).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
const mmss = (ms: number) => { const s = Math.max(0, Math.ceil(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`; };

function hbText(h: { value: number | null; status: string } | null | undefined): string {
  if (!h) return "Not recorded";
  return h.status === "RECORDED" ? `${h.value} g/dL` : h.status === "PENDING" ? "Result pending" : "Not recorded";
}

/** New referral (Figma C3): urgency, facility, reason chips, and exactly what the receiving team will see. */
export function CreateReferral({ mother, fromFacilityId, offline, onSend }: {
  mother: MotherDto; fromFacilityId: string; offline: boolean;
  onSend: (f: { urgency: "URGENT" | "ROUTINE"; toFacilityId: string; reason: string }) => Promise<void>;
}) {
  const receiving = facilities.filter((f) => ["HC IV", "RRH"].includes(f.level) && f.id !== fromFacilityId);
  const hbOpen = mother.flags.some((f) => f.kind === "UNRESOLVED");
  const bpOpen = mother.flags.some((f) => f.ruleCode.startsWith("BP"));
  const suggested = [...(hbOpen ? ["Severe anaemia suspected", "Hb not done"] : []), ...(bpOpen ? ["Pre-eclampsia suspected"] : []), "Labour", "Bleeding"];
  const [urgency, setUrgency] = useState<"URGENT" | "ROUTINE">("URGENT");
  const [toFacilityId, setTo] = useState(receiving[0]!.id);
  const [picked, setPicked] = useState<string[]>(hbOpen ? ["Severe anaemia suspected", "Hb not done"] : bpOpen ? ["Pre-eclampsia suspected"] : []);
  const [detail, setDetail] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const reason = [...picked, detail.trim()].filter(Boolean).join(" · ");

  async function submit() {
    if (!reason) return setError("Choose or write a reason.");
    setBusy(true);
    try { await onSend({ urgency, toFacilityId, reason }); } finally { setBusy(false); }
  }
  const hbBad = mother.latestHb === "Not performed" || mother.latestHb === "Not recorded";
  return (
    <section className="ref-form">
      <div className="urg-toggle" role="group" aria-label="Urgency">
        <button className={urgency === "URGENT" ? "on urgent" : ""} aria-pressed={urgency === "URGENT"} onClick={() => setUrgency("URGENT")}>Urgent</button>
        <button className={urgency === "ROUTINE" ? "on" : ""} aria-pressed={urgency === "ROUTINE"} onClick={() => setUrgency("ROUTINE")}>Routine</button>
      </div>
      <label className="lbl">Receiving facility
        <select value={toFacilityId} onChange={(e) => setTo(e.target.value)}>{receiving.map((f, i) => <option key={f.id} value={f.id}>{f.name}{i === 0 ? " · suggested" : ""}</option>)}</select>
      </label>
      <p className="lbl">Reason</p>
      <div className="reason-chips">
        {suggested.map((r) => (
          <button key={r} className={picked.includes(r) ? "on" : ""} aria-pressed={picked.includes(r)}
            onClick={() => setPicked(picked.includes(r) ? picked.filter((x) => x !== r) : [...picked, r])}>{r}</button>
        ))}
      </div>
      <input className="reason-detail" value={detail} onChange={(e) => setDetail(e.target.value)} placeholder="Add detail (optional)" aria-label="Reason detail" />
      {error && <small className="error">{error}</small>}

      <div className="payload-card" aria-label="What the receiving team will see">
        <div className="payload-head"><strong>What the receiving team will see</strong></div>
        <dl>
          <div><dt>Mother</dt><dd>{mother.name}, {mother.age} y</dd></div>
          <div><dt>Due date</dt><dd>{mother.edd} (G{mother.gravida})</dd></div>
          <div><dt>Latest BP</dt><dd>{mother.latestBp === "n/a" ? "Not recorded" : `${mother.latestBp} mmHg`}</dd></div>
          <div><dt>Haemoglobin</dt><dd className={hbBad ? "bad" : ""}>{hbBad ? "Not recorded" : mother.latestHb}</dd></div>
          <div><dt>Blood group</dt><dd>{mother.bloodGroup}</dd></div>
          <div><dt>Flags</dt><dd>{mother.flags.length ? mother.flags.map((f) => (f.kind === "UNRESOLVED" ? "Hb unresolved" : f.message)).join(", ") : "None"}</dd></div>
        </dl>
        <p className="payload-note">Sent encrypted. Next of kin receive only what the mother agreed to share.</p>
      </div>
      {offline && <p className="note note--amber">You are offline. The referral is saved on this phone and shown as NOT YET SENT until you reconnect. Nobody is alerted until then, so phone the receiving facility.</p>}
      <div className="sticky-cta"><Button disabled={busy} onClick={() => void submit()}>{offline ? "Save referral (sends on reconnect)" : "Send referral"}</Button></div>
    </section>
  );
}

/** Referral status (Figma C4 while unsent, C5 while escalating). */
export function Tracker({ referral, offline, onRetry }: { referral: ReferralDto; offline: boolean; onRetry: () => void }) {
  const now = useNow(500);
  const chain = useQuery({
    queryKey: ["chain", referral.toFacilityId, referral.urgency], enabled: !offline && !referral.notYetSent,
    queryFn: () => api.getChain(referral.toFacilityId, referral.urgency === "ROUTINE" ? "ROUTINE" : "URGENT"), staleTime: 30_000,
  });
  const patient = (
    <div className="pt-card"><div><strong>{referral.motherName}</strong><small>To {facilityName(referral.toFacilityId)}{!referral.notYetSent ? ` · sent ${clock(referral.dispatchedAt)}` : ""}</small></div>
      <span className={`tag ${isUrgent(referral.urgency) ? "tag--high" : "tag--low"}`}>{urgencyLabel(referral.urgency)}</span></div>
  );

  if (referral.notYetSent) {
    const steps = [["Saved on this phone", `${clock(referral.dispatchedAt).slice(0, 5)} · done`, true], ["Sent to server", referral.sendError ? "Not accepted" : "Waiting for network", false], ["Delivered to receiving desk", "", false], ["Acknowledged", "", false]] as const;
    return (
      <section>
        {referral.sendError
          ? <div className="note note--rose" role="alert"><strong>The server did not accept this referral</strong><p>{referral.sendError}. Nobody at {facilityName(referral.toFacilityId)} has been alerted. Phone them now, and tell your administrator.</p></div>
          : <div className="note note--amber"><strong>Not yet sent</strong><p>Saved on this phone. It will send automatically when you are back online. Nobody at {facilityName(referral.toFacilityId)} has been alerted yet.</p></div>}
        {patient}
        <div className="steps-card">{steps.map(([t, s, done], i) => (
          <div className={`step ${done ? "done" : ""}`} key={t}><span>{done ? "✓" : i + 1}</span><p><strong>{t}</strong>{s && <small>{s}</small>}</p></div>
        ))}</div>
        {referral.urgency !== "ROUTINE" && <p className="note note--rose">This is urgent. Phone the receiving facility now.</p>}
        <div className="sticky-cta"><Button variant="outline" disabled={offline} onClick={onRetry}>Retry now</Button></div>
      </section>
    );
  }

  const level = referral.level ?? 0;
  const next = referral.nextDueAt ? referral.nextDueAt - now : 0;
  const levels = chain.data?.levels ?? [];
  const nextLevel = levels.find((l) => l.level === level + 1);
  const cycleStart = referral.nextDueAt && nextLevel ? referral.nextDueAt - nextLevel.offsetSeconds * 1000 : referral.dispatchedAt;
  if (isOpen(referral)) {
    return (
      <section>
        <div className="esc-banner"><strong>Escalating: not acknowledged</strong><span>Level {Math.min(level + 1, 4)} alert in {mmss(next)}</span></div>
        {patient}
        {levels.length === 0 ? <LadderBadge referral={referral} /> : levels.map((l) => {
          const fired = l.level <= level;
          return (
            <div className={`lvl ${fired ? "fired" : ""}`} key={l.level}>
              <span className="lvl-no">L{l.level}</span>
              <div><strong>{l.label}</strong>
                <small>{l.channels.map((c) => (c === "CALL" ? "call" : c === "PUSH" ? "Push" : "SMS")).join(" + ")} · {fired ? clock(cycleStart + l.offsetSeconds * 1000) : `Scheduled at +${l.offsetSeconds} s`}</small>
                <em className={fired ? "amber" : ""}>{fired ? "Delivered, not acknowledged" : "Pending"}</em></div>
            </div>
          );
        })}
        <p className="note note--blue">Timers run on the server, so this keeps escalating even if this phone goes offline. Repeats every 2 min after Level 4.</p>
        <div className="sticky-cta"><Button variant="outline" onClick={() => alert("Calls use the receiving desk number from the facility record. It is not set in the demo data.")}>Call receiving desk</Button></div>
      </section>
    );
  }
  const names = ["Sent", "Delivered", "Acknowledged", "Arrived"];
  const active = referral.state === "ACKNOWLEDGED" ? 3 : 4;
  return (
    <section>
      {patient}
      <div className="steps-card">{names.map((t, i) => (
        <div className={`step ${i < active ? "done" : ""}`} key={t}><span>{i < active ? "✓" : i + 1}</span>
          <p><strong>{t}</strong>{i === 2 && referral.acknowledgedBy && <small>{referral.acknowledgedBy} after {formatDuration((referral.acknowledgedAt ?? now) - referral.dispatchedAt)}</small>}</p></div>
      ))}</div>
      <div className="note note--blue"><strong>{stateLabel(referral)}</strong>{referral.closedReason && <p>Outcome: {referral.closedReason}</p>}</div>
    </section>
  );
}

const OUTCOMES = ["Admitted", "Delivered safely, mother and baby well", "Treated and discharged", "Transferred onward", "Other"];

/** Incoming referrals (Figma D2): urgent first, awaiting ones carry a live countdown. */
export function ReferralsScreen({ referrals, facilityId, onAction, onOpen, onTrack }: {
  referrals: ReferralDto[]; facilityId: string;
  onAction: (a: { type: "arrive" | "close"; id: string; reason?: string }) => Promise<void>;
  onOpen: (id: string) => void; onTrack: (id: string) => void;
}) {
  const now = useNow(500);
  const [tab, setTab] = useState<"in" | "out">("in");
  const [outcome, setOutcome] = useState<Record<string, string>>({});
  const incoming = referrals.filter((r) => r.toFacilityId === facilityId && !r.notYetSent);
  const waiting = incoming.filter((r) => isOpen(r)).length;
  const done = incoming.filter((r) => !isOpen(r)).length;
  const shown = (tab === "in" ? incoming : referrals.filter((r) => r.fromFacilityId === facilityId))
    .sort((a, b) => Number(isOpen(b)) - Number(isOpen(a)) || b.dispatchedAt - a.dispatchedAt);

  return (
    <section>
      <div className="ref-tiles">
        <div className={`ref-tile ${waiting ? "hot" : ""}`}><strong>{waiting}</strong><span>Urgent waiting</span></div>
        <div className="ref-tile"><strong>{done}</strong><span>Acknowledged</span></div>
      </div>
      <div className="tabs" role="tablist">
        <button role="tab" aria-selected={tab === "in"} className={tab === "in" ? "active" : ""} onClick={() => setTab("in")}>Incoming</button>
        <button role="tab" aria-selected={tab === "out"} className={tab === "out" ? "active" : ""} onClick={() => setTab("out")}>Sent by us</button>
      </div>
      <div className="ref-list">
        {shown.length === 0 && <div className="card empty">No referrals here.</div>}
        {shown.map((r) => {
          const open = isOpen(r);
          const canAct = tab === "in";
          return (
            <article className={`ref-card ${open && canAct ? "waiting" : ""}`} key={r.id}>
              {open && canAct && (
                <div className="await"><b>Awaiting acknowledgement</b><b>Escalates in {r.nextDueAt ? mmss(r.nextDueAt - now) : "0:00"}</b></div>
              )}
              <h2>{r.motherName}{r.motherAge ? ` · ${r.motherAge} y` : ""}</h2>
              <p className="reason">{r.reason}</p>
              <p className="from">{tab === "in" ? `From ${facilityName(r.fromFacilityId)}` : `To ${facilityName(r.toFacilityId)} · ${stateLabel(r)}`}</p>
              {r.state === "ARRIVED" && canAct && (
                <label className="lbl">Outcome
                  <select value={outcome[r.id] ?? OUTCOMES[0]} onChange={(e) => setOutcome({ ...outcome, [r.id]: e.target.value })}>{OUTCOMES.map((o) => <option key={o}>{o}</option>)}</select>
                </label>
              )}
              <div className="ref-actions">
                {canAct && open && <Button onClick={() => onOpen(r.id)}>Open and acknowledge</Button>}
                {canAct && r.state === "ACKNOWLEDGED" && <Button variant="soft" onClick={() => void onAction({ type: "arrive", id: r.id })}>Mark arrived</Button>}
                {canAct && r.state === "ARRIVED" && <Button onClick={() => void onAction({ type: "close", id: r.id, reason: outcome[r.id] ?? OUTCOMES[0] })}>Record outcome and close</Button>}
                {(!canAct || (!open && r.state !== "ACKNOWLEDGED" && r.state !== "ARRIVED")) && <Button variant="outline" onClick={() => onTrack(r.id)}>Track</Button>}
              </div>
            </article>
          );
        })}
      </div>
    </section>
  );
}

/** Referral detail (Figma D3): the handover from the payload, then one decisive action. */
export function ReferralDetail({ id, onAcknowledge }: { id: string; onAcknowledge: () => Promise<void> }) {
  const q = useQuery({ queryKey: ["referral", id], queryFn: () => api.getReferral(id) });
  const [busy, setBusy] = useState(false);
  const r = q.data;
  if (!r) return <p className="muted">Loading handover…</p>;
  const p = r.payload;
  const hb = hbText(p.latestHb);
  const open = isOpen(r);
  return (
    <section>
      <div className="pt-head">
        <div><h2>{p.mother.name}</h2><p>{p.mother.ageYears} y{p.gestationalWeeks !== null ? ` · ${p.gestationalWeeks} wk` : ""} · {p.mother.code}</p></div>
        <span className={`tag ${isUrgent(r.urgency) ? "tag--high" : "tag--low"}`}>{urgencyLabel(r.urgency)}</span>
      </div>
      <div className="handover">
        <h3>Handover from {facilityName(r.fromFacilityId)}</h3>
        <dl>
          <div><dt>Reason</dt><dd>{p.summary}</dd></div>
          <div><dt>Latest BP</dt><dd>{p.latestBp ? `${p.latestBp.systolic}/${p.latestBp.diastolic} mmHg` : "Not recorded"}</dd></div>
          <div><dt>Haemoglobin</dt><dd className={hb === "Not recorded" ? "bad" : ""}>{hb}</dd></div>
          <div><dt>Blood group</dt><dd>{p.bloodGroup ?? "Unknown"}</dd></div>
          <div><dt>Flags</dt><dd>{p.flags.length ? p.flags.map((f) => (f.kind === "UNRESOLVED" ? "Hb unresolved" : f.message)).join(", ") : "None"}</dd></div>
          <div><dt>Sent by</dt><dd>{p.sentBy} · {clock(Date.parse(p.sentAt))}</dd></div>
        </dl>
      </div>
      <div className="sending"><div><small>Sending facility</small><strong>{facilityName(r.fromFacilityId)}</strong></div><span className="link">Call</span></div>
      {open && <p className="note note--amber">Acknowledging stops escalation to the next contact.</p>}
      {!open && r.acknowledgedBy && <p className="note note--blue">Acknowledged by {r.acknowledgedBy} after {formatDuration((r.acknowledgedAt ?? Date.now()) - r.dispatchedAt)}.</p>}
      {open && <div className="sticky-cta"><Button disabled={busy} onClick={async () => { setBusy(true); try { await onAcknowledge(); } finally { setBusy(false); } }}>Acknowledge: we are ready</Button></div>}
    </section>
  );
}
