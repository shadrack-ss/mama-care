import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { uuidv7 } from "uuidv7";
import { facilities, type FlagDetailWire, type MotherDto, type RecordDeliveryRequest, type ReferralDto } from "../api";
import { notificationsSupported } from "../components/Alerts";
import { dayLabel, didNotArrive, isOpen, stateLabel, urgencyLabel, useNow } from "../lib/labels";
import { META, db } from "../lib/storage/db";
import { storageEstimate } from "../lib/storage/persist";
import { useApp } from "../state/app";
import { discardRefused, loadOutbox } from "../state/sync";
import { Icon } from "./Icon";

const facilityName = (id: string) => facilities.find((f) => f.id === id)?.name ?? "Facility";
const mmss = (ms: number) => { const s = Math.max(0, Math.floor(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`; };
const when = (ms: number) => new Date(ms).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
const initials = (n: string) => n.split(" ").map((x) => x[0]).join("").slice(0, 2);

function Pick<T extends string>({ value, options, onChange, label }: { value: T; options: [T, string, string?][]; onChange: (v: T) => void; label: string }) {
  return (
    <div className="rd-pick" role="radiogroup" aria-label={label}>
      {options.map(([v, title, sub]) => (
        <button key={v} type="button" role="radio" aria-checked={value === v} onClick={() => onChange(v)}>
          <span className="rd-fac__radio" /><span><strong>{title}</strong>{sub && <small>{sub}</small>}</span>
        </button>
      ))}
    </div>
  );
}

// ============================== Record delivery ==============================

/** Delivery record. Saving ends the pregnancy episode and starts the postnatal schedule (day 3, 7, 42). */
export function DeliveryForm({ mother: m, defaultPlace, offline, onBack, onSave }: {
  mother: MotherDto; defaultPlace: string; offline: boolean; onBack: () => void; onSave: (req: RecordDeliveryRequest) => Promise<void>;
}) {
  const [at, setAt] = useState(() => { const d = new Date(Date.now() - 3600_000); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 16); });
  const [place, setPlace] = useState(defaultPlace);
  const [mode, setMode] = useState<RecordDeliveryRequest["mode"]>("SVD");
  const [weight, setWeight] = useState("");
  const [baby, setBaby] = useState<RecordDeliveryRequest["babyOutcome"]>("LIVE_BIRTH");
  const [outcome, setOutcome] = useState<RecordDeliveryRequest["motherOutcome"]>("STABLE");
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);

  async function submit() {
    const t = new Date(at).getTime();
    if (!at || Number.isNaN(t)) return setError("Enter the date and time of delivery.");
    if (t > Date.now() + 5 * 60_000) return setError("The delivery time can't be in the future.");
    const w = weight ? Number(weight) : undefined;
    if (w !== undefined && (Number.isNaN(w) || w < 0.3 || w > 7)) return setError("Check the birth weight (expected 0.3–7 kg).");
    setError(""); setBusy(true);
    try {
      await onSave({
        id: uuidv7(), idemKey: uuidv7(), deliveredAt: new Date(at).toISOString(), place, mode,
        babyWeightKg: w, babyOutcome: baby, motherOutcome: outcome, note: note.trim() || undefined, clientTime: new Date().toISOString(),
      });
      setDone(true);
    } catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  }

  if (done) {
    const loss = baby !== "LIVE_BIRTH";
    return (
      <div className="rd-card rd-visit-done">
        <span className="rd-visit-done__icon"><Icon name="check" size={28} /></span>
        <h2>Delivery recorded</h2>
        <p className="rd-muted">{offline ? "Saved on this phone, and sent when you are back online. " : ""}
          {loss ? "Messages that assume a living baby are cancelled. Follow-up for the mother continues with suitable wording." : "Postnatal check-ups are booked for day 3, day 7 and day 42."}</p>
        <div className="rd-visit-done__actions">
          <button type="button" className="rd-btn rd-btn--primary" onClick={onBack}>Back to {m.name.split(" ")[0]}'s profile</button>
        </div>
      </div>
    );
  }

  return (
    <div className="rd-narrow">
      <button type="button" className="rd-back" onClick={onBack}><Icon name="back" size={15} />{m.name}</button>
      <header className="rd-card rd-visit__head">
        <span className="rd-avatar rd-avatar--lg">{initials(m.name)}</span>
        <div><p className="rd-visit__eyebrow">Record delivery</p><h2>{m.name}</h2><p className="rd-muted">{m.careId ?? m.code} · {m.age} years · G{m.gravida} · due {m.edd}</p></div>
      </header>

      <section className="rd-card">
        <div className="rd-card__head"><h3><span className="rd-num">1</span>When and where</h3></div>
        <div className="rd-card__body rd-form">
          <div className="rd-form__grid">
            <label className="rd-field"><span className="rd-label">Date and time</span><input type="datetime-local" value={at} onChange={(e) => setAt(e.target.value)} /></label>
            <label className="rd-field"><span className="rd-label">Place</span>
              <select value={place} onChange={(e) => setPlace(e.target.value)}>{facilities.map((f) => <option key={f.id}>{f.name}</option>)}<option>Home or other</option></select>
            </label>
          </div>
          <div className="rd-field"><span className="rd-label">How she delivered</span>
            <Pick label="Mode of delivery" value={mode} onChange={setMode} options={[["SVD", "Normal vaginal"], ["ASSISTED", "Assisted vaginal", "Vacuum or forceps"], ["CAESAREAN", "Caesarean"]]} />
          </div>
        </div>
      </section>

      <section className="rd-card">
        <div className="rd-card__head"><h3><span className="rd-num">2</span>Baby</h3></div>
        <div className="rd-card__body rd-form">
          <Pick label="Baby outcome" value={baby} onChange={setBaby} options={[["LIVE_BIRTH", "Born alive"], ["STILLBIRTH", "Stillbirth"], ["NEONATAL_DEATH", "Died after birth", "Neonatal death"]]} />
          {baby === "LIVE_BIRTH" && (
            <label className="rd-field rd-field--short"><span className="rd-label">Birth weight <em>optional</em></span>
              <span className="rd-unit"><input inputMode="decimal" value={weight} onChange={(e) => setWeight(e.target.value.replace(/[^\d.]/g, ""))} placeholder="e.g. 3.2" /><i>kg</i></span>
            </label>
          )}
        </div>
      </section>

      <section className="rd-card">
        <div className="rd-card__head"><h3><span className="rd-num">3</span>Mother</h3></div>
        <div className="rd-card__body rd-form">
          <Pick label="Mother outcome" value={outcome} onChange={setOutcome} options={[["STABLE", "Stable"], ["COMPLICATION", "Complication"], ["REFERRED_ONWARD", "Referred onward"], ["DIED", "Maternal death"]]} />
          <label className="rd-field"><span className="rd-label">Note <em>optional</em></span><textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Anything the next clinician should know" /></label>
        </div>
      </section>

      {error && <p className="rd-field-error">{error}</p>}
      <div className="rd-actions-bar">
        <button type="button" className="rd-btn rd-btn--ghost" onClick={onBack}>Cancel</button>
        <button type="button" className="rd-btn rd-btn--primary rd-btn--lg" disabled={busy} onClick={() => void submit()}>{busy ? "Saving…" : "Save delivery"}</button>
      </div>
    </div>
  );
}

// ============================== Referrals list ==============================

/** All referrals for the nurse: the ones she sent (default) and any her facility receives. */
export function ReferralsList({ referrals, facilityId, preferIncoming, onOpen, onArrive, onClose }: {
  referrals: ReferralDto[]; facilityId: string; preferIncoming?: boolean; onOpen: (id: string) => void;
  onArrive: (id: string) => Promise<void>; onClose: (id: string, result: string) => Promise<void>;
}) {
  const now = useNow(500);
  const sent = referrals.filter((r) => r.fromFacilityId === facilityId);
  const incoming = referrals.filter((r) => r.toFacilityId === facilityId && !r.notYetSent);
  const [tab, setTab] = useState<"sent" | "in">(preferIncoming ? "in" : sent.length || !incoming.length ? "sent" : "in");
  const rows = (tab === "sent" ? sent : incoming).sort((a, b) => Number(isOpen(b) || !!b.notYetSent) - Number(isOpen(a) || !!a.notYetSent) || b.dispatchedAt - a.dispatchedAt);
  const waiting = sent.filter((r) => isOpen(r)).length;
  const unsent = sent.filter((r) => r.notYetSent).length;
  const answered = sent.filter((r) => !!r.acknowledgedAt).length;
  const missed = sent.filter(didNotArrive).length;

  const chip = (r: ReferralDto) => {
    if (r.notYetSent) return <span className={`rd-chip ${r.sendError ? "rd-chip--red" : "rd-chip--amber"}`}>{r.sendError ? "Not accepted" : "Not yet sent"}</span>;
    if (didNotArrive(r)) return <span className="rd-chip rd-chip--red">Did not arrive · due {dayLabel(r.reportBy!)}</span>;
    if (isOpen(r)) return <span className="rd-chip rd-chip--red"><i className="rd-dot" />Level {r.level ?? 1} · next {mmss((r.nextDueAt ?? now) - now)}</span>;
    if (r.state === "ACKNOWLEDGED") return <span className="rd-chip rd-chip--green">Acknowledged{r.reportBy ? ` · by ${dayLabel(r.reportBy)}` : ""}</span>;
    if (r.state === "ARRIVED") return <span className="rd-chip rd-chip--green">Arrived</span>;
    return <span className="rd-chip rd-chip--grey">{stateLabel(r)}</span>;
  };

  return (
    <div className="rd-page">
      <div className="rd-stats rd-stats--3">
        <div className={`rd-stat ${waiting ? "rd-stat--red" : ""}`}><span className="rd-stat__label"><span className="rd-stat__icon"><Icon name="alert" size={16} /></span>Waiting for an answer</span><span className="rd-stat__value">{waiting}</span><span className="rd-stat__hint">{missed ? `Escalating now · ${missed} did not arrive` : "Escalating now"}</span></div>
        <div className={`rd-stat ${unsent ? "rd-stat--amber" : ""}`}><span className="rd-stat__label"><span className="rd-stat__icon"><Icon name="sync" size={16} /></span>Not yet sent</span><span className="rd-stat__value">{unsent}</span><span className="rd-stat__hint">Saved on this phone</span></div>
        <div className="rd-stat"><span className="rd-stat__label"><span className="rd-stat__icon"><Icon name="check" size={16} /></span>Answered</span><span className="rd-stat__value">{answered}</span><span className="rd-stat__hint">Acknowledged by the hospital</span></div>
      </div>

      <section className="rd-card">
        <div className="rd-card__head">
          <div className="rd-tabs rd-tabs--inline" role="tablist">
            <button role="tab" aria-selected={tab === "sent"} onClick={() => setTab("sent")}>Sent by us ({sent.length})</button>
            <button role="tab" aria-selected={tab === "in"} onClick={() => setTab("in")}>Coming to us ({incoming.length})</button>
          </div>
        </div>
        {rows.length === 0 ? (
          <div className="rd-empty"><Icon name="arrows" size={22} /><p>{tab === "sent" ? "No referrals sent yet. Refer a mother from her profile." : "No referrals coming to this facility."}</p></div>
        ) : (
          <table className="rd-table">
            <thead><tr><th>Mother</th><th>Reason</th><th>{tab === "sent" ? "To" : "From"}</th><th>Sent</th><th>Status</th><th className="rd-right">Action</th></tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id} onClick={() => onOpen(r.id)} className={isOpen(r) || didNotArrive(r) ? "rd-row--hot" : ""}>
                  <td><div className="rd-person"><strong>{r.motherName}</strong><small>{urgencyLabel(r.urgency)}{r.notYetSent ? "" : ` · ${r.referenceCode}`}</small></div></td>
                  <td className="rd-clip">{r.reason}</td>
                  <td>{facilityName(tab === "sent" ? r.toFacilityId : r.fromFacilityId)}</td>
                  <td className="rd-nowrap rd-muted">{when(r.dispatchedAt)}</td>
                  <td>{chip(r)}</td>
                  <td className="rd-right" onClick={(e) => e.stopPropagation()}>
                    {tab === "in" && r.state === "ACKNOWLEDGED" ? <button type="button" className="rd-btn rd-btn--outline rd-btn--sm" onClick={() => void onArrive(r.id)}>Mark arrived</button>
                      : tab === "in" && r.state === "ARRIVED" ? <button type="button" className="rd-btn rd-btn--outline rd-btn--sm" onClick={() => void onClose(r.id, "Admitted")}>Close</button>
                      : <button type="button" className="rd-btn rd-btn--outline rd-btn--sm" onClick={() => onOpen(r.id)}>{isOpen(r) ? "Track" : "View"}</button>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </div>
  );
}

// ============================== Flag review ==============================

/** One risk flag: why it fired, the rule as configured, and what the clinician can do. Flags never block. */
export function FlagReview({ flag: f, offline, onBack, onAcknowledge, onRecordHb, onRefer }: {
  flag: FlagDetailWire; offline: boolean; onBack: () => void;
  onAcknowledge: () => Promise<void>; onRecordHb: (value: number) => Promise<void>; onRefer: () => void;
}) {
  const [hb, setHb] = useState("");
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const isHb = f.ruleCode === "MISSING_HB";
  const high = f.severity === "HIGH";

  async function saveHb() {
    const v = Number(hb);
    if (!hb || Number.isNaN(v) || v < 2 || v > 22) return setError("Enter a haemoglobin value between 2 and 22 g/dL.");
    setError(""); setBusy("hb");
    try { await onRecordHb(v); } catch (e) { setError((e as Error).message); } finally { setBusy(""); }
  }

  return (
    <div className="rd-narrow">
      <button type="button" className="rd-back" onClick={onBack}><Icon name="back" size={15} />{f.motherName}</button>
      <section className={`rd-card rd-hero-status rd-hero-status--${f.status === "RESOLVED" ? "green" : high ? "red" : "amber"} rd-hero-status--static`}>
        <span className="rd-hero-status__icon"><Icon name={f.status === "RESOLVED" ? "check" : "alert"} size={22} /></span>
        <div className="rd-hero-status__text">
          <h2>{f.title}</h2>
          <p>{f.contextLabel} · raised {when(Date.parse(f.raisedAt))}</p>
        </div>
        <span className={`rd-chip ${f.status === "OPEN" ? (high ? "rd-chip--red" : "rd-chip--amber") : "rd-chip--green"}`}>
          {f.status === "OPEN" ? (high ? "High · open" : "Watch · open") : f.status === "ACKNOWLEDGED" ? `Acknowledged${f.acknowledgedBy ? ` by ${f.acknowledgedBy}` : ""}` : "Resolved"}
        </span>
      </section>

      <section className="rd-card">
        <div className="rd-card__body rd-flag">
          <div><h4>Why this was flagged</h4><p>{f.why}</p></div>
          <div className="rd-flag__rule"><h4>The rule</h4><p>{f.ruleText}</p><small>{f.ruleCode} · version {f.ruleVersion} · set by your administrator · thresholds are provisional</small></div>
          <p className="rd-flag__note"><Icon name="shield" size={14} />This informs you. It never blocks her care: you decide what to do.{offline ? " You are offline: actions are saved on this phone." : ""}</p>
        </div>
      </section>

      {f.status !== "RESOLVED" && (
        <section className="rd-card">
          <div className="rd-card__head"><h3>What you can do</h3></div>
          <div className="rd-card__body rd-flag-actions">
            {isHb && (
              <div className="rd-flag-hb">
                <div><strong>Record her haemoglobin</strong><small>Saving a result resolves this flag.</small></div>
                <span className="rd-unit"><input inputMode="decimal" value={hb} onChange={(e) => setHb(e.target.value.replace(/[^\d.]/g, ""))} placeholder="e.g. 11.2" aria-label="Haemoglobin" /><i>g/dL</i></span>
                <button type="button" className="rd-btn rd-btn--primary" disabled={!!busy} onClick={() => void saveHb()}>{busy === "hb" ? "Saving…" : "Save result"}</button>
              </div>
            )}
            {error && <p className="rd-field-error">{error}</p>}
            <div className="rd-flag-buttons">
              {f.status === "OPEN" && (
                <button type="button" className="rd-btn rd-btn--outline" disabled={!!busy} onClick={async () => { setBusy("ack"); try { await onAcknowledge(); } finally { setBusy(""); } }}>
                  <Icon name="check" />{busy === "ack" ? "Saving…" : "I've seen this (acknowledge)"}
                </button>
              )}
              <button type="button" className="rd-btn rd-btn--outline" onClick={onRefer}><Icon name="arrows" />Refer to hospital</button>
            </div>
          </div>
        </section>
      )}
    </div>
  );
}

// ============================== Sync centre ==============================

/** What is still on this phone, what was refused and why, and the phone's state. Demo controls below. */
export function SyncCentre({ pendingCount, nameOf, onSyncNow, onSignOut }: {
  pendingCount: number; nameOf: (motherId: string) => string; onSyncNow: () => void; onSignOut: () => void;
}) {
  const qc = useQueryClient();
  const { key, offline, simulatedOffline, setSimulatedOffline, membership, session, setFacility } = useApp();
  const outbox = useQuery({ queryKey: ["outbox", pendingCount], queryFn: () => loadOutbox(key!, nameOf), enabled: !!key, refetchInterval: 3000 });
  const phone = useQuery({
    queryKey: ["phone"], refetchInterval: 10_000,
    queryFn: async () => ({ est: await storageEstimate(), persistent: (await db.meta.get(META.persistentStorage))?.value as boolean | undefined, last: (await db.meta.get("lastSyncedAt"))?.value as number | undefined }),
  });
  const items = outbox.data ?? [];
  const waiting = items.filter((i) => !i.sent && !i.error);
  const refused = items.filter((i) => !i.sent && i.error);
  const sent = items.filter((i) => i.sent);
  const last = phone.data?.last ? new Date(phone.data.last).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" }) : "not yet";
  const est = phone.data?.est;
  const used = est && est.quota ? Math.max(1, Math.round((est.usage / est.quota) * 100)) : 0;
  const perm = notificationsSupported() ? Notification.permission : "denied";

  const tone = refused.length ? "red" : waiting.length || offline ? "amber" : "green";
  const title = refused.length ? `${refused.length} item${refused.length > 1 ? "s" : ""} not accepted by the server`
    : waiting.length ? `${offline ? "Offline · " : ""}${waiting.length} item${waiting.length > 1 ? "s" : ""} waiting to send` : offline ? "Offline · nothing waiting" : "Everything is sent";

  async function discard(seq: number) {
    if (!window.confirm("Remove this item from the phone? It was not accepted by the server, so nobody has received it. If it is a referral, phone the facility.")) return;
    await discardRefused(seq);
    await qc.invalidateQueries();
  }

  return (
    <div className="rd-page rd-sync">
      <section className={`rd-card rd-hero-status rd-hero-status--${tone} rd-hero-status--static`}>
        <span className="rd-hero-status__icon"><Icon name={tone === "green" ? "check" : tone === "red" ? "alert" : "sync"} size={22} /></span>
        <div className="rd-hero-status__text"><h2>{title}</h2><p>Last synced {last}. Urgent referrals always send first.</p></div>
        <button type="button" className="rd-btn rd-btn--outline" disabled={offline} onClick={onSyncNow}><Icon name="sync" />Sync now</button>
      </section>

      <div className="rd-grid-2">
        <section className="rd-card">
          <div className="rd-card__head"><h3>On this phone</h3></div>
          {items.length === 0 && <div className="rd-empty"><Icon name="check" size={22} /><p>Nothing waiting. Everything you saved has reached the server.</p></div>}
          <div className="rd-outbox">
            {refused.map((i) => (
              <div className="rd-ob rd-ob--bad" key={i.id}>
                <span className="rd-ob__icon"><Icon name="alert" size={16} /></span>
                <div><strong>{i.label}</strong><small>Not accepted: {i.error}</small></div>
                <button type="button" className="rd-btn rd-btn--outline rd-btn--sm" onClick={() => void discard(i.seq!)}>Remove</button>
              </div>
            ))}
            {waiting.map((i) => (
              <div className="rd-ob" key={i.id}>
                <span className="rd-ob__icon rd-ob__icon--amber"><Icon name="clock" size={16} /></span>
                <div><strong>{i.label}</strong><small>{i.sub}{i.at ? ` · saved ${new Date(i.at).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}` : ""}</small></div>
                <span className="rd-chip rd-chip--amber">Waiting</span>
              </div>
            ))}
            {sent.map((i) => (
              <div className="rd-ob" key={i.id}>
                <span className="rd-ob__icon rd-ob__icon--green"><Icon name="check" size={16} /></span>
                <div><strong>{i.label}</strong><small>{i.sub}</small></div>
                <span className="rd-chip rd-chip--green">Sent</span>
              </div>
            ))}
          </div>
        </section>

        <div className="rd-side-stack">
          <section className="rd-card">
            <div className="rd-card__head"><h3>This phone</h3></div>
            <dl className="rd-facts-list">
              <div><dt>Connection</dt><dd>{offline ? (simulatedOffline ? "Offline (simulated)" : "Offline") : "Online"}</dd></div>
              <div><dt>Saved data</dt><dd>Encrypted · {used}% of space used</dd></div>
              <div><dt>Locks after</dt><dd>5 minutes idle</dd></div>
              <div><dt>Alerts</dt><dd>{perm === "granted" ? "Allowed" : perm === "denied" ? "Blocked" : "Not enabled"}</dd></div>
            </dl>
            {phone.data?.persistent === false && <p className="rd-small rd-muted rd-pad">The browser did not grant permanent storage. Sync often.</p>}
          </section>

          <section className="rd-card">
            <div className="rd-card__head"><h3>Demo controls</h3></div>
            <div className="rd-card__body rd-form">
              <button type="button" role="switch" aria-checked={simulatedOffline} className="rd-switch" onClick={() => setSimulatedOffline(!simulatedOffline)}>
                <span><strong>Simulate offline</strong><small>Show what happens with no network: saving still works.</small></span><i aria-hidden="true" />
              </button>
              {session && session.memberships.length > 1 && (
                <label className="rd-field"><span className="rd-label">Facility</span>
                  <select value={membership?.facilityId} onChange={(e) => setFacility(e.target.value)}>
                    {session.memberships.map((x) => <option key={x.facilityId} value={x.facilityId}>{x.facilityName} ({x.role.toLowerCase()})</option>)}
                  </select>
                </label>
              )}
              <button type="button" className="rd-btn rd-btn--outline rd-block" onClick={onSignOut}><Icon name="logout" />Sign out</button>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
