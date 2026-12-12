import { useState } from "react";
import { uuidv7 } from "uuidv7";
import type { MotherDto, RecordDeliveryRequest } from "../api";
import { facilities } from "../api";
import { Back, Button, Field } from "../components/ui";

/** Delivery record (Figma E4). Saving starts the postnatal schedule: day 3, 7 and 42. */
export function DeliveryRecord({ mother, defaultPlace, onBack, onSave }: {
  mother: MotherDto; defaultPlace: string; onBack: () => void; onSave: (req: RecordDeliveryRequest) => Promise<void>;
}) {
  const [at, setAt] = useState(new Date(Date.now() - 3600_000).toISOString().slice(0, 16));
  const [place, setPlace] = useState(defaultPlace);
  const [mode, setMode] = useState<RecordDeliveryRequest["mode"]>("SVD");
  const [weight, setWeight] = useState("");
  const [baby, setBaby] = useState<RecordDeliveryRequest["babyOutcome"]>("LIVE_BIRTH");
  const [outcome, setOutcome] = useState<RecordDeliveryRequest["motherOutcome"]>("STABLE");
  const [note, setNote] = useState("");
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);

  if (done) return <section><div className="page-heading"><p className="eyebrow">{mother.name} · {mother.code}</p><h1>Delivery recorded</h1><p className="muted">Saved on this phone. The postnatal schedule (day 3, day 7, day 42) starts now.{baby !== "LIVE_BIRTH" ? " Messages that assume a continuing pregnancy or a living baby are cancelled, and follow-up continues in suitable wording." : ""}</p></div><Button onClick={onBack}>Back to profile</Button></section>;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      await onSave({
        id: uuidv7(), idemKey: uuidv7(), deliveredAt: new Date(at).toISOString(), place, mode,
        babyWeightKg: weight ? Number(weight) : undefined, babyOutcome: baby, motherOutcome: outcome,
        note: note || undefined, clientTime: new Date().toISOString(),
      });
      setDone(true);
    } finally { setBusy(false); }
  }
  return (
    <section>
      <Back onClick={onBack} />
      <div className="page-heading"><p className="eyebrow">{mother.name} · {mother.code}</p><h1>Delivery record</h1></div>
      <form className="card form-card" onSubmit={(e) => void submit(e)}>
        <label>Date and time of delivery<input type="datetime-local" value={at} onChange={(e) => setAt(e.target.value)} required /></label>
        <label>Place of delivery<select value={place} onChange={(e) => setPlace(e.target.value)}>{facilities.map((f) => <option key={f.id}>{f.name}</option>)}<option>Home or other</option></select></label>
        <label>Mode of delivery<select value={mode} onChange={(e) => setMode(e.target.value as typeof mode)}><option value="SVD">Spontaneous vaginal</option><option value="ASSISTED">Assisted vaginal</option><option value="CAESAREAN">Caesarean</option></select></label>
        <fieldset><legend>Baby</legend>
          <Field label="Birth weight" value={weight} setValue={setWeight} type="number" suffix="kg" />
          <label>Outcome<select value={baby} onChange={(e) => setBaby(e.target.value as typeof baby)}><option value="LIVE_BIRTH">Live birth</option><option value="STILLBIRTH">Stillbirth</option><option value="NEONATAL_DEATH">Neonatal death</option></select></label>
        </fieldset>
        <label>Mother outcome<select value={outcome} onChange={(e) => setOutcome(e.target.value as typeof outcome)}><option value="STABLE">Stable</option><option value="COMPLICATION">Complication recorded</option><option value="REFERRED_ONWARD">Referred onward</option><option value="DIED">Maternal death</option></select></label>
        <label>Note (optional)<textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} /></label>
        <p className="muted">Saving starts the postnatal schedule: day 3, day 7 and day 42.</p>
        <Button type="submit" disabled={busy}>Save delivery</Button>
      </form>
    </section>
  );
}
