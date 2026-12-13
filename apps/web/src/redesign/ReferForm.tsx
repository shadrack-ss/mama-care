import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { api, facilities, type MotherDto } from "../api";
import { Icon } from "./Icon";

type Urgency = "URGENT" | "ROUTINE";
const DAY = 864e5;
const LABEL: Record<string, string> = {
  HB: "Haemoglobin", WEIGHT_KG: "Weight", HIV: "HIV", SYPHILIS: "Syphilis", URINE_PROTEIN: "Urine protein", BLOOD_GLUCOSE: "Blood sugar",
  IPTP_DOSE: "IPTp", TETANUS_DOSE: "Tetanus", FETAL_HEART_RATE: "Baby's heart rate", FUNDAL_HEIGHT_CM: "Fundal height",
};
const QUAL: Record<string, string> = { NEGATIVE: "Negative", POSITIVE: "Positive", TRACE: "Trace", PLUS_1: "+1", PLUS_2: "+2", PLUS_3: "+3" };
const COMMON = ["Bleeding", "Labour", "Pre-eclampsia suspected", "Severe anaemia suspected", "Reduced baby movements", "Fever"];

function weeksOf(m: MotherDto): number | null {
  if (!m.eddIso) return null;
  const w = Math.floor((Date.now() - (Date.parse(`${m.eddIso}T00:00:00Z`) - 280 * DAY)) / (7 * DAY));
  return w >= 1 && w <= 44 ? w : null;
}

/**
 * Refer to hospital (sending nurse). Picks urgency, receiving facility and reason, and shows exactly
 * what the receiving clinician will get. Sending goes through the outbox, so it works offline too.
 */
