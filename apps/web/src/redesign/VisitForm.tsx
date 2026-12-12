import { evaluate, QUALITATIVE_RESULTS, type ObservationCode, type QualitativeResult, type RuleFlag } from "@mama-care/shared";
import { useMemo, useState } from "react";
import type { MotherDto, RecordContactRequest } from "../api";
import { Icon } from "./Icon";

type Observation = RecordContactRequest["observations"][number];
type Status = "RECORDED" | "PENDING" | "NOT_PERFORMED";
interface Entry { status: Status | null; value: string; qualitative: QualitativeResult | null }

const DAY = 864e5;
const blank = (): Entry => ({ status: null, value: "", qualitative: null });

/**
 * Typo guards only (a BP of 1200 is a slip, not a finding). Clinical thresholds live in the shared
 * risk rules and are provisional; this form never decides what is abnormal.
 */
const RANGE: Partial<Record<ObservationCode, [number, number]>> = {
  BP_SYSTOLIC: [60, 260], BP_DIASTOLIC: [30, 160], HB: [2, 22], WEIGHT_KG: [25, 200], BLOOD_GLUCOSE: [1, 35],
  FETAL_HEART_RATE: [50, 230], FUNDAL_HEIGHT_CM: [5, 50], IPTP_DOSE: [1, 5], TETANUS_DOSE: [1, 5],
};
const UNIT: Partial<Record<ObservationCode, string>> = {
  BP_SYSTOLIC: "mmHg", BP_DIASTOLIC: "mmHg", HB: "g/dL", WEIGHT_KG: "kg", BLOOD_GLUCOSE: "mmol/L", FETAL_HEART_RATE: "bpm", FUNDAL_HEIGHT_CM: "cm",
};
const QUAL_LABEL: Record<QualitativeResult, string> = { NEGATIVE: "Negative", POSITIVE: "Positive", TRACE: "Trace", PLUS_1: "+1", PLUS_2: "+2", PLUS_3: "+3" };

interface TestDef { code: ObservationCode; label: string; hint?: string; required?: boolean; dose?: boolean; sensitive?: boolean }
const SECTIONS: { title: string; icon: "heart" | "clipboard" | "shield"; tests: TestDef[] }[] = [
  {
    title: "Vital signs and examination", icon: "heart", tests: [
      { code: "WEIGHT_KG", label: "Weight" },
      { code: "FETAL_HEART_RATE", label: "Baby's heart rate", hint: "From about 20 weeks" },
      { code: "FUNDAL_HEIGHT_CM", label: "Fundal height", hint: "From about 20 weeks" },
    ],
  },
  {
    title: "Lab tests", icon: "clipboard", tests: [
      { code: "HB", label: "Haemoglobin (Hb)", required: true, hint: "Required. If not done today, say so: it stays flagged until recorded." },
      { code: "HIV", label: "HIV test", sensitive: true },
      { code: "SYPHILIS", label: "Syphilis test", sensitive: true },
      { code: "URINE_PROTEIN", label: "Urine protein" },
      { code: "BLOOD_GLUCOSE", label: "Blood sugar" },
    ],
  },
  {
    title: "Vaccines and medicines", icon: "shield", tests: [
      { code: "TETANUS_DOSE", label: "Tetanus vaccine", dose: true },
      { code: "IPTP_DOSE", label: "Malaria prevention (IPTp)", dose: true },
    ],
  },
];

function weeksOf(m: MotherDto, now = Date.now()): number | null {
  if (!m.eddIso) return null;
  const w = Math.floor((now - (Date.parse(`${m.eddIso}T00:00:00Z`) - 280 * DAY)) / (7 * DAY));
  return w >= 1 && w <= 44 ? w : null;
}

function lastText(m: MotherDto, code: ObservationCode): string | null {
  const r = m.latestResults?.find((x) => x.code === code);
  if (!r) return null;
  const when = new Date(r.at).toLocaleDateString("en-GB", { day: "numeric", month: "short" });
  if (r.status === "PENDING") return `Pending · ${when}`;
  if (r.status === "NOT_PERFORMED") return `Not done · ${when}`;
  if (r.qualitative) return `${QUAL_LABEL[r.qualitative]} · ${when}`;
  const v = r.value === null ? "—" : String(Math.round(r.value * 10) / 10);
  return `${r.code.endsWith("_DOSE") ? `Dose ${v}` : `${v}${r.unit ? ` ${r.unit}` : ""}`} · ${when}`;
}

const numberIssue = (code: ObservationCode, raw: string): string | null => {
  const n = Number(raw);
  if (raw.trim() === "" || Number.isNaN(n)) return "Enter a number.";
  const [lo, hi] = RANGE[code] ?? [0, Infinity];
  return n < lo || n > hi ? `Check this value (expected ${lo}–${hi}).` : null;
};

