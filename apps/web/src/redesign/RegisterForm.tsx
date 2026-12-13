import type { DuplicateCandidateWire, RegisterMotherRequest } from "@mama-care/shared";
import { useEffect, useMemo, useState } from "react";
import { uuidv7 } from "uuidv7";
import { api, type MotherDto } from "../api";
import { loadCache, saveCache } from "../lib/storage/cache";
import { db } from "../lib/storage/db";
import { useApp } from "../state/app";
import { Icon } from "./Icon";

type Kin = { name: string; phone: string; relationship: string };
type Step = 1 | 2 | 3;
interface Draft {
  step: Step;
  name: string; ageMode: "dob" | "age"; dob: string; age: string; village: string; phone: string; language: "en" | "lg" | "nyn";
  nationalId: string; ancCardNo: string;
  dateMode: "lmp" | "edd"; lmp: string; edd: string; gravida: number; parity: number; bloodGroup: string; riskFactors: string[];
  smsMother: boolean; shareWithKin: boolean; postnatalFollowUp: boolean; readAloud: boolean;
  kin: [Kin, Kin]; guardian: Kin;
}

const DRAFT_KEY = "draft-register-rd";
const EMPTY: Draft = {
  step: 1, name: "", ageMode: "dob", dob: "", age: "", village: "", phone: "", language: "en", nationalId: "", ancCardNo: "",
  dateMode: "lmp", lmp: "", edd: "", gravida: 1, parity: 0, bloodGroup: "", riskFactors: [],
  smsMother: true, shareWithKin: true, postnatalFollowUp: false, readAloud: false,
  kin: [{ name: "", phone: "", relationship: "Husband" }, { name: "", phone: "", relationship: "Sister" }],
  guardian: { name: "", phone: "", relationship: "Mother" },
};
const STEPS = ["About her", "Pregnancy", "Next of kin and consent"] as const;
const RISK = [
  ["PREVIOUS_CAESAREAN", "Previous caesarean", "Scar on the womb from an earlier operation"],
  ["MULTIPLES", "Twins or more", "More than one baby this pregnancy"],
  ["CHRONIC_HYPERTENSION", "High blood pressure before pregnancy", "Known before she became pregnant"],
  ["SICKLE_CELL", "Sickle cell disease", "Known diagnosis"],
] as const;
const BLOOD = ["O+", "O−", "A+", "A−", "B+", "B−", "AB+", "AB−"];
const LANG = { en: "English", lg: "Luganda", nyn: "Runyankole" } as const;
const DAY = 86_400_000;

