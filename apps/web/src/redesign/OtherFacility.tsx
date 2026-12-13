import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import type { AccessRequestResponse, MotherSummaryWire, ResultWire, SharedRecordWire } from "@mama-care/shared";
import { api } from "../api";
import { Icon } from "./Icon";

const date = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
const days = (iso: string) => Math.max(0, Math.ceil((Date.parse(iso) - Date.now()) / 864e5));
const untilText = (iso: string) => { const h = (Date.parse(iso) - Date.now()) / 36e5; return h < 48 ? `${Math.max(1, Math.round(h))} hours` : `${days(iso)} days`; };

const LABEL: Record<string, string> = {
  HB: "Hb", WEIGHT_KG: "Weight", HIV: "HIV", SYPHILIS: "Syphilis", URINE_PROTEIN: "Urine protein", BLOOD_GLUCOSE: "Blood sugar", FETAL_HEART_RATE: "Baby's heart rate",
  FUNDAL_HEIGHT_CM: "Fundal height", TETANUS_DOSE: "Tetanus dose", IPTP_DOSE: "IPTp dose",
};
const QUAL: Record<string, string> = { NEGATIVE: "negative", POSITIVE: "positive", TRACE: "trace", PLUS_1: "+", PLUS_2: "++", PLUS_3: "+++" };

/** "BP 128/82", "Hb 10.4 g/dL", "HIV negative". Blood pressure's two readings are shown as one. */
function formatResults(results: ResultWire[]): string[] {
  const sys = results.find((r) => r.code === "BP_SYSTOLIC" && r.value != null);
  const dia = results.find((r) => r.code === "BP_DIASTOLIC" && r.value != null);
  const out = sys && dia ? [`BP ${sys.value}/${dia.value}`] : [];
  for (const r of results) {
    if (r.code === "BP_SYSTOLIC" || r.code === "BP_DIASTOLIC") continue;
    const name = LABEL[r.code] ?? r.code;
    if (r.status === "NOT_PERFORMED") out.push(`${name} not done`);
    else if (r.status === "PENDING") out.push(`${name} pending`);
    else out.push(`${name} ${r.qualitative ? QUAL[r.qualitative] ?? r.qualitative : `${r.value ?? ""}${r.unit ? ` ${r.unit}` : ""}`}`.trim());
  }
  return out;
}

/**
 * A mother who has moved to this area without a referral. Find her by exact ID, ask for her consent (a code to her
 * phone, or to a next of kin only if she cannot answer), then read her history. Never searched by name.
 */
export function OtherFacility({ facilityId, onOpen }: { facilityId: string; onOpen: (motherId: string) => void }) {
  const qc = useQueryClient();
  const [id, setId] = useState("");
  const [results, setResults] = useState<MotherSummaryWire[] | null>(null);
  const [asked, setAsked] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const shared = useQuery({ queryKey: ["records-access"], queryFn: () => api.listAccess() });

  async function find(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setError(""); setResults(null);
    try { setResults(await api.lookupMother(id.trim())); setAsked(id.trim()); }
    catch (err) { setError((err as Error).message); }
    finally { setBusy(false); }
  }

  return (
    <div className="rd-of">
      <section className="rd-card rd-of__card">
        <h2>Find a mother from another facility</h2>
        <p className="rd-muted">She has moved and has no referral. Enter her <strong>Mama Care ID</strong> (on her card, like MC-7K3A-90B2) or her <strong>national ID</strong>. She can also be found from her own phone or her next of kin's, but never by name.</p>
        <form className="rd-of__find" onSubmit={find}>
          <label className="rd-sr">Mama Care ID or national ID</label>
          <input value={id} onChange={(e) => setId(e.target.value)} placeholder="MC-XXXX-XXXX or national ID" minLength={5} required autoCapitalize="characters" />
          <button type="submit" className="rd-btn rd-btn--primary" disabled={busy}>{busy ? "Looking…" : "Find"}</button>
        </form>
        {error && <p role="alert" className="rd-auth__error">{error}</p>}
        {results && results.length === 0 && (
          <p className="rd-of__none" role="status">No mother found for “{asked}” at another facility. Check the ID with her. If she is registered at <em>your</em> facility, find her under Mothers.</p>
        )}
        {results?.map((m) => <Candidate key={m.motherId} m={m} facilityId={facilityId} onOpen={() => onOpen(m.motherId)} onGranted={() => { void qc.invalidateQueries({ queryKey: ["records-access"] }); onOpen(m.motherId); }} />)}
      </section>

      <section className="rd-card rd-of__card">
        <h3>Records shared with this facility</h3>
        {shared.data?.length ? (
          <ul className="rd-of__shared">
            {shared.data.map((g) => (
              <li key={g.id}>
                <div>
                  <strong>{g.motherName}</strong> <span className="rd-faint">{g.careId} · from {g.homeFacilityName}</span>
                  <small>{g.consentBy === "MOTHER" ? "Her own consent" : g.consentBy === "KIN" ? "A next of kin consented for her" : "Emergency access"} · opened {g.viewCount} time{g.viewCount === 1 ? "" : "s"} · ends in {untilText(g.expiresAt)}</small>
                </div>
                <button type="button" className="rd-btn rd-btn--outline" onClick={() => onOpen(g.motherId)}>Open</button>
              </li>
            ))}
          </ul>
        ) : <p className="rd-muted">None yet. When a mother agrees, her record appears here for the period she allowed.</p>}
      </section>
    </div>
  );
}