/** The phone's advisory preview. The server re-runs the same rules and is the authority on flags. */
function preview(m: MotherDto, obs: Observation[]): RuleFlag[] {
  const at = new Date().toISOString();
  return evaluate({
    edd: m.eddIso ? `${m.eddIso}T00:00:00.000Z` : new Date(Date.now() + 90 * DAY).toISOString(),
    motherEstimatedAge: m.age,
    para: Math.max(0, m.gravida - 1),
    observations: obs.filter((o) => o.resultStatus !== "RECORDED" || o.value !== undefined)
      .map((o) => ({ code: o.code, value: o.value ?? null, unit: o.unit, resultStatus: o.resultStatus, recordedAt: at })),
  }).flags;
}

export function VisitForm({ mother: m, offline, onBack, onRefer, onSave }: {
  mother: MotherDto; offline: boolean; onBack: () => void; onRefer: () => void;
  onSave: (observations: Observation[]) => Promise<void>;
}) {
  const [sys, setSys] = useState("");
  const [dia, setDia] = useState("");
  const [entries, setEntries] = useState<Partial<Record<ObservationCode, Entry>>>({ HB: blank() });
  const [tried, setTried] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState<{ flags: RuleFlag[]; visitNo: number } | null>(null);

  const weeks = weeksOf(m);
  const visitNo = m.anc + 1;
  const lastVisit = m.lastContactAt ? new Date(m.lastContactAt).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }) : null;
  const entry = (c: ObservationCode) => entries[c] ?? blank();
  const set = (c: ObservationCode, patch: Partial<Entry>) => setEntries((e) => ({ ...e, [c]: { ...(e[c] ?? blank()), ...patch } }));

  // Errors, keyed by field. Untouched optional tests are simply left out of the visit.
  const issues = useMemo(() => {
    const out: Record<string, string> = {};
    if (!sys || !dia) out.BP = "Blood pressure is required at every visit.";
    else out.BP = numberIssue("BP_SYSTOLIC", sys) ?? numberIssue("BP_DIASTOLIC", dia) ?? "";
    if (!out.BP) delete out.BP;
    for (const s of SECTIONS) for (const t of s.tests) {
      const e = entry(t.code);
      if (t.required && !e.status) { out[t.code] = "Enter the result, or mark it Pending or Not done."; continue; }
      if (e.status !== "RECORDED") continue;
      if (QUALITATIVE_RESULTS[t.code]) { if (!e.qualitative) out[t.code] = "Choose a result."; }
      else { const i = numberIssue(t.code, e.value); if (i) out[t.code] = i; }
    }
    return out;
  }, [sys, dia, entries]); // eslint-disable-line react-hooks/exhaustive-deps

  const observations = useMemo((): Observation[] => {
    const out: Observation[] = [];
    if (sys && !numberIssue("BP_SYSTOLIC", sys)) out.push({ code: "BP_SYSTOLIC", value: Number(sys), unit: "mmHg", resultStatus: "RECORDED" });
    if (dia && !numberIssue("BP_DIASTOLIC", dia)) out.push({ code: "BP_DIASTOLIC", value: Number(dia), unit: "mmHg", resultStatus: "RECORDED" });
    for (const s of SECTIONS) for (const t of s.tests) {
      const e = entry(t.code);
      if (!e.status || issues[t.code]) continue;
      if (e.status !== "RECORDED") out.push({ code: t.code, resultStatus: e.status });
      else if (QUALITATIVE_RESULTS[t.code]) out.push({ code: t.code, qualitative: e.qualitative!, resultStatus: "RECORDED" });
      else out.push({ code: t.code, value: Number(e.value), ...(UNIT[t.code] ? { unit: UNIT[t.code] } : {}), resultStatus: "RECORDED" });
    }
    return out;
  }, [sys, dia, entries, issues]); // eslint-disable-line react-hooks/exhaustive-deps

  const flags = useMemo(() => preview(m, observations), [m, observations]);
  const filled = observations.length;
  const highBp = Number(sys) >= 160 || Number(dia) >= 110;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setTried(true);
    if (Object.keys(issues).length) {
      document.querySelector(".rd-visit .is-error")?.scrollIntoView({ behavior: "smooth", block: "center" });
      return;
    }
    setSaving(true); setError("");
    try { await onSave(observations); setSaved({ flags, visitNo }); }
    catch (err) { setError((err as Error).message); }
    finally { setSaving(false); }
  }

  if (saved) return <VisitSaved mother={m} visitNo={saved.visitNo} advisory={saved.flags} offline={offline} onBack={onBack} onRefer={onRefer} />;

  const show = (k: string) => (tried ? issues[k] : undefined);
  return (
    <form className="rd-visit" onSubmit={submit} noValidate>
      <div className="rd-visit__main">
        <button type="button" className="rd-back" onClick={onBack}><Icon name="back" size={15} />{m.name}</button>

        <header className="rd-card rd-visit__head">
          <span className="rd-avatar rd-avatar--lg">{m.name.split(" ").map((n) => n[0]).join("").slice(0, 2)}</span>
          <div>
            <p className="rd-visit__eyebrow">Antenatal visit {visitNo} of 8{weeks ? ` · ${weeks} weeks` : ""}</p>
            <h2>{m.name}</h2>
            <p className="rd-muted">{m.careId ?? m.code} · {m.age} years · {m.village}{lastVisit ? ` · Last visit ${lastVisit}` : " · First visit"}</p>
          </div>
        </header>

        {highBp && (
          <div className="rd-alert rd-alert--red">
            <Icon name="alert" />
            <div><strong>Very high blood pressure</strong><p>Consider an urgent referral. You decide.</p></div>
            <button type="button" className="rd-btn rd-btn--outline rd-btn--sm" onClick={onRefer}>Refer now</button>
          </div>
        )}

        <section className="rd-card">
          <div className="rd-card__head"><h3><Icon name="heart" />Blood pressure</h3><span className="rd-chip rd-chip--grey">Required</span></div>
          <div className="rd-card__body">
            <div className={`rd-bp ${show("BP") ? "is-error" : ""}`}>
              <label>Systolic (top)<span className="rd-unit"><input inputMode="numeric" value={sys} onChange={(e) => setSys(e.target.value.replace(/[^\d]/g, ""))} placeholder="120" aria-label="Systolic blood pressure" autoFocus /><i>mmHg</i></span></label>
              <span className="rd-bp__slash">/</span>
              <label>Diastolic (bottom)<span className="rd-unit"><input inputMode="numeric" value={dia} onChange={(e) => setDia(e.target.value.replace(/[^\d]/g, ""))} placeholder="80" aria-label="Diastolic blood pressure" /><i>mmHg</i></span></label>
              <p className="rd-last">{m.latestBp && !["—", "n/a", "-"].includes(m.latestBp) ? <>Last: <b>{m.latestBp}</b></> : "No earlier reading"}</p>
            </div>
            {show("BP") && <p className="rd-field-error">{show("BP")}</p>}
          </div>
        </section>

        {SECTIONS.map((s) => (
          <section className="rd-card" key={s.title}>
            <div className="rd-card__head"><h3><Icon name={s.icon} />{s.title}</h3><span className="rd-faint rd-small">Leave blank if not done today</span></div>
            <div className="rd-tests">
              {s.tests.map((t) => (
                <TestRow key={t.code} def={t} entry={entry(t.code)} last={lastText(m, t.code)} error={show(t.code)} onChange={(p) => set(t.code, p)} />
              ))}
            </div>
          </section>
        ))}
      </div>

      <aside className="rd-visit__side">
        <div className="rd-card rd-visit__summary">
          <div className="rd-card__head"><h3>This visit</h3></div>
          <div className="rd-card__body">
            <dl className="rd-visit__facts">
              <div><dt>Visit</dt><dd>{visitNo} of 8</dd></div>
              <div><dt>Pregnancy</dt><dd>{weeks ? `${weeks} weeks` : "—"}</dd></div>
              <div><dt>Entered</dt><dd>{filled}</dd></div>
            </dl>
            <h4>Flags preview</h4>
            {flags.length === 0 ? (
              <p className="rd-muted rd-small">{filled ? "No flags from what you've entered." : "Flags appear here as you enter results."}</p>
            ) : (
              <ul className="rd-visit__flags">
                {flags.map((f) => (
                  <li key={f.ruleCode} className={f.severity === "HIGH" ? "high" : ""}>
                    <Icon name="alert" size={15} />
                    <span><strong>{f.kind === "UNRESOLVED" ? `${f.message} (not resolved)` : f.message}</strong><small>{f.severity === "HIGH" ? "High" : "Watch"} · flags inform, you decide</small></span>
                  </li>
                ))}
              </ul>
            )}
            {tried && Object.keys(issues).length > 0 && <p className="rd-field-error">{Object.keys(issues).length} field{Object.keys(issues).length > 1 ? "s" : ""} need attention.</p>}
            {error && <p className="rd-field-error">{error}</p>}
            <button type="submit" className="rd-btn rd-btn--primary rd-btn--lg rd-block" disabled={saving}>{saving ? "Saving…" : "Save visit"}</button>
            <button type="button" className="rd-btn rd-btn--ghost rd-block" onClick={onBack}>Cancel</button>
            <p className="rd-faint rd-small rd-center">{offline ? "Offline: saved on this phone and sent when back online." : "Thresholds are provisional, not yet clinically validated."}</p>
          </div>
        </div>
      </aside>

      <div className="rd-visit__bar">
        <span>{flags.length ? <><Icon name="alert" size={15} />{flags.length} flag{flags.length > 1 ? "s" : ""}</> : `${filled} entered`}</span>
        <button type="submit" className="rd-btn rd-btn--primary" disabled={saving}>{saving ? "Saving…" : "Save visit"}</button>
      </div>
    </form>
  );
}

