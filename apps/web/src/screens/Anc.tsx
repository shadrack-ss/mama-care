import { evaluate, type RuleFlag } from "@mama-care/shared";
import { useState } from "react";
import type { MotherDto, RecordContactRequest } from "../api";
import { Back, Button, Field } from "../components/ui";

/** Turn the form into risk-engine input. A missing Hb becomes NOT_PERFORMED, never a blank (RISK-4). */
export function evaluateVisit(mother: MotherDto, f: { sys: string; dia: string; hb: string; notPerformed: boolean }): RuleFlag[] {
  const at = new Date().toISOString();
  const edd = new Date(mother.edd);
  return evaluate({
    edd: Number.isNaN(edd.getTime()) ? new Date(Date.now() + 90 * 864e5).toISOString() : edd.toISOString(),
    motherEstimatedAge: mother.age,
    para: Math.max(0, mother.gravida - 1),
    observations: [
      { code: "BP_SYSTOLIC", value: Number(f.sys), resultStatus: "RECORDED", recordedAt: at },
      { code: "BP_DIASTOLIC", value: Number(f.dia), resultStatus: "RECORDED", recordedAt: at },
      f.notPerformed || !f.hb
        ? { code: "HB", resultStatus: "NOT_PERFORMED", recordedAt: at }
        : { code: "HB", value: Number(f.hb), unit: "g/dL", resultStatus: "RECORDED", recordedAt: at },
    ],
  }).flags;
}

export function FlagList({ flags }: { flags: RuleFlag[] }) {
  if (!flags.length) return null;
  return (
    <div className="flag-list" aria-label="Risk flags">
      {flags.map((f) => (
        <div key={f.ruleCode} className={`flag-callout ${f.severity === "HIGH" ? "high" : ""}`}>
          <div><span className="flag-pill">Flag</span><strong>{f.kind === "UNRESOLVED" ? (f.ruleCode === "MISSING_HB" ? "Haemoglobin unresolved" : `${f.message} (unresolved)`) : f.message}</strong></div>
          <p>{f.kind === "UNRESOLVED" ? "Hb was not done. This stays flagged until a result is recorded." : "This informs you; the decision is yours."}</p>
          <span className="flag-rule">Rule {f.ruleCode} · see why</span>
        </div>
      ))}
    </div>
  );
}

export function AncForm({ mother, onBack, onReferral, onSave }: {
  mother: MotherDto; onBack: () => void; onReferral: () => void;
  /** Observations only: the server computes the flags. The flags shown after saving are the phone's advisory evaluation. */
  onSave: (observations: RecordContactRequest["observations"]) => Promise<void>;
}) {
  const [sys, setSys] = useState(""); const [dia, setDia] = useState(""); const [weight, setWeight] = useState("");
  const [hb, setHb] = useState(""); const [notPerformed, setNotPerformed] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saved, setSaved] = useState<RuleFlag[] | null>(null);
  const live = sys && dia ? evaluateVisit(mother, { sys, dia, hb, notPerformed }) : [];
  const high = live.some((f) => f.severity === "HIGH") || Number(sys) >= 140 || Number(dia) >= 90;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const next: Record<string, string> = {};
    if (!sys) next.sys = "Systolic BP is required.";
    if (!dia) next.dia = "Diastolic BP is required.";
    if (!hb && !notPerformed) next.hb = "Enter haemoglobin or mark Not performed.";
    setErrors(next);
    if (Object.keys(next).length) return;
    const flags = evaluateVisit(mother, { sys, dia, hb, notPerformed });
    await onSave([
      { code: "BP_SYSTOLIC", value: Number(sys), unit: "mmHg", resultStatus: "RECORDED" },
      { code: "BP_DIASTOLIC", value: Number(dia), unit: "mmHg", resultStatus: "RECORDED" },
      ...(weight ? [{ code: "WEIGHT_KG" as const, value: Number(weight), unit: "kg", resultStatus: "RECORDED" as const }] : []),
      notPerformed || !hb ? { code: "HB" as const, resultStatus: "NOT_PERFORMED" as const } : { code: "HB" as const, value: Number(hb), unit: "g/dL", resultStatus: "RECORDED" as const },
    ]);
    setSaved(flags);
  }

  if (saved) {
    return (
      <section>
        <div className="page-heading"><p className="eyebrow">{mother.name} · ANC contact {mother.anc}</p><h1>Visit saved</h1>
          <p className="muted">Saved on this phone{saved.length ? ". These flags stay open on her record until resolved." : "."}</p></div>
        <FlagList flags={saved} />
        <div className="action-grid">
          <Button variant="outline" onClick={onReferral}>Create referral</Button>
          <Button onClick={onBack}>Back to profile</Button>
        </div>
      </section>
    );
  }

  return (
    <section>
      <Back onClick={onBack} />
      <div className="page-heading"><p className="eyebrow">{mother.name} · ANC contact {mother.anc + 1}</p></div>
      {high && <div className="alert"><strong>High blood pressure.</strong><span>Consider an emergency referral.</span><Button variant="light" onClick={onReferral}>Create referral</Button></div>}
      <FlagList flags={live} />
      <form className="card form-card" onSubmit={submit}>
        <div className="field-row"><Field label="Systolic BP" value={sys} setValue={setSys} type="number" suffix="mmHg" error={errors.sys} /><Field label="Diastolic BP" value={dia} setValue={setDia} type="number" suffix="mmHg" error={errors.dia} /></div>
        <Field label="Weight" value={weight} setValue={setWeight} type="number" suffix="kg" />
        <Field label="Haemoglobin" value={hb} setValue={setHb} type="number" suffix="g/dL" disabled={notPerformed} error={errors.hb} />
        <label className="check"><input type="checkbox" checked={notPerformed} onChange={(e) => { setNotPerformed(e.target.checked); if (e.target.checked) setHb(""); }} /> Not performed</label>
        <Button type="submit">Save visit</Button>
      </form>
    </section>
  );
}