const today = () => new Date().toISOString().slice(0, 10);
const addDays = (iso: string, d: number) => new Date(Date.parse(iso) + d * DAY).toISOString().slice(0, 10);
const digits = (s: string) => s.replace(/\D/g, "");
const fmt = (iso: string) => new Date(`${iso}T00:00:00`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
const initials = (n: string) => n.trim().split(/\s+/).map((x) => x[0]).join("").slice(0, 2).toUpperCase() || "?";

function ageOf(d: Draft): number | null {
  if (d.ageMode === "dob") return d.dob ? Math.floor((Date.now() - Date.parse(d.dob)) / (365.25 * DAY)) : null;
  return d.age ? Number(d.age) : null;
}
function eddOf(d: Draft): string {
  if (d.dateMode === "edd") return d.edd;
  return d.lmp ? addDays(d.lmp, 280) : "";
}
function weeksFromEdd(edd: string): number | null {
  if (!edd) return null;
  return Math.floor((Date.now() - (Date.parse(edd) - 280 * DAY)) / (7 * DAY));
}

export function RegisterForm({ mothers, offline, onCancel, onSubmit, onOpen, onRecordVisit }: {
  mothers: MotherDto[]; offline: boolean; onCancel: () => void;
  onSubmit: (req: RegisterMotherRequest) => Promise<void>;
  onOpen: (motherId: string) => void; onRecordVisit: (motherId: string) => void;
}) {
  const { key, membership, session } = useApp();
  const [d, setD] = useState<Draft>(EMPTY);
  const [loaded, setLoaded] = useState(false);
  const [restored, setRestored] = useState(false);
  const [errorsRaw, setErrors] = useState<Record<string, string>>({});
  const [tried, setTried] = useState<Step | 0>(0);
  const [dups, setDups] = useState<DuplicateCandidateWire[] | null>(null);
  const [checking, setChecking] = useState(false);
  /** True when the existing-record check could not run (offline, or the server has no answer). */
  const [unchecked, setUnchecked] = useState(false);
  const [busy, setBusy] = useState(false);
  const [doneId, setDoneId] = useState<string | null>(null);

  // The draft lives on the phone only, encrypted, so a dropped connection or a call never loses her details.
  useEffect(() => {
    if (!key) return;
    void loadCache<Draft>(key, DRAFT_KEY).then((x) => { if (x?.name) { setD({ ...EMPTY, ...x }); setRestored(true); } setLoaded(true); });
  }, [key]);
  useEffect(() => { if (key && loaded && !doneId) void saveCache(key, DRAFT_KEY, d); }, [key, loaded, d, doneId]);

  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => setD((c) => ({ ...c, [k]: v }));
  const setKin = (i: 0 | 1, patch: Partial<Kin>) => setD((c) => ({ ...c, kin: c.kin.map((k, j) => (j === i ? { ...k, ...patch } : k)) as [Kin, Kin] }));
  const age = ageOf(d);
  const minor = age !== null && age < 18;
  const edd = eddOf(d);
  const weeks = weeksFromEdd(edd);

  // Once she has pressed Next on this step, errors update as she types, so fixed fields clear at once.
  const errors = tried === d.step ? { ...validate(d.step), ...(errorsRaw.submit ? { submit: errorsRaw.submit } : {}) } : errorsRaw;

  function validate(step: Step): Record<string, string> {
    const e: Record<string, string> = {};
    if (step === 1) {
      if (d.name.trim().split(/\s+/).length < 2) e.name = "Enter her full name (at least two names).";
      if (d.ageMode === "dob" && !d.dob) e.age = "Enter her date of birth, or switch to estimated age.";
      else if (age === null || age < 10 || age > 60) e.age = "Age must be between 10 and 60 years.";
      if (!d.village.trim()) e.village = "Village or parish is required.";
      if (d.phone && digits(d.phone).length < 9) e.phone = "Check the phone number.";
      if (d.nationalId && d.nationalId.trim().length < 5) e.nationalId = "Check the national ID.";
      if (minor) {
        if (!d.guardian.name.trim()) e.guardianName = "Guardian name is required for a mother under 18.";
        if (digits(d.guardian.phone).length < 9) e.guardianPhone = "Guardian phone is required.";
      }
    }
    if (step === 2) {
      if (d.dateMode === "lmp" && !d.lmp) e.date = "Enter the first day of her last period, or switch to due date.";
      else if (d.dateMode === "edd" && !d.edd) e.date = "Enter the expected due date.";
      else if (d.dateMode === "lmp" && d.lmp > today()) e.date = "The last period can't be in the future.";
      else if (weeks !== null && (weeks < 2 || weeks > 43)) e.date = `That makes her ${weeks} weeks pregnant. Check the date.`;
      if (d.parity > d.gravida - 1) e.parity = "Births before can't be more than her earlier pregnancies.";
    }
    if (step === 3) {
      d.kin.forEach((k, i) => {
        if (!k.name.trim()) e[`kin${i}name`] = "Name is required.";
        if (digits(k.phone).length < 9) e[`kin${i}phone`] = "Phone is required.";
        if (!k.relationship.trim()) e[`kin${i}rel`] = "Relationship is required.";
      });
      if (!d.readAloud) e.readAloud = "Read the consent to her, then tick to confirm she agreed.";
    }
    return e;
  }

  async function next() {
    const e = validate(d.step);
    setErrors(e); setTried(d.step);
    if (Object.keys(e).length) { focusError(); return; }
    // After step 1, check for an existing record (needs the server; offline, the server checks on sync).
    if (d.step === 1 && offline) setUnchecked(true);
    if (d.step === 1 && !offline) {
      setChecking(true);
      try {
        const found = await api.duplicateCheck({
          name: d.name.trim(), village: d.village.trim(), dateOfBirth: d.ageMode === "dob" ? d.dob : undefined,
          estimatedAge: d.ageMode === "age" ? age ?? undefined : undefined, phone: d.phone || undefined,
        });
        setUnchecked(false);
        if (found.length) { setDups(found); return; }
      } catch { setUnchecked(true); /* never block registration on the check */ }
      finally { setChecking(false); }
    }
    go((d.step + 1) as Step);
  }
  const go = (s: Step) => { set("step", s); setErrors({}); setTried(0); window.scrollTo({ top: 0, behavior: "smooth" }); };
  const focusError = () => setTimeout(() => document.querySelector(".rd-reg .is-error input, .rd-reg .is-error")?.scrollIntoView({ behavior: "smooth", block: "center" }), 50);

  async function submit() {
    const e = validate(3);
    setErrors(e); setTried(3);
    if (Object.keys(e).length || !membership || !session) { focusError(); return; }
    const req: RegisterMotherRequest = {
      id: uuidv7(), idemKey: uuidv7(), facilityId: membership.facilityId, name: d.name.trim().replace(/\s+/g, " "),
      dateOfBirth: d.ageMode === "dob" ? d.dob : undefined, estimatedAge: d.ageMode === "age" ? age ?? undefined : undefined,
      village: d.village.trim(), phone: d.phone.trim() || undefined, languageCode: d.language,
      nationalId: d.nationalId.trim() || undefined, ancCardNo: d.ancCardNo.trim() || undefined,
      lmp: d.dateMode === "lmp" ? d.lmp : undefined, edd: edd || undefined, gravida: d.gravida, parity: d.parity,
      bloodGroup: d.bloodGroup || undefined, riskFactors: d.riskFactors as RegisterMotherRequest["riskFactors"],
      consent: { smsMother: d.smsMother && !!d.phone, shareWithKin: d.shareWithKin, postnatalFollowUp: d.postnatalFollowUp, readAloud: d.readAloud, recordedBy: session.user.name },
      nextOfKin: d.kin.map((k) => ({ name: k.name.trim(), phone: k.phone.trim(), relationship: k.relationship.trim() })),
      guardian: minor ? { name: d.guardian.name.trim(), phone: d.guardian.phone.trim(), relationship: d.guardian.relationship.trim() || "Guardian" } : undefined,
      clientTime: new Date().toISOString(),
    };
    setBusy(true);
    try {
      await onSubmit(req);
      await db.meta.delete(`cache:${DRAFT_KEY}`);
      setDoneId(req.id);
    } catch (err) { setErrors({ submit: (err as Error).message }); }
    finally { setBusy(false); }
  }

  function startOver() { setD(EMPTY); setRestored(false); setErrors({}); setDoneId(null); void db.meta.delete(`cache:${DRAFT_KEY}`); }

  if (doneId) {
    const m = mothers.find((x) => x.id === doneId);
    return (
      <div className="rd-card rd-reg-done">
        <span className="rd-visit-done__icon"><Icon name="check" size={28} /></span>
        <h2>{d.name.trim()} is registered</h2>
        {m?.careId ? (
          <>
            <p className="rd-muted">Write her Mama Care ID on her ANC card. Any facility can find her with it.</p>
            <div className="rd-reg-done__id">{m.careId}</div>
            <p className="rd-small rd-muted">Her pregnancy record is open and her antenatal visits are booked.</p>
          </>
        ) : (
          <p className="rd-muted">{offline ? "Saved on this phone. Her Mama Care ID is given when it is sent, as soon as you are back online." : "Sending… her Mama Care ID will appear here in a moment."}</p>
        )}
        <div className="rd-visit-done__actions">
          <button type="button" className="rd-btn rd-btn--outline" onClick={startOver}><Icon name="plus" />Register another</button>
          {m && <button type="button" className="rd-btn rd-btn--outline" onClick={() => onOpen(m.id)}>Open her profile</button>}
          {m && <button type="button" className="rd-btn rd-btn--primary" onClick={() => onRecordVisit(m.id)}>Record first visit</button>}
        </div>
      </div>
    );
  }

  if (dups) {
    return (
      <div className="rd-reg rd-reg--dups">
        <button type="button" className="rd-back" onClick={() => setDups(null)}><Icon name="back" size={15} />Back to her details</button>
        <div className="rd-alert rd-alert--amber">
          <Icon name="alert" />
          <div><strong>She may already be registered</strong><p>A mother with a similar name and village is in the system. Check before creating a second record. Records are never merged automatically.</p></div>
        </div>
        <div className="rd-dups">
          {dups.map((x) => (
            <article className="rd-card rd-dup" key={x.motherId}>
              <div className="rd-dup__head">
                <span className="rd-avatar">{initials(x.name)}</span>
                <div><strong>{x.name}</strong><small className="rd-mono">{x.motherCode}</small></div>
                <span className={`rd-chip ${x.band === "STRONG" ? "rd-chip--red" : "rd-chip--amber"}`}>{x.band === "STRONG" ? "Strong match" : "Possible match"} · {x.score}%</span>
              </div>
              <dl className="rd-dup__facts">
                <div><dt>Age</dt><dd>{x.ageYears} years</dd></div>
                <div><dt>Village</dt><dd>{x.village}</dd></div>
                <div><dt>Phone</dt><dd>ends {x.phoneEnds}</dd></div>
                <div><dt>Due date</dt><dd>{x.edd}</dd></div>
                <div className="wide"><dt>Last seen</dt><dd>{x.lastSeenFacility} · {new Date(x.lastSeenAt).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })}</dd></div>
              </dl>
              <button type="button" className="rd-btn rd-btn--primary rd-block" onClick={() => onOpen(x.motherId)}>Same person: open her record</button>
            </article>
          ))}
        </div>
        <button type="button" className="rd-btn rd-btn--outline" onClick={() => { setDups(null); go(2); }}>Different person: continue registering</button>
      </div>
    );
  }

  const err = (k: string) => errors[k] ? <p className="rd-field-error">{errors[k]}</p> : null;
  const cls = (k: string) => `rd-field ${errors[k] ? "is-error" : ""}`;

  return (
    <div className="rd-reg">
      <div className="rd-reg__main">
        <div className="rd-reg__top">
          <button type="button" className="rd-back" onClick={d.step === 1 ? onCancel : () => go((d.step - 1) as Step)}>
            <Icon name="back" size={15} />{d.step === 1 ? "Cancel" : `Back to ${STEPS[d.step - 2].toLowerCase()}`}
          </button>
          <span className="rd-reg__draft"><Icon name="shield" size={13} />Draft saved on this phone</span>
        </div>

        <ol className="rd-stepper">
          {STEPS.map((label, i) => {
            const n = (i + 1) as Step;
            return (
              <li key={label} className={n === d.step ? "now" : n < d.step ? "done" : ""}>
                <button type="button" disabled={n >= d.step} onClick={() => go(n)}>
                  <span>{n < d.step ? <Icon name="check" size={14} /> : n}</span>{label}
                </button>
              </li>
            );
          })}
        </ol>

        {restored && d.step === 1 && (
          <div className="rd-alert rd-alert--blue">
            <Icon name="clipboard" />
            <div><strong>Unfinished registration restored</strong><p>We kept what you entered last time on this phone.</p></div>
            <button type="button" className="rd-btn rd-btn--outline rd-btn--sm" onClick={startOver}>Start over</button>
          </div>
        )}

        <form className="rd-card" noValidate onSubmit={(e) => { e.preventDefault(); void (d.step === 3 ? submit() : next()); }}>
          {d.step === 1 && (
            <div className="rd-card__body rd-form">
              <h3 className="rd-form__title">About her</h3>
              <label className={cls("name")}><span className="rd-label">Full name</span><input value={d.name} onChange={(e) => set("name", e.target.value)} placeholder="e.g. Nakato Harriet" autoComplete="off" autoFocus />{err("name")}</label>

              <div className={cls("age")}>
                <div className="rd-field__row">
                  <span className="rd-label">Age</span>
                  <div className="rd-toggle" role="group" aria-label="How age is known">
                    <button type="button" aria-pressed={d.ageMode === "dob"} onClick={() => set("ageMode", "dob")}>Date of birth</button>
                    <button type="button" aria-pressed={d.ageMode === "age"} onClick={() => set("ageMode", "age")}>Estimated age</button>
                  </div>
                </div>
                {d.ageMode === "dob"
                  ? <input type="date" value={d.dob} max={today()} onChange={(e) => set("dob", e.target.value)} aria-label="Date of birth" />
                  : <span className="rd-unit"><input inputMode="numeric" value={d.age} onChange={(e) => set("age", digits(e.target.value).slice(0, 2))} placeholder="e.g. 24" aria-label="Estimated age" /><i>years</i></span>}
                {age !== null && !errors.age && <p className="rd-hint">{age} years old{minor ? " · under 18" : ""}</p>}
                {err("age")}
              </div>

              <div className="rd-form__grid">
                <label className={cls("village")}><span className="rd-label">Village or parish</span><input value={d.village} onChange={(e) => set("village", e.target.value)} placeholder="e.g. Bukoto" />{err("village")}</label>
                <label className={cls("phone")}><span className="rd-label">Her phone <em>optional</em></span><input type="tel" value={d.phone} onChange={(e) => set("phone", e.target.value)} placeholder="+256 7•• ••• •••" />{err("phone")}</label>
              </div>

              <div className="rd-field">
                <span className="rd-label">Language for her messages</span>
                <div className="rd-toggle rd-toggle--wide" role="group" aria-label="Language">
                  {(Object.keys(LANG) as Draft["language"][]).map((l) => <button key={l} type="button" aria-pressed={d.language === l} onClick={() => set("language", l)}>{LANG[l]}</button>)}
                </div>
              </div>

              <div className="rd-form__grid">
                <label className={cls("nationalId")}><span className="rd-label">National ID (NIN) <em>optional</em></span><input value={d.nationalId} onChange={(e) => set("nationalId", e.target.value.toUpperCase())} placeholder="CF…" autoComplete="off" />{err("nationalId")}</label>
                <label className="rd-field"><span className="rd-label">ANC card number <em>optional</em></span><input value={d.ancCardNo} onChange={(e) => set("ancCardNo", e.target.value)} placeholder="From her ANC card" autoComplete="off" /></label>
              </div>

              {minor && (
                <div className="rd-guardian">
                  <div className="rd-guardian__head"><Icon name="shield" size={16} /><div><strong>She is under 18: add a guardian</strong><p>Required, with extra consent steps. This never delays an emergency referral.</p></div></div>
                  <div className="rd-form__grid rd-form__grid--3">
                    <label className={cls("guardianName")}><span className="rd-label">Guardian name</span><input value={d.guardian.name} onChange={(e) => set("guardian", { ...d.guardian, name: e.target.value })} />{err("guardianName")}</label>
                    <label className={cls("guardianPhone")}><span className="rd-label">Guardian phone</span><input type="tel" value={d.guardian.phone} onChange={(e) => set("guardian", { ...d.guardian, phone: e.target.value })} />{err("guardianPhone")}</label>
                    <label className="rd-field"><span className="rd-label">Relationship</span><input value={d.guardian.relationship} onChange={(e) => set("guardian", { ...d.guardian, relationship: e.target.value })} /></label>
                  </div>
                </div>
              )}
            </div>
          )}

          {d.step === 2 && (
            <div className="rd-card__body rd-form">
              {unchecked && (
                <div className="rd-alert rd-alert--blue">
                  <Icon name="search" />
                  <div><strong>We couldn't check whether she is already registered</strong><p>Before you continue, search Mothers for her name or phone. If she has a Mama Care card, use that ID.</p></div>
                </div>
              )}
              <h3 className="rd-form__title">This pregnancy</h3>
              <div className={cls("date")}>
                <div className="rd-field__row">
                  <span className="rd-label">{d.dateMode === "lmp" ? "First day of her last period (LMP)" : "Expected due date (EDD)"}</span>
                  <div className="rd-toggle" role="group" aria-label="Which date is known">
                    <button type="button" aria-pressed={d.dateMode === "lmp"} onClick={() => set("dateMode", "lmp")}>Last period</button>
                    <button type="button" aria-pressed={d.dateMode === "edd"} onClick={() => set("dateMode", "edd")}>Due date (scan)</button>
                  </div>
                </div>
                {d.dateMode === "lmp"
                  ? <input type="date" value={d.lmp} max={today()} onChange={(e) => set("lmp", e.target.value)} aria-label="Last menstrual period" />
                  : <input type="date" value={d.edd} min={today()} onChange={(e) => set("edd", e.target.value)} aria-label="Expected due date" />}
                {err("date")}
              </div>

              {edd && weeks !== null && !errors.date && (
                <div className="rd-preg">
                  <div><small>Weeks pregnant</small><strong>{weeks} weeks</strong></div>
                  <div><small>Due date</small><strong>{fmt(edd)}</strong></div>
                  <div><small>Trimester</small><strong>{weeks < 14 ? "First" : weeks < 28 ? "Second" : "Third"}</strong></div>
                </div>
              )}

              <div className="rd-form__grid">
                <Counter label="Pregnancies, including this one" hint="Gravida" value={d.gravida} min={1} onChange={(v) => setD((c) => ({ ...c, gravida: v, parity: Math.min(c.parity, v - 1) }))} />
                <Counter label="Births before this pregnancy" hint="Parity" value={d.parity} min={0} max={d.gravida - 1} onChange={(v) => set("parity", v)} error={errors.parity} />
              </div>

              <div className="rd-field">
                <span className="rd-label">Blood group <em>if known</em></span>
                <div className="rd-chips-pick" role="group" aria-label="Blood group">
                  <button type="button" aria-pressed={!d.bloodGroup} onClick={() => set("bloodGroup", "")}>Not known</button>
                  {BLOOD.map((b) => <button key={b} type="button" aria-pressed={d.bloodGroup === b} onClick={() => set("bloodGroup", b)}>{b}</button>)}
                </div>
              </div>

              <div className="rd-field">
                <span className="rd-label">Known risk factors <em>tick any that apply</em></span>
                <div className="rd-risks">
                  {RISK.map(([k, label, hint]) => {
                    const on = d.riskFactors.includes(k);
                    return (
                      <button key={k} type="button" aria-pressed={on} className="rd-risk" onClick={() => set("riskFactors", on ? d.riskFactors.filter((x) => x !== k) : [...d.riskFactors, k])}>
                        <span className="rd-risk__box">{on && <Icon name="check" size={13} />}</span>
                        <span><strong>{label}</strong><small>{hint}</small></span>
                      </button>
                    );
                  })}
                </div>
                <p className="rd-hint">These raise flags to inform you. They never block her care.</p>
              </div>
            </div>
          )}

          {d.step === 3 && (
            <div className="rd-card__body rd-form">
              <h3 className="rd-form__title">Next of kin</h3>
              <p className="rd-hint rd-hint--top">Two people we can reach if she is referred: her partner, and someone else in case the first can't be reached.</p>
              <div className="rd-kin">
                {d.kin.map((k, i) => (
                  <fieldset key={i} className="rd-kin__card">
                    <legend>{i === 0 ? "1 · Partner or husband" : "2 · Second contact"}</legend>
                    <label className={cls(`kin${i}name`)}><span className="rd-label">Name</span><input value={k.name} onChange={(e) => setKin(i as 0 | 1, { name: e.target.value })} />{err(`kin${i}name`)}</label>
                    <label className={cls(`kin${i}phone`)}><span className="rd-label">Phone</span><input type="tel" value={k.phone} onChange={(e) => setKin(i as 0 | 1, { phone: e.target.value })} placeholder="+256 7•• ••• •••" />{err(`kin${i}phone`)}</label>
                    <label className={cls(`kin${i}rel`)}><span className="rd-label">Relationship</span><input value={k.relationship} onChange={(e) => setKin(i as 0 | 1, { relationship: e.target.value })} list="rd-relationships" />{err(`kin${i}rel`)}</label>
                  </fieldset>
                ))}
                <datalist id="rd-relationships">{["Husband", "Partner", "Mother", "Father", "Sister", "Brother", "Aunt", "Friend"].map((r) => <option key={r} value={r} />)}</datalist>
              </div>

              <h3 className="rd-form__title rd-form__title--gap">Consent</h3>
              <p className="rd-hint rd-hint--top">Read these to her in {LANG[d.language]}, then record her choices. She can change them later.</p>
              <div className="rd-consents">
                <Switch on={d.smsMother && !!d.phone} disabled={!d.phone} onChange={(v) => set("smsMother", v)} title="SMS reminders to her phone" sub={d.phone ? "Visit reminders. No health details in the message." : "Add her phone on step 1 to turn this on."} />
                <Switch on={d.shareWithKin} onChange={(v) => set("shareWithKin", v)} title="Tell her next of kin if she is referred" sub="Facility name and a reference code only." />
                <Switch on={d.postnatalFollowUp} onChange={(v) => set("postnatalFollowUp", v)} title="Check-in messages after the birth" sub="Postnatal wellbeing follow-up." />
              </div>
              <label className={`rd-readaloud ${errors.readAloud ? "is-error" : ""} ${d.readAloud ? "on" : ""}`}><span className="rd-label"></span><input type="checkbox" checked={d.readAloud} onChange={(e) => set("readAloud", e.target.checked)} />
                <span><strong>I read the consent to her and she agreed</strong><small>Recorded by {session?.user.name} · {fmt(today())}</small></span>
              </label>
              {err("readAloud")}
              {err("submit")}
            </div>
          )}

          <div className="rd-reg__foot">
            <span className="rd-faint rd-small">Step {d.step} of 3</span>
            <button type="submit" className="rd-btn rd-btn--primary rd-btn--lg" disabled={busy || checking}>
              {d.step === 3 ? (busy ? "Registering…" : "Register mother") : checking ? "Checking for existing records…" : <>Next: {STEPS[d.step].toLowerCase()}<Icon name="chevron" size={16} /></>}
            </button>
          </div>
        </form>
      </div>

      <aside className="rd-reg__side">
        <div className="rd-card rd-reg-sum">
          <div className="rd-reg-sum__who">
            <span className="rd-avatar rd-avatar--lg">{initials(d.name)}</span>
            <div><strong>{d.name.trim() || "New mother"}</strong><small>{[age !== null ? `${age} years` : null, d.village.trim() || null].filter(Boolean).join(" · ") || "Details appear as you type"}</small></div>
          </div>
          <dl className="rd-reg-sum__list">
            <div><dt>Phone</dt><dd>{d.phone || "—"}</dd></div>
            <div><dt>National ID</dt><dd>{d.nationalId || "—"}</dd></div>
            <div><dt>Pregnancy</dt><dd>{weeks !== null && edd ? `${weeks} weeks · due ${fmt(edd)}` : "—"}</dd></div>
            <div><dt>G / P</dt><dd>G{d.gravida} P{d.parity}</dd></div>
            <div><dt>Blood group</dt><dd>{d.bloodGroup || "Not known"}</dd></div>
            <div><dt>Next of kin</dt><dd>{d.kin.filter((k) => k.name.trim()).map((k) => `${k.name.trim()} (${k.relationship})`).join(", ") || "—"}</dd></div>
          </dl>
          {(d.riskFactors.length > 0 || minor) && (
            <div className="rd-reg-sum__flags">
              {minor && <span className="rd-chip rd-chip--amber">Under 18</span>}
              {d.riskFactors.map((r) => <span key={r} className="rd-chip rd-chip--amber">{RISK.find((x) => x[0] === r)?.[1]}</span>)}
            </div>
          )}
          <p className="rd-reg-sum__note"><Icon name="calendar" size={14} />After registering, her Mama Care ID is created and her antenatal visits are booked.</p>
        </div>
      </aside>
    </div>
  );
}

function Counter({ label, hint, value, min, max = 20, onChange, error }: {
  label: string; hint: string; value: number; min: number; max?: number; onChange: (v: number) => void; error?: string;
}) {
  return (
    <div className={`rd-field ${error ? "is-error" : ""}`}>
      <span className="rd-label">{label} <em>{hint}</em></span>
      <div className="rd-counter">
        <button type="button" aria-label={`Fewer: ${label}`} disabled={value <= min} onClick={() => onChange(Math.max(min, value - 1))}>−</button>
        <output aria-live="polite">{value}</output>
        <button type="button" aria-label={`More: ${label}`} disabled={value >= max} onClick={() => onChange(Math.min(max, value + 1))}>+</button>
      </div>
      {error && <p className="rd-field-error">{error}</p>}
    </div>
  );
}

function Switch({ on, onChange, title, sub, disabled }: { on: boolean; onChange: (v: boolean) => void; title: string; sub: string; disabled?: boolean }) {
  return (
    <button type="button" role="switch" aria-checked={on} disabled={disabled} className="rd-switch" onClick={() => onChange(!on)}>
      <span><strong>{title}</strong><small>{sub}</small></span>
      <i aria-hidden="true" />
    </button>
  );
}