function TestRow({ def, entry: e, last, error, onChange }: {
  def: TestDef; entry: Entry; last: string | null; error?: string; onChange: (p: Partial<Entry>) => void;
}) {
  const options = QUALITATIVE_RESULTS[def.code];
  const toggle = (s: Status) => onChange(e.status === s ? { status: null } : { status: s });
  return (
    <div className={`rd-test ${error ? "is-error" : ""} ${e.status ? "is-set" : ""}`}>
      <div className="rd-test__label">
        <strong>{def.label}{def.required && <em> *</em>}{def.sensitive && <span className="rd-private"><Icon name="shield" size={12} />Private</span>}</strong>
        <small>{last ? <>Last: {last}</> : def.hint ?? "No earlier result"}</small>
        {def.required && last && <small>{def.hint}</small>}
      </div>

      <div className="rd-test__input">
        {options ? (
          <div className={`rd-seg ${options.length > 2 ? "rd-seg--many" : ""}`} role="group" aria-label={def.label}>
            {options.map((q) => (
              <button key={q} type="button" aria-pressed={e.status === "RECORDED" && e.qualitative === q}
                className={q === "POSITIVE" || q.startsWith("PLUS") ? "warn" : ""}
                onClick={() => onChange(e.status === "RECORDED" && e.qualitative === q ? { status: null, qualitative: null } : { status: "RECORDED", qualitative: q })}>
                {QUAL_LABEL[q]}
              </button>
            ))}
          </div>
        ) : (
          <span className="rd-unit">
            <input inputMode="decimal" value={e.status === "RECORDED" ? e.value : ""} placeholder={def.dose ? "Dose no." : "—"} aria-label={def.label}
              disabled={e.status === "PENDING" || e.status === "NOT_PERFORMED"}
              onChange={(ev) => { const v = ev.target.value.replace(/[^\d.]/g, ""); onChange({ value: v, status: v ? "RECORDED" : null }); }} />
            {UNIT[def.code] && <i>{UNIT[def.code]}</i>}
          </span>
        )}
        <div className="rd-test__status">
          {!def.dose && <button type="button" aria-pressed={e.status === "PENDING"} onClick={() => toggle("PENDING")}>Pending</button>}
          <button type="button" aria-pressed={e.status === "NOT_PERFORMED"} onClick={() => toggle("NOT_PERFORMED")}>{def.dose ? "Not given" : "Not done"}</button>
        </div>
      </div>
      {error && <p className="rd-field-error">{error}</p>}
    </div>
  );
}

