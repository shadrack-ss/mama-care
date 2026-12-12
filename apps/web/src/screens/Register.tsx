import type { DuplicateCandidateWire, RegisterMotherRequest } from "@mama-care/shared";
import { useEffect, useMemo, useState } from "react";
import { uuidv7 } from "uuidv7";
import { api } from "../api";
import { Back, Button, Field } from "../components/ui";
import { loadCache, saveCache } from "../lib/storage/cache";
import { db } from "../lib/storage/db";
import { useApp } from "../state/app";

type Kin = { name: string; phone: string; relationship: string };
interface Draft {
  step: 1 | 2 | 3;
  name: string; dob: string; age: string; village: string; phone: string; language: "en" | "lg" | "nyn";
  lmp: string; edd: string; gravida: string; parity: string; bloodGroup: string; riskFactors: string[];
  smsMother: boolean; shareWithKin: boolean; postnatalFollowUp: boolean; readAloud: boolean;
  kin: [Kin, Kin]; guardian: Kin;
}

const EMPTY: Draft = {
  step: 1, name: "", dob: "", age: "", village: "", phone: "", language: "en",
  lmp: "", edd: "", gravida: "1", parity: "0", bloodGroup: "", riskFactors: [],
  smsMother: true, shareWithKin: true, postnatalFollowUp: false, readAloud: false,
  kin: [{ name: "", phone: "", relationship: "Spouse" }, { name: "", phone: "", relationship: "Sister" }],
  guardian: { name: "", phone: "", relationship: "Parent" },
};

const RISK = [
  ["PREVIOUS_CAESAREAN", "Previous caesarean"],
  ["MULTIPLES", "Twins or more"],
  ["CHRONIC_HYPERTENSION", "High blood pressure before pregnancy"],
  ["SICKLE_CELL", "Sickle cell disease"],
] as const;

const addDays = (iso: string, d: number) => new Date(Date.parse(iso) + d * 86_400_000).toISOString().slice(0, 10);
const ageFrom = (d: Draft): number | null => {
  if (d.dob) return Math.floor((Date.now() - Date.parse(d.dob)) / (365.25 * 86_400_000));
  return d.age ? Number(d.age) : null;
};

