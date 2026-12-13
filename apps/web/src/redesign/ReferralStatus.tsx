import { useState } from "react";
import { facilities, type ReferralDto } from "../api";
import { dayLabel, didNotArrive, formatDuration, isOpen, urgencyLabel, useNow } from "../lib/labels";
import { Icon } from "./Icon";

const LEVELS = 4;
const facilityName = (id: string) => facilities.find((f) => f.id === id)?.name ?? "the receiving facility";
const clock = (ms: number) => new Date(ms).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
const mmss = (ms: number) => { const s = Math.max(0, Math.floor(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`; };

type Tone = "done" | "now" | "wait" | "bad";
interface Step { title: string; sub?: string; tone: Tone }

/**
 * Referral status for the sending nurse: where the referral is right now, a live escalation timer
 * (from server timestamps; the server runs the escalation even if this phone goes offline), and the
 * journey from saved to outcome.
 */
export function ReferralStatus({ referral: r, offline, onRetry, onBack, onOpenMother, canManage = false, onCancel, onEdit, fromHere, facilityName: here, onCameBack }: {
  referral: ReferralDto; offline: boolean; onRetry: () => void; onBack: () => void; onOpenMother: () => void;
  /** The signed-in user is at the sending facility. Only the sender can edit or cancel. */
  canManage?: boolean;
  /** Withdraw it. Unsent: removed from this phone. Sent: the server tells everyone alerted to stand down. */
  onCancel?: (reason?: string) => Promise<void>;
  /** Change the reason (and, while still unsent, the destination and urgency). */
  onEdit?: (patch: { reason: string; toFacilityId?: string; urgency?: ReferralDto["urgency"] }) => Promise<void>;
  /** This nurse's facility sent it, so she may record that the mother came back instead. */
  fromHere?: boolean; facilityName?: string; onCameBack?: () => Promise<void>;
}) {
  const [closing, setClosing] = useState(false);
  const now = useNow(500);
  const to = facilityName(r.toFacilityId);
  const open = isOpen(r);
  const level = r.level ?? 0;
  const toNext = r.nextDueAt ? r.nextDueAt - now : 0;
  const acked = !!r.acknowledgedAt || ["ACKNOWLEDGED", "ARRIVED", "CLOSED"].includes(r.state);
  const arrived = r.state === "ARRIVED" || r.state === "CLOSED";
  const cancelled = r.state === "CANCELLED";
  const closed = r.state.startsWith("CLOSED") || cancelled;
  const [panel, setPanel] = useState<"edit" | "cancel" | null>(null);
  const ackAfter = r.acknowledgedAt ? formatDuration(r.acknowledgedAt - r.dispatchedAt) : null;
  const missed = didNotArrive(r);
  const canCameBack = !!fromHere && !!onCameBack && !r.notYetSent && (open || r.state === "ACKNOWLEDGED");
  const first = r.motherName.split(" ")[0];
  async function cameBack() {
    if (!window.confirm(`Record that ${first} came back to ${here ?? "your facility"} instead?\n\nThis closes the referral, and ${to} stops expecting her. It stays in her history. If she still needs the hospital, send a new referral.`)) return;
    setClosing(true);
    try { await onCameBack!(); } finally { setClosing(false); }
  }

  // ---- hero: the one thing the nurse needs to know now ----
  let hero: { tone: "amber" | "red" | "green" | "blue"; icon: "alert" | "check" | "clock" | "sync"; title: string; text: string; big?: string; bigLabel?: string };
  if (cancelled) {
    hero = { tone: "blue", icon: "check", title: "Referral cancelled", text: `${r.closedReason ?? "Cancelled by your facility"}. Everyone who was alerted at ${to} has been told to stand down.` };
  } else if (r.notYetSent && r.sendError) {
    hero = { tone: "red", icon: "alert", title: "The server did not accept this referral", text: `${r.sendError}. Nobody at ${to} has been alerted. Phone them now, and tell your administrator.` };
  } else if (r.notYetSent) {
    hero = { tone: "amber", icon: "sync", title: "Not yet sent", text: `Saved on this phone. It sends automatically when you are back online. Nobody at ${to} has been alerted yet.` };
  } else if (open) {
    hero = {
      tone: "red", icon: "alert", title: `Waiting for ${to} to answer`,
      text: `Level ${Math.min(level, LEVELS)} of ${LEVELS} alerted${r.cycle > 1 ? ` (repeat round ${r.cycle})` : ""}. ${level < LEVELS ? `Next level in ${mmss(toNext)}.` : `The whole chain is alerted again in ${mmss(toNext)}.`}`,
      big: mmss(now - r.dispatchedAt), bigLabel: "unanswered",
    };
  } else if (missed) {
    hero = { tone: "red", icon: "alert", title: `Did not arrive by ${dayLabel(r.reportBy!)}`, text: `${to} has not recorded her arrival. Phone ${first} or her next of kin, then the hospital. If she came back here, record it below.` };
  } else if (closed) {
    hero = { tone: "blue", icon: "check", title: "Referral closed", text: r.closedReason ? `Outcome: ${r.closedReason}` : "The receiving facility has closed this referral." };
  } else if (arrived) {
    hero = { tone: "green", icon: "check", title: `She has arrived at ${to}`, text: "The receiving team has recorded her arrival. They will record the outcome." };
  } else {
    hero = { tone: "green", icon: "check", title: `${r.acknowledgedBy ?? "The receiving team"} acknowledged`, text: `${to} is expecting her${ackAfter ? `. Answered after ${ackAfter}` : ""}. Arrange transport now.`, big: ackAfter ?? undefined, bigLabel: ackAfter ? "to answer" : undefined };
  }

  // ---- journey ----
  const steps: Step[] = [{ title: "Saved on this phone", sub: clock(r.dispatchedAt), tone: "done" }];
  if (r.notYetSent) {
    steps.push({ title: "Sent to the server", sub: r.sendError ? "Not accepted" : offline ? "Waiting for network" : "Sending…", tone: r.sendError ? "bad" : "now" });
    steps.push({ title: `${to} alerted`, tone: "wait" }, { title: "Acknowledged", tone: "wait" });
  } else {
    steps.push({ title: "Sent to the server", sub: `${clock(r.dispatchedAt)} · reference ${r.referenceCode}`, tone: "done" });
    // A cancelled referral shows what happened, not escalation steps that will never run.
    for (let l = 1; l <= (cancelled ? 0 : LEVELS); l++) {
      const fired = acked ? l <= Math.max(level, 1) : l <= level;
      if (acked && !fired) continue; // answered before this level was needed
      const isNext = open && l === level + 1;
      steps.push({
        title: l === 1 ? `${to} alerted` : `Escalated to level ${l}`,
        sub: fired ? (acked ? "Alerted" : l === level ? "Alerted · no answer yet" : "Alerted · no answer") : isNext ? `In ${mmss(toNext)}` : "If still unanswered",
        tone: fired ? (acked ? "done" : l === level ? "now" : "bad") : "wait",
      });
    }
    if (open && level >= LEVELS) steps.push({ title: "Whole chain alerted again", sub: `In ${mmss(toNext)}`, tone: "wait" });
    if (cancelled) steps.push({ title: "Cancelled by your facility", sub: r.closedReason, tone: "bad" });
    else steps.push({ title: acked ? `Acknowledged by ${r.acknowledgedBy ?? "the receiving team"}` : "Acknowledged", sub: r.acknowledgedAt ? `${clock(r.acknowledgedAt)} · after ${ackAfter}` : undefined, tone: acked ? "done" : "wait" });
    if (!cancelled) {
      steps.push({ title: "Arrived", tone: arrived ? "done" : "wait" });
      steps.push({ title: "Outcome recorded", sub: r.closedReason, tone: closed ? "done" : "wait" });
    }
  }

  const progress = open && r.nextDueAt ? Math.min(1, Math.max(0, 1 - toNext / 15000)) : 0;

  return (
    <div className="rd-status">
      <div className="rd-status__main">
        <button type="button" className="rd-back" onClick={onBack}><Icon name="back" size={15} />Referrals</button>

        <section className={`rd-card rd-hero-status rd-hero-status--${hero.tone}`} aria-live="polite">
          <span className="rd-hero-status__icon"><Icon name={hero.icon} size={22} /></span>
          <div className="rd-hero-status__text">
            <h2>{hero.title}</h2>
            <p>{hero.text}</p>
          </div>
          {hero.big && <div className="rd-hero-status__big"><strong>{hero.big}</strong><small>{hero.bigLabel}</small></div>}
          {open && (
            <div className="rd-hero-status__ladder" aria-hidden="true">
              {Array.from({ length: LEVELS }, (_, i) => i + 1).map((l) => (
                <span key={l} className={l <= level ? "on" : l === level + 1 ? "next" : ""}>
                  {l === level + 1 && <i style={{ width: `${progress * 100}%` }} />}<b>L{l}</b>
                </span>
              ))}
            </div>
          )}
        </section>

        <section className="rd-card">
          <div className="rd-card__head"><h3>Journey</h3>{open && <span className="rd-faint rd-small">Updates live from the server</span>}</div>
          <ol className="rd-journey">
            {steps.map((s, i) => (
              <li key={`${s.title}-${i}`} className={s.tone}>
                <span className="rd-journey__dot">{s.tone === "done" ? <Icon name="check" size={12} /> : s.tone === "bad" ? "!" : null}</span>
                <div><strong>{s.title}</strong>{s.sub && <small>{s.sub}</small>}</div>
              </li>
            ))}
          </ol>
        </section>
      </div>

      <aside className="rd-status__side">
        <div className="rd-card rd-refcard">
          <div className="rd-refcard__who">
            <span className="rd-avatar rd-avatar--lg">{r.motherName.split(" ").map((n) => n[0]).join("").slice(0, 2)}</span>
            <div><strong>{r.motherName}</strong><small>{r.motherAge ? `${r.motherAge} years · ` : ""}to {to}</small></div>
          </div>
          <div className="rd-refcard__chips">
            <span className={`rd-chip ${r.urgency === "ROUTINE" ? "rd-chip--grey" : "rd-chip--red"}`}>{urgencyLabel(r.urgency)}</span>
            {!r.notYetSent && <span className="rd-chip rd-chip--grey">Sent {clock(r.dispatchedAt).slice(0, 5)}</span>}
          </div>
          {!r.notYetSent && (
            <div className="rd-refcard__code">
              <small>Reference code</small>
              <strong>{r.referenceCode}</strong>
              <p>Give this to her family and the receiving desk. It is the only thing SMS messages carry.</p>
            </div>
          )}
          <div className="rd-refcard__reason"><small>Reason</small><p>{r.reason}</p></div>
          {r.reportBy && <div className="rd-refcard__reason"><small>Report by</small><p className={missed ? "rd-text-red" : ""}>{dayLabel(r.reportBy)}{missed ? " · did not arrive" : ""}</p></div>}

          {r.notYetSent ? (
            <button type="button" className="rd-btn rd-btn--primary rd-block" disabled={offline} onClick={onRetry}><Icon name="sync" />{offline ? "Waiting for network" : "Try sending now"}</button>
          ) : (
            <button type="button" className={`rd-btn rd-block ${open ? "rd-btn--danger" : "rd-btn--outline"}`}
              onClick={() => alert("Calls use the receiving desk number from the facility record. It is not set in the demo data.")}>
              <Icon name="phone" />Call {to}
            </button>
          )}
          <button type="button" className="rd-btn rd-btn--outline rd-block" onClick={onOpenMother}>Open {r.motherName.split(" ")[0]}'s profile</button>
          {canCameBack && (
            <button type="button" className="rd-btn rd-btn--ghost rd-block" disabled={closing || offline} onClick={() => void cameBack()}>
              <Icon name="back" />{closing ? "Saving…" : `${first} came back to us`}
            </button>
          )}
          {canManage && !closed && !arrived && onEdit && onCancel && (
            <div className="rd-manage">
              <button type="button" className="rd-btn rd-btn--outline" onClick={() => setPanel(panel === "edit" ? null : "edit")}><Icon name="edit" size={15} />Edit</button>
              <button type="button" className="rd-btn rd-btn--outline rd-btn--danger-text" onClick={() => setPanel(panel === "cancel" ? null : "cancel")}><Icon name="alert" size={15} />Cancel referral</button>
            </div>
          )}
          {panel === "edit" && onEdit && <EditPanel r={r} onClose={() => setPanel(null)} onSave={onEdit} />}
          {panel === "cancel" && onCancel && <CancelPanel r={r} to={to} onClose={() => setPanel(null)} onConfirm={onCancel} />}
          {(open || r.notYetSent) && (
            <p className="rd-refcard__note"><Icon name="shield" size={13} />{r.notYetSent ? "If it is urgent, phone the facility now. Don't wait for the network." : "Timers run on the server, so this keeps escalating even if this phone goes offline."}</p>
          )}
        </div>
      </aside>
    </div>
  );
}

/** Edit a referral. Sent: the reason only. Still on this phone: also the destination and urgency. */
function EditPanel({ r, onClose, onSave }: { r: ReferralDto; onClose: () => void; onSave: (patch: { reason: string; toFacilityId?: string; urgency?: ReferralDto["urgency"] }) => Promise<void> }) {
  const [reason, setReason] = useState(r.reason);
  const [to, setTo] = useState(r.toFacilityId);
  const [urgency, setUrgency] = useState(r.urgency);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const unsent = !!r.notYetSent;
  const options = facilities.filter((f) => ["HC IV", "RRH"].includes(f.level) && f.id !== r.fromFacilityId);
  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!reason.trim()) return setError("Write a reason for the referral.");
    setBusy(true); setError("");
    try { await onSave({ reason: reason.trim(), ...(unsent ? { toFacilityId: to, urgency } : {}) }); onClose(); }
    catch (err) { setError((err as Error).message); }
    finally { setBusy(false); }
  }
  return (
    <form className="rd-manage__panel" onSubmit={save}>
      <h4>Edit referral</h4>
      {unsent && (
        <>
          <label>Send to
            <select value={to} onChange={(e) => setTo(e.target.value)}>{options.map((f) => <option key={f.id} value={f.id}>{f.name} ({f.level})</option>)}</select>
          </label>
          <label>Urgency
            <select value={urgency} onChange={(e) => setUrgency(e.target.value as ReferralDto["urgency"])}>
              <option value="ROUTINE">Routine</option><option value="URGENT">Urgent</option><option value="EMERGENCY">Emergency</option>
            </select>
          </label>
        </>
      )}
      <label>Reason
        <textarea rows={3} value={reason} onChange={(e) => setReason(e.target.value)} required />
      </label>
      {!unsent && <p className="rd-small rd-faint">The receiving team is told it was updated. To change where she is going or how urgent it is, cancel this referral and send a new one.</p>}
      {error && <p role="alert" className="rd-auth__error">{error}</p>}
      <div className="rd-manage__row">
        <button type="submit" className="rd-btn rd-btn--primary" disabled={busy}>{busy ? "Saving…" : unsent ? "Save and send" : "Save change"}</button>
        <button type="button" className="rd-btn rd-btn--outline" onClick={onClose}>Close</button>
      </div>
    </form>
  );
}

/** Cancel a referral. Says plainly who will be told. */
function CancelPanel({ r, to, onClose, onConfirm }: { r: ReferralDto; to: string; onClose: () => void; onConfirm: (reason?: string) => Promise<void> }) {
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const unsent = !!r.notYetSent;
  async function go() {
    setBusy(true); setError("");
    try { await onConfirm(reason.trim() || undefined); onClose(); }
    catch (err) { setError((err as Error).message); setBusy(false); }
  }
  return (
    <div className="rd-manage__panel" role="alertdialog" aria-label="Cancel referral">
      <h4>Cancel this referral?</h4>
      <p className="rd-small">
        {unsent
          ? `Nobody at ${to} has been alerted, so this simply removes it from your phone.`
          : `Everyone who was alerted at ${to} is told to stand down. Her next of kin, if they were told, are told too. This cannot be undone.`}
      </p>
      {!unsent && (
        <label>Why? (optional, kept on the record, never sent by SMS)
          <input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="For example: she improved, sent in error" maxLength={300} />
        </label>
      )}
      {error && <p role="alert" className="rd-auth__error">{error}</p>}
      <div className="rd-manage__row">
        <button type="button" className="rd-btn rd-btn--danger" disabled={busy} onClick={() => void go()}>{busy ? "Cancelling…" : "Yes, cancel referral"}</button>
        <button type="button" className="rd-btn rd-btn--outline" onClick={onClose}>Keep it</button>
      </div>
    </div>
  );
}