function VisitSaved({ mother: m, visitNo, advisory, offline, onBack, onRefer }: {
  mother: MotherDto; visitNo: number; advisory: RuleFlag[]; offline: boolean; onBack: () => void; onRefer: () => void;
}) {
  // Online, the record refreshes with the server's flags; offline, show the phone's preview.
  const open = offline ? advisory : m.flags.filter((f) => f.status !== "RESOLVED");
  return (
    <div className="rd-card rd-visit-done">
      <span className="rd-visit-done__icon"><Icon name="check" size={28} /></span>
      <h2>Visit {visitNo} saved</h2>
      <p className="rd-muted">{offline ? "Saved on this phone. It will be sent as soon as you are back online." : `Added to ${m.name}'s pregnancy record.`}</p>
      {open.length > 0 && (
        <div className="rd-visit-done__flags">
          <h4>{offline ? "Flags preview" : "Open flags on her record"}</h4>
          <ul className="rd-visit__flags">
            {open.map((f, i) => (
              <li key={`${f.ruleCode}-${i}`} className={f.severity === "HIGH" ? "high" : ""}>
                <Icon name="alert" size={15} /><span><strong>{f.message}</strong><small>{f.severity === "HIGH" ? "High" : "Watch"} · flags inform, you decide</small></span>
              </li>
            ))}
          </ul>
        </div>
      )}
      <div className="rd-visit-done__actions">
        <button type="button" className="rd-btn rd-btn--outline" onClick={onRefer}><Icon name="arrows" />Refer to hospital</button>
        <button type="button" className="rd-btn rd-btn--primary" onClick={onBack}>Back to {m.name.split(" ")[0]}'s profile</button>
      </div>
    </div>
  );
}