function Candidate({ m, facilityId, onOpen, onGranted }: { m: MotherSummaryWire; facilityId: string; onOpen: () => void; onGranted: () => void }) {
  const [mode, setMode] = useState<null | "consent" | "emergency">(null);
  return (
    <div className="rd-of__found">
      <div className="rd-of__head">
        <span className="rd-avatar rd-avatar--lg">{m.name.split(" ").map((n) => n[0]).join("").slice(0, 2)}</span>
        <div>
          <strong>{m.name}</strong>
          <small>{m.ageYears} years · {m.village} · {m.careId}</small>
          <small>Registered at {m.facilityName}{m.lastContactAt ? ` · last seen ${date(m.lastContactAt)}` : ""}</small>
        </div>
      </div>
      <dl className="rd-of__facts">
        <div><dt>Pregnancy</dt><dd>{m.gestationalWeeks != null ? `${Math.round(m.gestationalWeeks)} weeks` : "Not pregnant now"}{m.edd ? ` · due ${date(m.edd)}` : ""}</dd></div>
        <div><dt>Blood group</dt><dd>{m.bloodGroup ?? "Not recorded"}</dd></div>
        <div><dt>Latest BP</dt><dd>{m.latestBp ? `${m.latestBp.systolic}/${m.latestBp.diastolic}` : "n/a"}</dd></div>
        <div><dt>Latest Hb</dt><dd>{m.latestHb?.value != null ? `${m.latestHb.value} g/dL` : "n/a"}</dd></div>
      </dl>
      <p className="rd-small rd-faint">This is only a summary. Her full history needs her consent.</p>

      {m.access ? (
        <div className="rd-of__have">
          <span><Icon name="check" size={15} /> Your facility can read her record for {untilText(m.access.expiresAt)}.</span>
          <button type="button" className="rd-btn rd-btn--primary" onClick={onOpen}>Open her record</button>
        </div>
      ) : mode === "consent" ? (
        <ConsentPanel m={m} facilityId={facilityId} onCancel={() => setMode(null)} onGranted={onGranted} />
      ) : mode === "emergency" ? (
        <EmergencyPanel m={m} facilityId={facilityId} onCancel={() => setMode(null)} onGranted={onGranted} />
      ) : (
        <div className="rd-manage">
          <button type="button" className="rd-btn rd-btn--primary" onClick={() => setMode("consent")}>Ask for her consent</button>
          <button type="button" className="rd-btn rd-btn--outline rd-btn--danger-text" onClick={() => setMode("emergency")}>Emergency access</button>
        </div>
      )}
    </div>
  );
}

