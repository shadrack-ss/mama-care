import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { api, facilities, type ReferralDto } from "../api";
import { dayLabel, didNotArrive, formatDuration, isOpen, urgencyLabel, useNow } from "../lib/labels";
import { Icon } from "./Icon";

const facilityName = (id: string) => facilities.find((f) => f.id === id)?.name ?? "a clinic";
const mmss = (ms: number) => { const s = Math.max(0, Math.floor(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`; };
const clock = (ms: number) => new Date(ms).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
const initials = (n: string) => n.split(/\s+/).map((p) => p[0]).slice(0, 2).join("").toUpperCase();
const LABEL: Record<string, string> = {
  HB: "Haemoglobin", WEIGHT_KG: "Weight", HIV: "HIV", SYPHILIS: "Syphilis", URINE_PROTEIN: "Urine protein", BLOOD_GLUCOSE: "Blood sugar",
  IPTP_DOSE: "IPTp", TETANUS_DOSE: "Tetanus", FETAL_HEART_RATE: "Baby's heart rate", FUNDAL_HEIGHT_CM: "Fundal height",
};
const QUAL: Record<string, string> = { NEGATIVE: "Negative", POSITIVE: "Positive", TRACE: "Trace", PLUS_1: "+1", PLUS_2: "+2", PLUS_3: "+3" };
const PRIVATE = new Set(["HIV", "SYPHILIS"]);
export const OUTCOMES = ["Admitted", "Delivered", "Treated and discharged", "Transferred onward"];

// ============================== Receiving desk dashboard ==============================

/** The hospital's home: who is waiting for an answer (with a live timer), who is on the way, who is here. */
export function DeskDashboard({ referrals, facilityId, facility, onOpen, onArrive, onAll }: {
  referrals: ReferralDto[]; facilityId: string; facility: string;
  onOpen: (id: string) => void; onArrive: (id: string) => Promise<void>; onAll: () => void;
}) {
  const now = useNow(500);
  const incoming = referrals.filter((r) => r.toFacilityId === facilityId && !r.notYetSent);
  const waiting = incoming.filter(isOpen).sort((a, b) => a.dispatchedAt - b.dispatchedAt);
  const onWay = incoming.filter((r) => r.state === "ACKNOWLEDGED").sort((a, b) => b.dispatchedAt - a.dispatchedAt);
  const here = incoming.filter((r) => r.state === "ARRIVED");
  const today = new Date().toDateString();
  const closedToday = incoming.filter((r) => r.state.startsWith("CLOSED") && new Date(r.dispatchedAt).toDateString() === today).length;
  const answered = incoming.filter((r) => r.acknowledgedAt);
  const median = answered.length ? [...answered].map((r) => r.acknowledgedAt! - r.dispatchedAt).sort((a, b) => a - b)[Math.floor(answered.length / 2)]! : null;

  return (
    <div className="rd-page">
      <IncomingAlarm referrals={referrals} facilityId={facilityId} onOpen={onOpen} />

      <div className="rd-stats">
        <div className={`rd-stat ${waiting.length ? "rd-stat--red" : ""}`}><span className="rd-stat__label"><span className="rd-stat__icon"><Icon name="alert" size={16} /></span>Waiting for you</span><span className="rd-stat__value">{waiting.length}</span><span className="rd-stat__hint">Not yet acknowledged</span></div>
        <div className={`rd-stat ${onWay.length ? "rd-stat--amber" : ""}`}><span className="rd-stat__label"><span className="rd-stat__icon"><Icon name="arrows" size={16} /></span>On the way</span><span className="rd-stat__value">{onWay.length}</span><span className="rd-stat__hint">Acknowledged, not yet arrived</span></div>
        <div className="rd-stat"><span className="rd-stat__label"><span className="rd-stat__icon"><Icon name="hospital" size={16} /></span>Here now</span><span className="rd-stat__value">{here.length}</span><span className="rd-stat__hint">Arrived, outcome to record</span></div>
        <div className="rd-stat"><span className="rd-stat__label"><span className="rd-stat__icon"><Icon name="clock" size={16} /></span>Time to answer</span><span className="rd-stat__value">{median === null ? "—" : formatDuration(median)}</span><span className="rd-stat__hint">{closedToday} closed today</span></div>
      </div>

      <section className="rd-card">
        <div className="rd-card__head"><h3>Waiting for your answer</h3><button type="button" className="rd-btn rd-btn--ghost rd-btn--sm" onClick={onAll}>All referrals</button></div>
        {waiting.length === 0 ? (
          <div className="rd-empty"><Icon name="check" size={22} /><p>Nothing waiting. When a clinic refers a mother to {facility}, she appears here at once with a live timer.</p></div>
        ) : (
          <div className="rd-desk-list">
            {waiting.map((r) => (
              <div className="rd-desk-row rd-desk-row--hot" key={r.id}>
                <span className="rd-avatar">{initials(r.motherName)}</span>
                <div className="rd-desk-row__who"><strong>{r.motherName}{r.motherAge ? `, ${r.motherAge}` : ""}</strong><small>From {facilityName(r.fromFacilityId)} · {r.reason}</small></div>
                <span className={`rd-chip ${r.urgency === "ROUTINE" ? "rd-chip--grey" : "rd-chip--red"}`}>{urgencyLabel(r.urgency)}</span>
                <div className="rd-desk-row__timer"><strong>{mmss(now - r.dispatchedAt)}</strong><small>Level {r.level ?? 1}</small></div>
                <button type="button" className="rd-btn rd-btn--danger" onClick={() => onOpen(r.id)}>Open</button>
              </div>
            ))}
          </div>
        )}
      </section>

      <div className="rd-grid-2 rd-grid-2--even">
        <section className="rd-card">
          <div className="rd-card__head"><h3>On the way</h3><span className="rd-faint rd-small">Mark her arrived when she reaches you</span></div>
          {onWay.length === 0 ? <div className="rd-empty rd-empty--sm"><p>No one on the way.</p></div> : (
            <div className="rd-desk-list">
              {onWay.map((r) => (
                <div className="rd-desk-row" key={r.id}>
                  <div className="rd-desk-row__who" onClick={() => onOpen(r.id)} role="button" tabIndex={0}>
                    <strong>{r.motherName}</strong>
                    <small>From {facilityName(r.fromFacilityId)} · answered by {r.acknowledgedBy ?? "your team"}{r.reportBy ? ` · due ${dayLabel(r.reportBy)}` : ""}</small>
                  </div>
                  {didNotArrive(r) && <span className="rd-chip rd-chip--red">Overdue</span>}
                  <button type="button" className="rd-btn rd-btn--outline rd-btn--sm" onClick={() => void onArrive(r.id)}>Mark arrived</button>
                </div>
              ))}
            </div>
          )}
        </section>
        <section className="rd-card">
          <div className="rd-card__head"><h3>Here now</h3><span className="rd-faint rd-small">Record the outcome to close</span></div>
          {here.length === 0 ? <div className="rd-empty rd-empty--sm"><p>No referred mother waiting for an outcome.</p></div> : (
            <div className="rd-desk-list">
              {here.map((r) => (
                <div className="rd-desk-row" key={r.id}>
                  <div className="rd-desk-row__who"><strong>{r.motherName}</strong><small>From {facilityName(r.fromFacilityId)} · {r.reason}</small></div>
                  <button type="button" className="rd-btn rd-btn--outline rd-btn--sm" onClick={() => onOpen(r.id)}>Record outcome</button>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}

// ============================== Incoming referral (handover) ==============================

/** One incoming referral: the handover the sending clinic prepared, and the one action that matters now. */
export function IncomingReferral({ id, offline, onBack, onAcknowledge, onArrive, onClose }: {
  id: string; offline: boolean; onBack: () => void;
  onAcknowledge: () => Promise<void>; onArrive: () => Promise<void>;
  onClose: (outcome: "CLOSED" | "CLOSED_NOT_ARRIVED", result: string) => Promise<void>;
}) {
  const now = useNow(500);
  const q = useQuery({ queryKey: ["referral", id], queryFn: () => api.getReferral(id), refetchInterval: 2000 });
  const [busy, setBusy] = useState("");
  const [outcome, setOutcome] = useState(OUTCOMES[0]!);
  const [note, setNote] = useState("");
  const r = q.data;
  if (!r) return <div className="rd-card rd-pad-lg"><p className="rd-muted">{q.isError ? "Could not load this referral. Check the connection." : "Opening the handover…"}</p></div>;
  const p = r.payload;
  const from = facilityName(r.fromFacilityId);
  const open = isOpen(r);
  const closed = r.state.startsWith("CLOSED");
  const act = (k: string, f: () => Promise<void>) => async () => { setBusy(k); try { await f(); await q.refetch(); } finally { setBusy(""); } };
  const hb = p.latestHb ? (p.latestHb.status === "RECORDED" && p.latestHb.value !== null ? `${Math.round(p.latestHb.value * 10) / 10} g/dL` : p.latestHb.status === "PENDING" ? "Pending" : "Not done") : "Not recorded";
  const hbMissing = !hb.endsWith("g/dL");
  const results = (p.results ?? []).filter((x) => !x.code.startsWith("BP_") && x.code !== "HB");
  const resultText = (x: (typeof results)[number]) => x.status === "PENDING" ? "Pending" : x.status === "NOT_PERFORMED" ? "Not done"
    : x.qualitative ? QUAL[x.qualitative] ?? x.qualitative : x.code.endsWith("_DOSE") ? `Dose ${x.value}` : `${x.value === null ? "—" : Math.round(x.value * 10) / 10}${x.unit ? ` ${x.unit}` : ""}`;

  let hero: { tone: "red" | "amber" | "green" | "blue"; title: string; text: string };
  if (open) hero = { tone: "red", title: `Unanswered for ${mmss(now - r.dispatchedAt)}`, text: `${from} is waiting. Level ${r.level ?? 1} alerted. Acknowledging stops the alerts and tells them you are ready.` };
  else if (r.state === "ACKNOWLEDGED") hero = { tone: "amber", title: `On the way from ${from}`, text: `Acknowledged by ${r.acknowledgedBy ?? "your team"}${r.acknowledgedAt ? ` after ${formatDuration(r.acknowledgedAt - r.dispatchedAt)}` : ""}. Mark her arrived when she reaches you.` };
  else if (r.state === "ARRIVED") hero = { tone: "green", title: "She is here", text: "Record the outcome to close the referral. The sending clinic sees it." };
  else hero = { tone: "blue", title: "Referral closed", text: r.closedReason ? `Outcome: ${r.closedReason}` : "This referral is closed." };

  return (
    <div className="rd-status">
      <div className="rd-status__main">
        <button type="button" className="rd-back" onClick={onBack}><Icon name="back" size={15} />Receiving desk</button>
        <section className={`rd-card rd-hero-status rd-hero-status--${hero.tone} rd-hero-status--static`} aria-live="polite">
          <span className="rd-hero-status__icon"><Icon name={open ? "alert" : closed ? "check" : r.state === "ARRIVED" ? "hospital" : "arrows"} size={22} /></span>
          <div className="rd-hero-status__text"><h2>{hero.title}</h2><p>{hero.text}</p></div>
          <span className={`rd-chip ${r.urgency === "ROUTINE" ? "rd-chip--grey" : "rd-chip--red"}`}>{urgencyLabel(r.urgency)}</span>
        </section>

        <section className="rd-card">
          <div className="rd-card__head"><h3>Handover from {from}</h3><span className="rd-faint rd-small">Encrypted · your view is recorded</span></div>
          <dl className="rd-handover__list rd-handover__list--wide">
            <div><dt>Reason</dt><dd><strong>{p.summary}</strong></dd></div>
            <div><dt>Pregnancy</dt><dd>{p.gestationalWeeks !== null ? `${Math.floor(p.gestationalWeeks)} weeks` : "Not pregnant now"}</dd></div>
            <div><dt>Latest BP</dt><dd>{p.latestBp ? `${p.latestBp.systolic}/${p.latestBp.diastolic} mmHg` : "Not recorded"}</dd></div>
            <div><dt>Haemoglobin</dt><dd className={hbMissing ? "rd-text-red" : ""}>{hb}</dd></div>
            <div><dt>Blood group</dt><dd>{p.bloodGroup ?? "Unknown"}</dd></div>
            <div><dt>Flags</dt><dd>{p.flags.length ? p.flags.map((f) => <span key={f.ruleCode} className={`rd-chip ${f.severity === "HIGH" ? "rd-chip--red" : "rd-chip--amber"}`}>{f.kind === "UNRESOLVED" ? "Hb unresolved" : f.message}</span>) : "None"}</dd></div>
            {results.length > 0 && <div><dt>Results</dt><dd className="rd-handover__results">{results.map((x) => (
              <span key={x.code}>{LABEL[x.code] ?? x.code}: {resultText(x)}{PRIVATE.has(x.code) && <em> · private</em>}</span>
            ))}</dd></div>}
            {r.reportBy && <div><dt>Report by</dt><dd className={didNotArrive(r) ? "rd-text-red" : ""}>{dayLabel(r.reportBy)}</dd></div>}
            <div><dt>Sent by</dt><dd>{p.sentBy} · {from} · {clock(Date.parse(p.sentAt))}</dd></div>
          </dl>
        </section>
      </div>

      <aside className="rd-status__side">
        <div className="rd-card rd-refcard">
          <div className="rd-refcard__who">
            <span className="rd-avatar rd-avatar--lg">{initials(p.mother.name)}</span>
            <div><strong>{p.mother.name}</strong><small>{p.mother.ageYears} years · {p.mother.careId ?? p.mother.code}</small></div>
          </div>
          <div className="rd-refcard__code"><small>Reference code</small><strong>{r.referenceCode}</strong><p>Her family will quote this code at the desk.</p></div>

          {open && (
            <button type="button" className="rd-btn rd-btn--danger rd-btn--lg rd-block" disabled={!!busy} onClick={act("ack", onAcknowledge)}>
              <Icon name="check" />{busy === "ack" ? "Saving…" : "Acknowledge: we are ready"}
            </button>
          )}
          {r.state === "ACKNOWLEDGED" && (
            <>
              <button type="button" className="rd-btn rd-btn--primary rd-btn--lg rd-block" disabled={!!busy} onClick={act("arrive", onArrive)}>
                <Icon name="hospital" />{busy === "arrive" ? "Saving…" : "She has arrived"}
              </button>
              <button type="button" className="rd-btn rd-btn--ghost rd-block" disabled={!!busy}
                onClick={() => { if (window.confirm(`Close as "did not arrive"? ${from} will see it and can follow her up.`)) void act("na", () => onClose("CLOSED_NOT_ARRIVED", "Did not arrive"))(); }}>
                She did not arrive
              </button>
            </>
          )}
          {r.state === "ARRIVED" && (
            <div className="rd-form">
              <div className="rd-field"><span className="rd-label">Outcome</span>
                <div className="rd-chips-pick" role="radiogroup" aria-label="Outcome">
                  {OUTCOMES.map((o) => <button key={o} type="button" aria-pressed={outcome === o} onClick={() => setOutcome(o)}>{outcome === o && <Icon name="check" size={13} />}{o}</button>)}
                </div>
              </div>
              <label className="rd-field"><span className="rd-label">Note <em>optional</em></span><textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} placeholder="For the sending clinic" /></label>
              <button type="button" className="rd-btn rd-btn--primary rd-btn--lg rd-block" disabled={!!busy} onClick={act("close", () => onClose("CLOSED", note.trim() ? `${outcome} · ${note.trim()}` : outcome))}>
                <Icon name="check" />{busy === "close" ? "Saving…" : "Record outcome and close"}
              </button>
            </div>
          )}
          <button type="button" className="rd-btn rd-btn--outline rd-block" onClick={() => alert("Calls use the sending clinic's number from the facility record. It is not set in the demo data.")}>
            <Icon name="phone" />Call {from}
          </button>
          {offline && <p className="rd-refcard__note"><Icon name="shield" size={13} />Offline: your action is saved on this device and sent when you reconnect.</p>}
        </div>
      </aside>
    </div>
  );
}

/** Red banner shown wherever staff are (dashboard or incoming page) while a referral to this facility is unanswered. */
export function IncomingAlarm({ referrals, facilityId, onOpen }: { referrals: ReferralDto[]; facilityId: string; onOpen: (id: string) => void }) {
  const now = useNow(500);
  const waiting = referrals.filter((r) => r.toFacilityId === facilityId && !r.notYetSent && isOpen(r))
    .sort((a, b) => a.dispatchedAt - b.dispatchedAt);
  if (waiting.length === 0) return null;
  return (
    <button type="button" className="rd-desk-alarm" onClick={() => onOpen(waiting[0]!.id)}>
      <span className="rd-desk-alarm__icon"><Icon name="alert" size={22} /></span>
      <span className="rd-desk-alarm__text">
        <strong>{waiting.length === 1 ? `${waiting[0]!.motherName} is being referred to you` : `${waiting.length} referrals are waiting for you`}</strong>
        <small>Unanswered for {mmss(now - waiting[0]!.dispatchedAt)} · the alert climbs to the next person every 15 seconds until someone here answers.</small>
      </span>
      <span className="rd-btn rd-btn--lg rd-desk-alarm__cta">Open and acknowledge</span>
    </button>
  );
}