export function ReferForm({ mother: m, fromFacilityId, offline, onCancel, onSend }: {
  mother: MotherDto; fromFacilityId: string; offline: boolean; onCancel: () => void;
  onSend: (f: { urgency: Urgency; toFacilityId: string; reason: string; reportBy?: string }) => Promise<void>;
}) {
  const receiving = facilities.filter((f) => ["HC IV", "RRH"].includes(f.level) && f.id !== fromFacilityId);
  const hbOpen = m.flags.some((f) => f.ruleCode === "MISSING_HB" || f.ruleCode.startsWith("HB") || f.ruleCode.includes("ANAEMIA"));
  const bpOpen = m.flags.some((f) => f.ruleCode.startsWith("BP"));
  const fromFlags = [...(hbOpen ? ["Severe anaemia suspected", "Hb not done"] : []), ...(bpOpen ? ["Pre-eclampsia suspected"] : [])];
  const options = [...new Set([...fromFlags, ...COMMON])];

  const [urgency, setUrgency] = useState<Urgency>("URGENT");
  const [toFacilityId, setTo] = useState(receiving[0]?.id ?? "");
  const [picked, setPicked] = useState<string[]>(fromFlags);
  const [detail, setDetail] = useState("");
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Kampala" });
  const [reportBy, setReportBy] = useState(() => new Date(Date.now() + 7 * 86400_000).toLocaleDateString("en-CA", { timeZone: "Africa/Kampala" }));
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const reason = [...picked, detail.trim()].filter(Boolean).join(" · ");
  const to = receiving.find((f) => f.id === toFacilityId);
  const weeks = weeksOf(m);
  const hbBad = !m.latestHb.endsWith("g/dL");
  const results = (m.latestResults ?? []).filter((r) => !r.code.startsWith("BP_"));

  // Who gets alerted, when the chain can be read; otherwise a plain description.
  const chain = useQuery({
    queryKey: ["chain", toFacilityId, urgency], enabled: !offline && !!toFacilityId, retry: false, staleTime: 60_000,
    queryFn: () => api.getChain(toFacilityId, urgency),
  });
  const levels = chain.data?.levels ?? [];

  async function submit() {
    if (!to) return setError("Choose the receiving facility.");
    if (!reason) return setError("Choose or write the reason for referral.");
    if (urgency === "ROUTINE" && (!reportBy || reportBy < today)) return setError("Choose the date she should report by (today or later).");
    setError(""); setBusy(true);
    try { await onSend({ urgency, toFacilityId, reason, reportBy: urgency === "ROUTINE" ? reportBy : undefined }); }
    catch (e) { setError((e as Error).message); setBusy(false); }
  }

  const resultText = (r: NonNullable<MotherDto["latestResults"]>[number]) =>
    r.status === "PENDING" ? "Pending" : r.status === "NOT_PERFORMED" ? "Not done" : r.qualitative ? QUAL[r.qualitative] ?? r.qualitative
      : r.code.endsWith("_DOSE") ? `Dose ${r.value}` : `${r.value === null ? "—" : Math.round(r.value * 10) / 10}${r.unit ? ` ${r.unit}` : ""}`;

  return (
    <div className="rd-refer">
      <div className="rd-refer__main">
        <button type="button" className="rd-back" onClick={onCancel}><Icon name="back" size={15} />{m.name}</button>

        <header className="rd-card rd-visit__head">
          <span className="rd-avatar rd-avatar--lg">{m.name.split(" ").map((n) => n[0]).join("").slice(0, 2)}</span>
          <div>
            <p className="rd-visit__eyebrow">Refer to hospital</p>
            <h2>{m.name}</h2>
            <p className="rd-muted">{m.careId ?? m.code} · {m.age} years{weeks ? ` · ${weeks} weeks` : ""} · {m.village}</p>
          </div>
        </header>

        <section className="rd-card">
          <div className="rd-card__head"><h3><span className="rd-num">1</span>How urgent is it?</h3></div>
          <div className="rd-card__body rd-urgency">
            <button type="button" aria-pressed={urgency === "URGENT"} className="urgent" onClick={() => setUrgency("URGENT")}>
              <span className="rd-urgency__icon"><Icon name="alert" /></span>
              <span><strong>Urgent</strong><small>The hospital is alerted now, and the alert climbs every 15 seconds until someone answers.</small></span>
            </button>
            <button type="button" aria-pressed={urgency === "ROUTINE"} onClick={() => setUrgency("ROUTINE")}>
              <span className="rd-urgency__icon"><Icon name="calendar" /></span>
              <span><strong>Routine</strong><small>A planned transfer that is not an emergency.</small></span>
            </button>
          </div>
          {urgency === "ROUTINE" && (
            <div className="rd-card__body rd-reportby">
              <label className="rd-field"><span className="rd-label">She should report by</span>
                <input type="date" value={reportBy} min={today} onChange={(e) => setReportBy(e.target.value)} />
              </label>
              <p className="rd-hint">If {to?.name ?? "the hospital"} has not recorded her arrival by this date, the referral turns red as <b>Did not arrive</b> on your referrals list so you can follow her up.</p>
            </div>
          )}
        </section>

        <section className="rd-card">
          <div className="rd-card__head"><h3><span className="rd-num">2</span>Where to?</h3></div>
          <div className="rd-card__body rd-facs" role="radiogroup" aria-label="Receiving facility">
            {receiving.map((f, i) => (
              <button key={f.id} type="button" role="radio" aria-checked={toFacilityId === f.id} className="rd-fac" onClick={() => setTo(f.id)}>
                <span className="rd-fac__radio" />
                <span className="rd-fac__icon"><Icon name="hospital" size={18} /></span>
                <span className="rd-fac__text"><strong>{f.name}</strong><small>{f.level} · {f.location}</small></span>
                {i === 0 && <span className="rd-chip">Suggested</span>}
              </button>
            ))}
          </div>
        </section>

        <section className="rd-card">
          <div className="rd-card__head"><h3><span className="rd-num">3</span>Why?</h3>{fromFlags.length > 0 && <span className="rd-faint rd-small">Picked from her open flags</span>}</div>
          <div className="rd-card__body rd-form">
            <div className="rd-chips-pick rd-reasons" role="group" aria-label="Reason">
              {options.map((r) => {
                const on = picked.includes(r);
                return (
                  <button key={r} type="button" aria-pressed={on} onClick={() => setPicked(on ? picked.filter((x) => x !== r) : [...picked, r])}>
                    {on && <Icon name="check" size={13} />}{r}
                  </button>
                );
              })}
            </div>
            <label className="rd-field"><span className="rd-label">Notes for the receiving team <em>optional</em></span>
              <textarea rows={3} value={detail} onChange={(e) => setDetail(e.target.value)} placeholder="What you saw, what you have given, how she is travelling…" />
            </label>
          </div>
        </section>
      </div>

      <aside className="rd-refer__side">
        <div className="rd-card rd-handover">
          <div className="rd-handover__head">
            <Icon name="shield" size={16} />
            <div><strong>What {to?.name ?? "the hospital"} will see</strong><small>Sent encrypted to the receiving clinician</small></div>
          </div>
          <dl className="rd-handover__list">
            <div><dt>Mother</dt><dd>{m.name}, {m.age} y · {m.careId ?? m.code}</dd></div>
            <div><dt>Pregnancy</dt><dd>{weeks ? `${weeks} weeks` : "—"} · G{m.gravida}</dd></div>
            <div><dt>Blood group</dt><dd>{m.bloodGroup || "Not known"}</dd></div>
            <div><dt>Latest BP</dt><dd>{["n/a", "—", ""].includes(m.latestBp) ? "Not recorded" : `${m.latestBp} mmHg`}</dd></div>
            <div><dt>Haemoglobin</dt><dd className={hbBad ? "bad" : ""}>{hbBad ? m.latestHb || "Not recorded" : m.latestHb.replace(/(\d+\.\d)\d+/, "$1")}</dd></div>
            <div><dt>Flags</dt><dd>{m.flags.length ? m.flags.map((f) => (f.ruleCode === "MISSING_HB" ? "Hb not done" : f.message)).join(", ") : "None"}</dd></div>
            {results.length > 0 && (
              <div><dt>Results</dt><dd className="rd-handover__results">
                {results.map((r) => (
                  <span key={r.code}>{LABEL[r.code] ?? r.code}: {resultText(r)}{(r.code === "HIV" || r.code === "SYPHILIS") && <em> · private</em>}</span>
                ))}
              </dd></div>
            )}
            <div><dt>Reason</dt><dd className={reason ? "" : "rd-faint"}>{reason || "Choose a reason"}</dd></div>
          </dl>

          <div className="rd-handover__alerts">
            <strong>{urgency === "URGENT" ? "Who is alerted" : "Who is notified"}</strong>
            {levels.length > 0 ? (
              <ol>{levels.map((l) => <li key={l.level}><time>{l.offsetSeconds === 0 ? "now" : `+${l.offsetSeconds}s`}</time>{l.label}</li>)}</ol>
            ) : (
              <p>{urgency === "URGENT" ? "The receiving desk first, then the next person in their chain every 15 seconds until someone acknowledges." : "The receiving desk."}</p>
            )}
            <p className="rd-handover__kin">Her next of kin get an SMS with the facility name and a reference code only, if she agreed.</p>
          </div>

          {offline && (
            <div className="rd-alert rd-alert--amber">
              <Icon name="alert" />
              <div><strong>You are offline</strong><p>It is saved on this phone and sent when you reconnect. Nobody is alerted until then: phone the facility.</p></div>
            </div>
          )}
          {error && <p className="rd-field-error">{error}</p>}
          <button type="button" className={`rd-btn rd-btn--lg rd-block ${urgency === "URGENT" ? "rd-btn--danger" : "rd-btn--primary"}`} disabled={busy} onClick={() => void submit()}>
            <Icon name="arrows" />{busy ? "Sending…" : offline ? "Save referral (sends on reconnect)" : urgency === "URGENT" ? "Send urgent referral" : "Send referral"}
          </button>
          <button type="button" className="rd-btn rd-btn--ghost rd-block" onClick={onCancel}>Cancel</button>
        </div>
      </aside>
    </div>
  );
}