function ConsentPanel({ m, facilityId, onCancel, onGranted }: { m: MotherSummaryWire; facilityId: string; onCancel: () => void; onGranted: () => void }) {
  const first = m.consenters[0];
  const [who, setWho] = useState(first ? (first.role === "MOTHER" ? "MOTHER" : first.kinId!) : "");
  const [sensitive, setSensitive] = useState(false);
  const [reason, setReason] = useState("");
  const [sent, setSent] = useState<AccessRequestResponse | null>(null);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const viaKin = who !== "MOTHER";
  if (!m.consenters.length) {
    return <p className="rd-auth__error" role="alert">There is no phone number on record for her or her next of kin. Use emergency access if she needs care now.</p>;
  }

  async function send(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setError("");
    try {
      setSent(await api.requestAccess(m.motherId, viaKin
        ? { facilityId, via: "KIN", kinId: who, reason: reason.trim() }
        : { facilityId, via: "MOTHER", includeSensitive: sensitive }));
    } catch (err) { setError((err as Error).message); }
    finally { setBusy(false); }
  }
  async function confirm(e: React.FormEvent) {
    e.preventDefault();
    if (!sent) return;
    setBusy(true); setError("");
    try { await api.grantAccess(m.motherId, { challengeId: sent.challengeId, code: code.trim() }); onGranted(); }
    catch (err) { setError((err as Error).message); setBusy(false); }
  }

  if (sent) {
    return (
      <form className="rd-manage__panel" onSubmit={confirm}>
        <h4>Enter the code</h4>
        <p className="rd-small">A code was texted to <strong>{sent.sentTo}</strong>. Ask them to read it out to you. It works once and expires in {Math.round(sent.expiresInSeconds / 60)} minutes.</p>
        {sent.demoCode && <p className="rd-of__demo">Demo: there is no SMS gateway in this environment, so the code is <strong>{sent.demoCode}</strong>.</p>}
        <label>6-digit code
          <input inputMode="numeric" pattern="[0-9]{6}" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))} autoFocus required />
        </label>
        {error && <p role="alert" className="rd-auth__error">{error}</p>}
        <div className="rd-manage__row">
          <button type="submit" className="rd-btn rd-btn--primary" disabled={busy || code.length !== 6}>{busy ? "Checking…" : "Open her record"}</button>
          <button type="button" className="rd-btn rd-btn--outline" onClick={() => { setSent(null); setCode(""); }}>Send again</button>
        </div>
      </form>
    );
  }
  return (
    <form className="rd-manage__panel" onSubmit={send}>
      <h4>Who is agreeing?</h4>
      <div className="rd-of__who">
        {m.consenters.map((c) => {
          const value = c.role === "MOTHER" ? "MOTHER" : c.kinId!;
          return (
            <label key={value} className={who === value ? "on" : ""}>
              <input type="radio" name={`who-${m.motherId}`} value={value} checked={who === value} onChange={() => setWho(value)} />
              <span><strong>{c.label}</strong> <small>a code goes to the phone {c.phoneHint}</small></span>
            </label>
          );
        })}
      </div>
      {!viaKin ? (
        <label className="rd-of__check">
          <input type="checkbox" checked={sensitive} onChange={(e) => setSensitive(e.target.checked)} />
          <span>Also share her HIV and syphilis results. <small>Only if she herself agrees to this. It is separate from sharing the rest.</small></span>
        </label>
      ) : (
        <label>Why can't she answer for herself? <small>Required. Kept on the record for review.</small>
          <textarea rows={2} value={reason} onChange={(e) => setReason(e.target.value)} minLength={10} maxLength={300} required placeholder="For example: unconscious, in theatre" />
        </label>
      )}
      {viaKin && <p className="rd-small rd-faint">A next of kin can open her record for 14 days. HIV and syphilis results are not included. She is told afterwards.</p>}
      {error && <p role="alert" className="rd-auth__error">{error}</p>}
      <div className="rd-manage__row">
        <button type="submit" className="rd-btn rd-btn--primary" disabled={busy || (viaKin && reason.trim().length < 10)}>{busy ? "Sending…" : "Send code"}</button>
        <button type="button" className="rd-btn rd-btn--outline" onClick={onCancel}>Back</button>
      </div>
    </form>
  );
}

function EmergencyPanel({ m, facilityId, onCancel, onGranted }: { m: MotherSummaryWire; facilityId: string; onCancel: () => void; onGranted: () => void }) {
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function go(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setError("");
    try { await api.emergencyAccess(m.motherId, { facilityId, reason: reason.trim() }); onGranted(); }
    catch (err) { setError((err as Error).message); setBusy(false); }
  }
  return (
    <form className="rd-manage__panel rd-of__emergency" onSubmit={go}>
      <h4>Emergency access to {m.name.split(" ")[0]}'s record</h4>
      <p className="rd-small">Use this only when she needs care now and nobody who can consent can be reached. Her record opens for <strong>24 hours</strong>. Your facility's in-charge is alerted straight away and will review it, and she is told afterwards. HIV and syphilis results are not included.</p>
      <label>What is happening?
        <textarea rows={2} value={reason} onChange={(e) => setReason(e.target.value)} minLength={10} maxLength={300} required placeholder="For example: unconscious on arrival, no one with her" />
      </label>
      {error && <p role="alert" className="rd-auth__error">{error}</p>}
      <div className="rd-manage__row">
        <button type="submit" className="rd-btn rd-btn--danger" disabled={busy || reason.trim().length < 10}>{busy ? "Opening…" : "Open her record now"}</button>
        <button type="button" className="rd-btn rd-btn--outline" onClick={onCancel}>Cancel</button>
      </div>
    </form>
  );
}

