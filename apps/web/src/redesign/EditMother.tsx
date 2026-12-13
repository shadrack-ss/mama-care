import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { formatPhone, normalizePhone, type MotherProfileWire, type UpdateMotherRequest } from "@mama-care/shared";
import { api } from "../api";
import { Icon } from "./Icon";

const LANGS = [["en", "English"], ["lg", "Luganda"], ["nyn", "Runyankole"]] as const;
const BLOOD = ["", "O+", "O-", "A+", "A-", "B+", "B-", "AB+", "AB-"];

/**
 * Correct what is on a mother's record (contract v2.10). Her Mama Care ID, visits and results are not on this form and are never
 * touched. Only fields that changed are sent. Phones are saved as +256XXXXXXXXX whatever the way they are typed here.
 */
export function EditMother({ motherId, onClose }: { motherId: string; onClose: () => void }) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["profile", motherId], queryFn: () => api.motherProfile(motherId), gcTime: 0 });
  const [f, setF] = useState<MotherProfileWire | null>(null);
  const [error, setError] = useState("");
  useEffect(() => { if (q.data) setF(structuredClone(q.data)); }, [q.data]);

  const save = useMutation({
    mutationFn: (req: UpdateMotherRequest) => api.updateMother(motherId, req),
    onSuccess: () => { void qc.invalidateQueries(); onClose(); },
    onError: (e) => setError(e instanceof Error ? e.message : "Could not save"),
  });

  if (q.isPending || !f) return <section className="rd-card"><div className="rd-card__body"><p className="rd-muted">Loading her details…</p></div></section>;
  const base = q.data!;
  const set = <K extends keyof MotherProfileWire>(k: K, v: MotherProfileWire[K]) => setF({ ...f, [k]: v });
  const setKin = (i: number, patch: Partial<MotherProfileWire["nextOfKin"][number]>) => setF({ ...f, nextOfKin: f.nextOfKin.map((k, j) => (j === i ? { ...k, ...patch } : k)) });
  const digits = (s: string | null) => (s ?? "").replace(/\D/g, "").length;

  const problems: string[] = [];
  if (!f.name.trim()) problems.push("Name is required.");
  if (!f.village.trim()) problems.push("Village is required.");
  if (f.phone && digits(f.phone) < 9) problems.push("Check her phone number.");
  f.nextOfKin.forEach((k, i) => { if (!k.name.trim() || digits(k.phone) < 9 || !k.relationship.trim()) problems.push(`Next of kin ${i + 1} needs a name, a relationship and a phone.`); });
  if (f.estimatedAge !== null && (f.estimatedAge < 10 || f.estimatedAge > 60)) problems.push("Age must be between 10 and 60.");

  // Only what changed goes to the server.
  const req: UpdateMotherRequest = {};
  if (f.name.trim() !== base.name) req.name = f.name.trim();
  if (f.village.trim() !== base.village) req.village = f.village.trim();
  if ((f.phone ?? "") !== (base.phone ?? "")) req.phone = f.phone?.trim() ? f.phone.trim() : null;
  if (f.languageCode !== base.languageCode) req.languageCode = f.languageCode;
  if ((f.bloodGroup ?? "") !== (base.bloodGroup ?? "")) req.bloodGroup = f.bloodGroup || null;
  if ((f.nationalId ?? "") !== (base.nationalId ?? "")) req.nationalId = f.nationalId?.trim() || null;
  if ((f.ancCardNo ?? "") !== (base.ancCardNo ?? "")) req.ancCardNo = f.ancCardNo?.trim() || null;
  if (f.dateOfBirth && f.dateOfBirth !== base.dateOfBirth) req.dateOfBirth = f.dateOfBirth;
  else if (!f.dateOfBirth && f.estimatedAge !== null && f.estimatedAge !== base.estimatedAge) req.estimatedAge = f.estimatedAge;
  if (f.edd && f.edd !== base.edd) req.edd = f.edd;
  if (f.gravida !== null && f.gravida !== base.gravida) req.gravida = f.gravida;
  if (f.parity !== null && f.parity !== base.parity) req.parity = f.parity;
  if (f.smsMother !== base.smsMother) req.smsMother = f.smsMother;
  const kin = f.nextOfKin.filter((k, i) => { const b = base.nextOfKin[i]!; return k.name.trim() !== b.name || normalizePhone(k.phone) !== b.phone || k.relationship.trim() !== b.relationship; });
  if (kin.length) req.nextOfKin = f.nextOfKin.map((k) => ({ id: k.id, name: k.name.trim(), phone: k.phone.trim(), relationship: k.relationship.trim() }));
  const dirty = Object.keys(req).length > 0;
  const noPhone = !f.phone?.trim();

  return (
    <form className="rd-card rd-edit" onSubmit={(e) => { e.preventDefault(); setError(""); if (!problems.length && dirty) save.mutate(req); }}>
      <div className="rd-card__head"><div><h3>Edit {base.name}</h3><p className="rd-muted">Her Mama Care ID, visits and results do not change.</p></div></div>
      <div className="rd-card__body rd-edit__grid">
        <label>Full name<input value={f.name} onChange={(e) => set("name", e.target.value)} /></label>
        <label>Village<input value={f.village} onChange={(e) => set("village", e.target.value)} /></label>
        <label>Phone<input inputMode="tel" value={f.phone ?? ""} onChange={(e) => set("phone", e.target.value)} placeholder="0770 000 000" />
          <small>{f.phone && digits(f.phone) >= 9 ? <>Saved as <b>{formatPhone(normalizePhone(f.phone))}</b></> : "Leave empty if she has no phone."}</small></label>
        <label>Language<select value={f.languageCode} onChange={(e) => set("languageCode", e.target.value as MotherProfileWire["languageCode"])}>{LANGS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
        <label>{f.dateOfBirth ? "Date of birth" : "Age (years)"}
          {f.dateOfBirth ? <input type="date" value={f.dateOfBirth} onChange={(e) => set("dateOfBirth", e.target.value)} /> : <input type="number" min={10} max={60} value={f.estimatedAge ?? ""} onChange={(e) => set("estimatedAge", e.target.value ? Number(e.target.value) : null)} />}</label>
        <label>Blood group<select value={f.bloodGroup ?? ""} onChange={(e) => set("bloodGroup", e.target.value || null)}>{BLOOD.map((b) => <option key={b} value={b}>{b || "Not known"}</option>)}</select></label>
        <label>National ID<input value={f.nationalId ?? ""} onChange={(e) => set("nationalId", e.target.value)} placeholder="Optional" /></label>
        <label>ANC card number<input value={f.ancCardNo ?? ""} onChange={(e) => set("ancCardNo", e.target.value)} placeholder="Optional" /></label>
        {f.edd !== null && <>
          <label>Due date<input type="date" value={f.edd} onChange={(e) => set("edd", e.target.value)} /></label>
          <label>Pregnancies (gravida)<input type="number" min={1} value={f.gravida ?? ""} onChange={(e) => set("gravida", e.target.value ? Number(e.target.value) : null)} /></label>
          <label>Births before (parity)<input type="number" min={0} value={f.parity ?? ""} onChange={(e) => set("parity", e.target.value ? Number(e.target.value) : null)} /></label>
        </>}
        <label className="rd-check rd-edit__wide"><input type="checkbox" checked={f.smsMother && !noPhone} disabled={noPhone} onChange={(e) => set("smsMother", e.target.checked)} />
          <span>She agrees to text messages on this phone{noPhone ? " (add a phone first)" : ""}</span></label>
      </div>
      <div className="rd-card__body">
        <h4 className="rd-edit__h">Next of kin</h4>
        <div className="rd-edit__kin">
          {f.nextOfKin.map((k, i) => (
            <fieldset key={k.id}>
              <legend>{k.relationship.startsWith("Guardian") ? "Guardian" : `Next of kin ${i + 1}`}</legend>
              <label>Name<input value={k.name} onChange={(e) => setKin(i, { name: e.target.value })} /></label>
              <label>Relationship<input value={k.relationship} onChange={(e) => setKin(i, { relationship: e.target.value })} /></label>
              <label>Phone<input inputMode="tel" value={k.phone} onChange={(e) => setKin(i, { phone: e.target.value })} /><small>{digits(k.phone) >= 9 ? <>Saved as <b>{formatPhone(normalizePhone(k.phone))}</b></> : "Required."}</small></label>
            </fieldset>
          ))}
        </div>
        {problems.length > 0 && <ul role="alert" className="rd-auth__error rd-edit__problems">{problems.map((p) => <li key={p}><Icon name="alert" size={15} />{p}</li>)}</ul>}
        {error && <p role="alert" className="rd-auth__error"><Icon name="alert" size={16} />{error}</p>}
        <div className="rd-edit__act">
          <button type="button" className="rd-btn rd-btn--outline" onClick={onClose}>Cancel</button>
          <button type="submit" className="rd-btn rd-btn--primary" disabled={!dirty || problems.length > 0 || save.isPending}>{save.isPending ? "Saving…" : dirty ? "Save changes" : "No changes"}</button>
        </div>
      </div>
    </form>
  );
}