/** Register mother, 3 steps (Figma B1 to B4). Drafts live on the phone only, encrypted. */
export function RegisterMother({ onBack, onSubmit, onOpenExisting, offline }: {
  onBack: () => void; offline: boolean;
  onSubmit: (req: RegisterMotherRequest) => Promise<void>;
  onOpenExisting: (motherId: string) => void;
}) {
  const { key, membership, session } = useApp();
  const [d, setD] = useState<Draft>(EMPTY);
  const [loaded, setLoaded] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [dups, setDups] = useState<DuplicateCandidateWire[] | null>(null);
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!key) return;
    void loadCache<Draft>(key, "draft-register").then((x) => { if (x) setD(x); setLoaded(true); });
  }, [key]);
  useEffect(() => { if (key && loaded) void saveCache(key, "draft-register", d); }, [key, loaded, d]);

  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => setD((c) => ({ ...c, [k]: v }));
  const age = ageFrom(d);
  const minor = age !== null && age < 18;
  const eddGuess = useMemo(() => (d.lmp ? addDays(d.lmp, 280) : ""), [d.lmp]);

  async function next1() {
    const e: Record<string, string> = {};
    if (!d.name.trim()) e.name = "Full name is required.";
    if (age === null || age < 10 || age > 60) e.age = "Enter a date of birth or an estimated age.";
    if (!d.village.trim()) e.village = "Village or parish is required.";
    if (minor && (!d.guardian.name.trim() || d.guardian.phone.length < 7)) e.guardian = "A guardian contact is required for a mother under 18.";
    setErrors(e);
    if (Object.keys(e).length) return;
    // Duplicate check needs the server; offline it is skipped and repeated on sync (SDD section 4).
    if (!offline) {
      try {
        const found = await api.duplicateCheck({
          name: d.name, village: d.village, dateOfBirth: d.dob || undefined,
          estimatedAge: d.dob ? undefined : age ?? undefined, phone: d.phone || undefined,
        });
        if (found.length) { setDups(found); return; }
      } catch { /* network dropped: carry on, the server re-checks on sync */ }
    }
    set("step", 2);
  }

  function next2() {
    const e: Record<string, string> = {};
    const edd = d.edd || eddGuess;
    if (!edd) e.edd = "Enter the last menstrual period or the due date.";
    if (!(Number(d.gravida) >= 1)) e.gravida = "Gravida must be 1 or more.";
    if (Number(d.parity) < 0 || d.parity === "") e.parity = "Parity is required.";
    setErrors(e);
    if (!Object.keys(e).length) set("step", 3);
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const er: Record<string, string> = {};
    d.kin.forEach((k, i) => {
      if (!k.name.trim()) er[`kin${i}name`] = "Name is required.";
      if (k.phone.replace(/\D/g, "").length < 7) er[`kin${i}phone`] = "Phone is required.";
    });
    if (!d.readAloud) er.readAloud = "Read the consent aloud and tick to confirm.";
    setErrors(er);
    if (Object.keys(er).length || !membership || !session) return;
    const req: RegisterMotherRequest = {
      id: uuidv7(), idemKey: uuidv7(), facilityId: membership.facilityId, name: d.name.trim(),
      dateOfBirth: d.dob || undefined, estimatedAge: d.dob ? undefined : age ?? undefined,
      village: d.village.trim(), phone: d.phone || undefined, languageCode: d.language,
      lmp: d.lmp || undefined, edd: d.edd || eddGuess, gravida: Number(d.gravida), parity: Number(d.parity),
      bloodGroup: d.bloodGroup || undefined, riskFactors: d.riskFactors as RegisterMotherRequest["riskFactors"],
      consent: { smsMother: d.smsMother, shareWithKin: d.shareWithKin, postnatalFollowUp: d.postnatalFollowUp, readAloud: d.readAloud, recordedBy: session.user.name },
      nextOfKin: d.kin.map((k) => ({ name: k.name.trim(), phone: k.phone, relationship: k.relationship })),
      guardian: minor ? d.guardian : undefined,
      clientTime: new Date().toISOString(),
    };
    setBusy(true);
    try {
      await onSubmit(req);
      await db.meta.delete("cache:draft-register");
      setDone(true);
    } finally { setBusy(false); }
  }

  const header = (title: string) => (
    <div className="page-heading reg-heading">
      <p className="eyebrow">{session?.user.name} · {membership?.facilityName}</p>
      <h1>{title}</h1>
      <span className="draft-badge">Draft saved on phone</span>
    </div>
  );
  const stepper = (
    <div aria-label={`Step ${d.step} of 3`}>
      <div className="stepper">{[1, 2, 3].map((n) => <span key={n} className={n <= d.step ? "on" : ""} />)}</div>
      <p className="muted step-label">Step {d.step} of 3 · {["Identity", "Pregnancy", "Consent and next of kin"][d.step - 1]}</p>
    </div>
  );

  if (done) {
    return (
      <section>
        <div className="page-heading"><p className="eyebrow">Registration</p><h1>Mother registered</h1>
          <p className="muted">{offline ? "Saved on this phone. It will be sent, and checked for duplicates, when you are back online." : "Saved and sent. Her pregnancy episode and ANC schedule were created."}</p></div>
        <Button onClick={onBack}>Back to mothers</Button>
      </section>
    );
  }

  if (dups) {
    const c = dups[0]!;
    return (
      <section>
        <Back onClick={() => setDups(null)} />
        {header("Possible existing record")}
        <p className="muted">A mother with a similar name and village is already registered. Check before creating a new record.</p>
        {dups.map((x) => (
          <article className="card dup-card" key={x.motherId}>
            <div className="card-heading"><div><h2>{x.name}</h2><p className="muted">{x.motherCode}</p></div>
              <span className={`tag ${x.band === "STRONG" ? "tag--high" : "tag--medium"}`}>{x.band === "STRONG" ? "Strong match" : "Possible match"} · {x.score}%</span></div>
            <div className="payload"><dl>
              <div><dt>Age</dt><dd>{x.ageYears} years</dd></div>
              <div><dt>Village</dt><dd>{x.village}</dd></div>
              <div><dt>Phone</dt><dd>ends {x.phoneEnds}</dd></div>
              <div><dt>Last seen</dt><dd>{x.lastSeenFacility} · {new Date(x.lastSeenAt).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })}</dd></div>
              <div><dt>Due date</dt><dd>{x.edd}</dd></div>
            </dl></div>
          </article>
        ))}
        <p className="helper">Matching uses the data on this phone and the server. Details are limited until you confirm.</p>
        <div className="action-grid">
          <Button onClick={() => onOpenExisting(c.motherId)}>Same person: open record</Button>
          <Button variant="outline" onClick={() => { setDups(null); set("step", 2); }}>Different person: register new</Button>
        </div>
      </section>
    );
  }

  return (
    <section>
      <Back onClick={d.step === 1 ? onBack : () => set("step", (d.step - 1) as 1 | 2)} />
      {header("Register mother")}
      {stepper}

      {d.step === 1 && (
        <form className="card form-card" onSubmit={(e) => { e.preventDefault(); void next1(); }}>
          <Field label="Full name" value={d.name} setValue={(v) => set("name", v)} error={errors.name} />
          <div className="field-row">
            <label>Date of birth<input type="date" value={d.dob} onChange={(e) => set("dob", e.target.value)} /></label>
            <Field label="or estimated age" value={d.age} setValue={(v) => set("age", v)} type="number" suffix="years" disabled={!!d.dob} error={errors.age} />
          </div>
          <Field label="Village / parish" value={d.village} setValue={(v) => set("village", v)} error={errors.village} />
          <Field label="Mother's phone (optional)" value={d.phone} setValue={(v) => set("phone", v)} type="tel" />
          <label>Language for messages
            <select value={d.language} onChange={(e) => set("language", e.target.value as Draft["language"])}>
              <option value="en">English</option><option value="lg">Luganda</option><option value="nyn">Runyankole</option>
            </select>
          </label>
          {minor && (
            <div className="alert-soft" role="note">
              <strong>If the mother is under 18</strong>
              <span>A guardian contact is required and extra consent steps apply. This never delays an emergency referral.</span>
              <Field label="Guardian name" value={d.guardian.name} setValue={(v) => set("guardian", { ...d.guardian, name: v })} />
              <Field label="Guardian phone" value={d.guardian.phone} setValue={(v) => set("guardian", { ...d.guardian, phone: v })} type="tel" error={errors.guardian} />
            </div>
          )}
          <Button type="submit">Next: pregnancy</Button>
        </form>
      )}

      {d.step === 2 && (
        <form className="card form-card" onSubmit={(e) => { e.preventDefault(); next2(); }}>
          <label>Last menstrual period (LMP)<input type="date" value={d.lmp} onChange={(e) => set("lmp", e.target.value)} /></label>
          <label>Estimated due date<input type="date" value={d.edd || eddGuess} onChange={(e) => set("edd", e.target.value)} />
            {errors.edd && <small className="error">{errors.edd}</small>}</label>
          <div className="field-row">
            <Field label="Gravida" value={d.gravida} setValue={(v) => set("gravida", v)} type="number" error={errors.gravida} />
            <Field label="Parity" value={d.parity} setValue={(v) => set("parity", v)} type="number" error={errors.parity} />
          </div>
          <label>Blood group (if known)
            <select value={d.bloodGroup} onChange={(e) => set("bloodGroup", e.target.value)}>
              <option value="">Not known</option>{["O+", "O−", "A+", "A−", "B+", "B−", "AB+", "AB−"].map((b) => <option key={b}>{b}</option>)}
            </select>
          </label>
          <fieldset><legend>Known risk factors</legend>
            {RISK.map(([k, label]) => (
              <label className="check" key={k}>
                <input type="checkbox" checked={d.riskFactors.includes(k)} onChange={(e) => set("riskFactors", e.target.checked ? [...d.riskFactors, k] : d.riskFactors.filter((x) => x !== k))} />{label}
              </label>
            ))}
          </fieldset>
          <Button type="submit">Next: consent</Button>
        </form>
      )}

      {d.step === 3 && (
        <form className="card form-card" onSubmit={(e) => void submit(e)}>
          <fieldset><legend>Read to the mother, then record her choices</legend>
            <label className="check"><input type="checkbox" checked={d.smsMother} onChange={(e) => set("smsMother", e.target.checked)} />SMS reminders to her phone</label>
            <label className="check"><input type="checkbox" checked={d.shareWithKin} onChange={(e) => set("shareWithKin", e.target.checked)} />Share referral alerts with her next of kin</label>
            <label className="check"><input type="checkbox" checked={d.postnatalFollowUp} onChange={(e) => set("postnatalFollowUp", e.target.checked)} />Postnatal wellbeing follow-up messages</label>
            <p className="muted">She can change or withdraw any of these later.</p>
          </fieldset>
          {d.kin.map((k, i) => (
            <fieldset key={i} className="card kin-block">
              <legend>{i === 0 ? "Next of kin: spouse or partner" : "Second caretaker (if the first cannot be reached)"}</legend>
              <Field label="Name" value={k.name} setValue={(v) => set("kin", d.kin.map((x, j) => (j === i ? { ...x, name: v } : x)) as [Kin, Kin])} error={errors[`kin${i}name`]} />
              <div className="field-row">
                <Field label="Phone" value={k.phone} setValue={(v) => set("kin", d.kin.map((x, j) => (j === i ? { ...x, phone: v } : x)) as [Kin, Kin])} type="tel" error={errors[`kin${i}phone`]} />
                <Field label="Relationship" value={k.relationship} setValue={(v) => set("kin", d.kin.map((x, j) => (j === i ? { ...x, relationship: v } : x)) as [Kin, Kin])} />
              </div>
            </fieldset>
          ))}
          <label className="check consent-read"><input type="checkbox" checked={d.readAloud} onChange={(e) => set("readAloud", e.target.checked)} />
            Consent read aloud and agreed. Recorded by {session?.user.name}, {new Date().toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })}.</label>
          {errors.readAloud && <small className="error">{errors.readAloud}</small>}
          <Button type="submit" disabled={busy}>{busy ? "Saving…" : "Register mother"}</Button>
          <Button type="button" variant="outline" onClick={() => set("step", 2)}>Back</Button>
        </form>
      )}
    </section>
  );
}