/** Her record as another facility may read it: read-only, every view logged. */
export function SharedRecordView({ motherId, onBack }: { motherId: string; onBack: () => void }) {
  const q = useQuery<SharedRecordWire>({ queryKey: ["shared-record", motherId], queryFn: () => api.sharedRecord(motherId), retry: false });
  if (q.isPending) return <p className="rd-muted">Opening her record…</p>;
  if (q.isError) {
    return (
      <>
        <button type="button" className="rd-back" onClick={onBack}><Icon name="back" size={15} />Other facility</button>
        <section className="rd-card rd-of__card"><p role="alert" className="rd-auth__error">{(q.error as Error).message}</p></section>
      </>
    );
  }
  const { access: a, summary: s, episodes } = q.data;
  const how = a.consentBy === "MOTHER" ? "with her own consent" : a.consentBy === "KIN" ? "with a next of kin's consent, because she could not answer" : "as emergency access";
  return (
    <div className="rd-of">
      <button type="button" className="rd-back" onClick={onBack}><Icon name="back" size={15} />Other facility</button>
      <div className={`rd-of__banner ${a.consentBy === "EMERGENCY" ? "rd-of__banner--red" : ""}`} role="status">
        <Icon name="shield" size={18} />
        <div>
          <strong>Read-only record from {s.facilityName}, shared {how}.</strong>
          <small>Access ends in {untilText(a.expiresAt)}. Every time you open it is logged. {a.includeSensitive ? "It includes her HIV and syphilis results, which she agreed to share." : "HIV and syphilis results are not included."}</small>
        </div>
      </div>

      <section className="rd-card rd-of__card">
        <div className="rd-of__head">
          <span className="rd-avatar rd-avatar--lg">{s.name.split(" ").map((n) => n[0]).join("").slice(0, 2)}</span>
          <div><strong>{s.name}</strong><small>{s.ageYears} years · {s.village} · {s.careId}</small><small>Home facility: {s.facilityName}</small></div>
        </div>
        <dl className="rd-of__facts">
          <div><dt>Pregnancy now</dt><dd>{s.gestationalWeeks != null ? `${Math.round(s.gestationalWeeks)} weeks` : "None active"}{s.edd ? ` · due ${date(s.edd)}` : ""}</dd></div>
          <div><dt>Blood group</dt><dd>{s.bloodGroup ?? "Not recorded"}</dd></div>
          <div><dt>Latest BP</dt><dd>{s.latestBp ? `${s.latestBp.systolic}/${s.latestBp.diastolic}` : "n/a"}</dd></div>
          <div><dt>Latest Hb</dt><dd>{s.latestHb?.value != null ? `${s.latestHb.value} g/dL` : "n/a"}</dd></div>
        </dl>
        {s.flags.length > 0 && <div className="rd-of__flags">{s.flags.map((f) => <span key={f.id} className="rd-chip rd-chip--amber">{f.message}</span>)}</div>}
      </section>

      {episodes.map((e) => (
        <section className="rd-card rd-of__card" key={e.id}>
          <h3>Pregnancy due {date(e.edd)} <span className="rd-faint">· G{e.gravida} P{e.para} · {e.facilityName}</span></h3>
          {e.riskFactors.length > 0 && <p>{e.riskFactors.map((r) => <span key={r} className="rd-chip rd-chip--amber">{r}</span>)}</p>}
          <table className="rd-of__visits">
            <thead><tr><th>Date</th><th>Visit</th><th>Where</th><th>Results</th></tr></thead>
            <tbody>
              {[...e.visits].sort((x, y) => Date.parse(y.at) - Date.parse(x.at)).map((v) => (
                <tr key={v.at}><td>{date(v.at)}</td><td>{v.type}</td><td>{v.facilityName}</td>
                  <td>{formatResults(v.results).map((t) => <span key={t} className="rd-chip rd-chip--grey">{t}</span>)}</td></tr>
              ))}
              {e.visits.length === 0 && <tr><td colSpan={4} className="rd-muted">No visits with results recorded.</td></tr>}
            </tbody>
          </table>
          {e.delivery && <p><strong>Delivery:</strong> {date(e.delivery.at)} · {e.delivery.mode}</p>}
          {e.referrals.length > 0 && <p className="rd-small"><strong>Referrals:</strong> {e.referrals.map((r) => `${date(r.at)} ${r.fromFacilityName} to ${r.toFacilityName} (${r.urgency.toLowerCase()})`).join("; ")}</p>}
        </section>
      ))}
    </div>
  );
}
