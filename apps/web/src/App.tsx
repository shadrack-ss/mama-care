import { useEffect, useMemo, useState } from "react";
import { ancContactHistory, facilities, initialReferrals, mothers, pregnancySmsSchedule, smsMessages } from "./data";

type Screen =
  | "signin"
  | "home"
  | "mothers"
  | "profile"
  | "anc"
  | "create"
  | "tracker"
  | "referrals"
  | "postnatal"
  | "sms"
  | "inbox"
  | "kin"
  | "settings";
type Referral = (typeof initialReferrals)[number] & { queued?: boolean; createdAt?: number };

const navItems: { label: string; screen: Screen; icon: string }[] = [
  { label: "Home", screen: "home", icon: "⌂" },
  { label: "Mothers", screen: "mothers", icon: "♡" },
  { label: "Referrals", screen: "referrals", icon: "⇄" },
  { label: "Settings", screen: "settings", icon: "⚙" },
];

function Button({ children, variant = "primary", className = "", ...props }: React.ButtonHTMLAttributes<HTMLButtonElement> & { variant?: string }) {
  return <button className={`button button--${variant} ${className}`} {...props}>{children}</button>;
}

function RiskTag({ risk }: { risk: string }) {
  const text = risk === "high" ? "Urgent" : risk === "medium" ? "Watch" : "Routine";
  return <span className={`tag tag--${risk}`}>{text}</span>;
}

function Back({ onClick }: { onClick: () => void }) {
  return <button className="back" onClick={onClick} aria-label="Go back">← <span>Back</span></button>;
}

function App() {
  const [screen, setScreen] = useState<Screen>("signin");
  const [selectedMotherId, setSelectedMotherId] = useState(1);
  const [selectedReferralId, setSelectedReferralId] = useState(1);
  const [role, setRole] = useState("Clinician");
  const [facilityId, setFacilityId] = useState(1);
  const [referrals, setReferrals] = useState<Referral[]>(initialReferrals);
  const [visits, setVisits] = useState<Record<number, { bp: string; weight: string; hb: string; date: string }>>({});
  const [language, setLanguage] = useState("English");
  const [escalation, setEscalation] = useState(10);
  const [offline, setOffline] = useState(false);
  const [feedback, setFeedback] = useState<{ id: number; motherId: number; date: string; checks: string[]; moodScore: number; notes: string }[]>([]);
  const [husbands, setHusbands] = useState<Record<number, { name: string; phone: string }>>(
    Object.fromEntries(mothers.map((m) => [m.id, { name: m.kin, phone: m.phone }]))
  );
  const [kinSharing, setKinSharing] = useState<Record<number, Record<string, boolean>>>(
    Object.fromEntries(mothers.map((m) => [m.id, { referral: true, facility: true, urgency: true, instructions: true, reminders: true }]))
  );
  const selectedMother = mothers.find((m) => m.id === selectedMotherId) ?? mothers[0];
  const queued = referrals.filter((r) => r.queued).length;

  useEffect(() => {
    if (offline) return;
    setReferrals((current) => current.map((r) => r.queued ? { ...r, queued: false, status: "Created", createdAt: Date.now() } : r));
  }, [offline]);

  useEffect(() => {
    const timer = window.setInterval(() => {
      const now = Date.now();
      setReferrals((current) => current.map((r) => {
        if (!r.createdAt || r.queued || !["Created", "Dispatched", "Delivered"].includes(r.status)) return r;
        const elapsed = (now - r.createdAt) / 1000;
        if (elapsed >= escalation && r.status === "Delivered") return { ...r, status: "Escalating" };
        if (elapsed >= 2 && r.status !== "Delivered") return { ...r, status: "Delivered" };
        if (elapsed >= 1 && r.status === "Created") return { ...r, status: "Dispatched" };
        return r;
      }));
    }, 350);
    return () => window.clearInterval(timer);
  }, [escalation]);

  function openMother(id: number) {
    setSelectedMotherId(id);
    setScreen("profile");
  }

  function updateReferral(id: number, status: string) {
    setReferrals((current) => current.map((r) => r.id === id ? { ...r, status } : r));
  }

  const showNav = screen !== "signin";
  const openCount = referrals.filter((r) => !["Closed"].includes(r.status)).length;
  const urgentCount = referrals.filter((r) => r.urgency === "Urgent" && !["Acknowledged", "Arrived", "Closed"].includes(r.status)).length;
  function signIn() {
    setScreen(role === "Admin" ? "referrals" : role === "Mother" ? "profile" : role === "Next of kin" ? "kin" : "home");
  }
  function signOut() {
    setScreen("signin");
  }

  return (
    <div className="app">
      <header className="header">
        <div>
          <div className="brand">Mama Care</div>
          <div className="header-note">{showNav ? role : "Maternal referral care"}</div>
        </div>
        <div className="header-actions">
          {offline && <span className="offline-badge">Offline · {queued} queued</span>}
          {showNav && ["Clinician", "Mother"].includes(role) && <button className="inbox-button" onClick={() => setScreen("inbox")} aria-label={`${role === "Mother" ? pregnancySmsSchedule.length + 1 : feedback.length} notifications`}>
            Inbox {(role === "Mother" ? pregnancySmsSchedule.length + 1 : feedback.length) > 0 && <span>{role === "Mother" ? pregnancySmsSchedule.length + 1 : feedback.length}</span>}
          </button>}
          {showNav && <button className="logout" onClick={signOut}>Log out</button>}
        </div>
      </header>

      <main className={`main ${!showNav ? "main--signin" : ""}`}>
        {screen === "signin" && (
          <section className="signin-card">
            <div className="logo-mark" aria-hidden="true">MC</div>
            <p className="eyebrow">Uganda maternal care network</p>
            <h1>Welcome to Mama Care</h1>
            <p className="muted">Choose your role and facility to continue.</p>
            <label>Role
              <select value={role} onChange={(e) => setRole(e.target.value)}>
                <option>Clinician</option><option>Admin</option><option>Mother</option><option>Next of kin</option>
              </select>
            </label>
            {role === "Next of kin" ? <label>Linked mother
              <select value={selectedMotherId} onChange={(e) => setSelectedMotherId(Number(e.target.value))}>
                {mothers.map((mother) => <option key={mother.id} value={mother.id}>{mother.name}</option>)}
              </select>
            </label> : <label>Facility
                <select value={facilityId} onChange={(e) => setFacilityId(Number(e.target.value))}>
                  {facilities.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
                </select>
              </label>}
            <Button onClick={signIn}>Sign in</Button>
          </section>
        )}

        {screen === "home" && (
          <>
            <section className="page-heading">
              <p className="eyebrow">{facilities.find((f) => f.id === facilityId)?.name}</p>
              <h1>Good morning</h1>
              <p className="muted">Here is today’s maternal care overview.</p>
            </section>
            <section className="stats" aria-label="Overview">
              <Stat value={mothers.length} label="Mothers" hint="in active care" />
              <Stat value={openCount} label="Open referrals" hint="across facilities" />
              <Stat value={urgentCount} label="Urgent & unacknowledged" hint="needs attention" urgent={urgentCount > 0} />
              <Stat value={queued} label="Queued offline" hint={offline ? "send on reconnect" : "all synced"} />
            </section>
            <SectionTitle title="Recent mothers" action="View all" onAction={() => setScreen("mothers")} />
            <div className="card list-card">{mothers.slice(0, 4).map((m) => <MotherRow key={m.id} mother={m} onClick={() => openMother(m.id)} />)}</div>
          </>
        )}

        {screen === "mothers" && <MothersScreen onOpen={openMother} />}
        {screen === "profile" && (
          <Profile mother={selectedMother} visit={visits[selectedMother.id]} role={role} husband={husbands[selectedMother.id]} sharing={kinSharing[selectedMother.id]} referral={referrals.find((r) => r.motherId === selectedMother.id)} onUpdateSharing={(key, value) => setKinSharing((current) => ({ ...current, [selectedMother.id]: { ...current[selectedMother.id], [key]: value } }))} onUpdateHusband={(details) => setHusbands((current) => ({ ...current, [selectedMother.id]: details }))} onBack={() => setScreen("mothers")} onGo={setScreen} />
        )}
        {screen === "anc" && (
          <AncForm mother={selectedMother} onBack={() => setScreen("profile")} onReferral={() => setScreen("create")} onSave={(visit) => {
            setVisits((v) => ({ ...v, [selectedMother.id]: visit }));
            setScreen("profile");
          }} />
        )}
        {screen === "create" && (
          <CreateReferral mother={selectedMother} offline={offline} onBack={() => setScreen("profile")} onSend={(form) => {
            const next: Referral = {
              id: Math.max(...referrals.map((r) => r.id)) + 1,
              motherId: selectedMother.id,
              fromFacilityId: facilityId,
              toFacilityId: Number(form.toFacilityId),
              reason: form.reason,
              urgency: form.urgency,
              status: offline ? "Created" : "Created",
              sentAt: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
              queued: offline,
              createdAt: offline ? undefined : Date.now(),
            };
            setReferrals((r) => [next, ...r]);
            setSelectedReferralId(next.id);
            setScreen("tracker");
          }} />
        )}
        {screen === "tracker" && (
          <Tracker referral={referrals.find((r) => r.id === selectedReferralId) ?? referrals[0]} onBack={() => setScreen("referrals")} />
        )}
        {screen === "referrals" && (
          <Incoming referrals={referrals} visits={visits} onAction={updateReferral} onTrack={(id) => { setSelectedReferralId(id); setScreen("tracker"); }} />
        )}
        {screen === "postnatal" && <Postnatal mother={selectedMother} onBack={() => setScreen("profile")} onSubmit={(entry) => { setFeedback((current) => [{ ...entry, id: Date.now(), motherId: selectedMother.id }, ...current]); setScreen("profile"); }} />}
        {screen === "sms" && <SmsPreview mother={selectedMother} language={language} setLanguage={setLanguage} onBack={() => setScreen("profile")} />}
        {screen === "inbox" && (role === "Mother"
          ? <MotherInbox mother={selectedMother} referral={referrals.find((r) => r.motherId === selectedMother.id)} onBack={() => setScreen("profile")} />
          : <Inbox feedback={feedback} onOpen={(motherId) => { setSelectedMotherId(motherId); setScreen("profile"); }} />)}
        {screen === "kin" && <NextOfKinView mother={selectedMother} referral={referrals.find((r) => r.motherId === selectedMother.id)} sharing={kinSharing[selectedMother.id]} language={language} standalone={role === "Next of kin"} onBack={() => setScreen("profile")} />}
        {screen === "settings" && (
          <Settings language={language} setLanguage={setLanguage} escalation={escalation} setEscalation={setEscalation} offline={offline} setOffline={setOffline} queued={queued} />
        )}
      </main>

      {showNav && !["Mother", "Next of kin"].includes(role) && <nav className="bottom-nav" aria-label="Main navigation">
        {navItems.map((item) => <button key={item.screen} className={screen === item.screen ? "active" : ""} onClick={() => setScreen(item.screen)}>
          <span aria-hidden="true">{item.icon}</span>{item.label}
        </button>)}
      </nav>}
    </div>
  );
}

function Stat({ value, label, hint, urgent = false }: { value: number; label: string; hint: string; urgent?: boolean }) {
  return <article className={`stat-card ${urgent ? "stat-card--urgent" : ""}`}><strong>{value}</strong><span>{label}</span><small>{hint}</small></article>;
}

function SectionTitle({ title, action, onAction }: { title: string; action?: string; onAction?: () => void }) {
  return <div className="section-title"><h2>{title}</h2>{action && <button onClick={onAction}>{action} →</button>}</div>;
}

function MotherRow({ mother, onClick }: { mother: typeof mothers[number]; onClick: () => void }) {
  return <button className="mother-row" onClick={onClick}>
    <span className="avatar">{mother.name.split(" ").map((n) => n[0]).join("")}</span>
    <span className="mother-main"><strong>{mother.name}</strong><small>{mother.village} · ANC {mother.anc}</small></span>
    <RiskTag risk={mother.risk} /><span className="chevron">›</span>
  </button>;
}

function MothersScreen({ onOpen }: { onOpen: (id: number) => void }) {
  const [search, setSearch] = useState("");
  const filtered = mothers.filter((m) => m.name.toLowerCase().includes(search.toLowerCase()));
  return <section>
    <div className="page-heading"><p className="eyebrow">Care registry</p><h1>Mothers</h1><p className="muted">{mothers.length} mothers in active care</p></div>
    <label className="search-label">Search mothers
      <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search by name" />
    </label>
    <div className="card list-card">{filtered.length ? filtered.map((m) => <MotherRow key={m.id} mother={m} onClick={() => onOpen(m.id)} />) : <p className="empty">No mothers match</p>}</div>
  </section>;
}

function Profile({ mother, visit, role, husband, sharing, referral, onUpdateSharing, onUpdateHusband, onBack, onGo }: { mother: typeof mothers[number]; visit?: { bp: string; weight: string; hb: string; date: string }; role: string; husband: { name: string; phone: string }; sharing: Record<string, boolean>; referral?: Referral; onUpdateSharing: (key: string, value: boolean) => void; onUpdateHusband: (d: { name: string; phone: string }) => void; onBack: () => void; onGo: (s: Screen) => void }) {
  const [editingHusband, setEditingHusband] = useState(false);
  const [husbandDraft, setHusbandDraft] = useState(husband);
  const [showAllAnc, setShowAllAnc] = useState(false);
  const [selectedAncContact, setSelectedAncContact] = useState<number | null>(null);
  return <section>
    {role !== "Mother" && <Back onClick={onBack} />}
    <div className="profile-heading"><div><p className="eyebrow">{role === "Mother" ? "My care profile" : "Mother profile"}</p><h1>{mother.name}</h1></div><RiskTag risk={mother.risk} /></div>
    <div className="card detail-grid">
      <Detail label="Age" value={`${mother.age} years`} /><Detail label="Gravida" value={`G${mother.gravida}`} />
      <Detail label="ANC contact" value={`${mother.anc} contacts`} /><Detail label="EDD" value={mother.edd} />
      <Detail label="Village" value={mother.village} /><Detail label="Blood group" value={mother.bloodGroup} /><Detail label="Next of kin" value={mother.kin} />
      <Detail label="Phone" value={mother.phone} />
    </div>
    <div className="card anc-summary">
      <div className="card-heading"><div><p className="eyebrow">ANC contact details</p><h2>Contact {mother.anc}</h2></div><span className="tag tag--low">Current</span></div>
      <div className="anc-observations">
        <Detail label="Blood pressure" value={visit?.bp ? `${visit.bp} mmHg` : `${mother.latestBp} mmHg`} />
        <Detail label="Haemoglobin" value={visit?.hb ?? mother.latestHb} />
        <Detail label="Blood group" value={mother.bloodGroup} />
        <Detail label="Expected delivery" value={mother.edd} />
      </div>
      <p>Recorded at {facilities[0].name}. You can ask your care team to correct any detail that does not look right.</p>
      <Button variant="outline" className="all-anc-button" aria-expanded={showAllAnc} onClick={() => setShowAllAnc((current) => !current)}>
        {showAllAnc ? "Hide ANC contact details" : "See all ANC contact details"}
      </Button>
      {showAllAnc && <div className="anc-history">
        {ancContactHistory[mother.id].map((contact: { contact: number; summary: string; bp: string; haemoglobin: string; facility: string }) => <div className="anc-history-item" key={contact.contact}>
          <button aria-expanded={selectedAncContact === contact.contact} onClick={() => setSelectedAncContact((current) => current === contact.contact ? null : contact.contact)}>
            <span>{contact.contact}</span>
            <p><strong>ANC contact {contact.contact}</strong><small>{contact.summary}</small></p>
            {contact.contact === mother.anc && <b>Current</b>}
            <i aria-hidden="true">{selectedAncContact === contact.contact ? "−" : "+"}</i>
          </button>
          {selectedAncContact === contact.contact && <div className="anc-contact-detail">
            <Detail label="Blood pressure" value={`${contact.contact === mother.anc && visit?.bp ? visit.bp : contact.bp} mmHg`} />
            <Detail label="Haemoglobin" value={contact.contact === mother.anc && visit?.hb ? visit.hb : contact.haemoglobin} />
            <Detail label="Blood group" value={mother.bloodGroup} />
            <Detail label="Facility" value={contact.facility} />
            <Detail label="Expected delivery" value={mother.edd} />
          </div>}
        </div>)}
      </div>}
    </div>
    <div className="card husband-card">
      <div className="card-heading"><div><p className="eyebrow">Husband / partner details</p><h2>{husband.name}</h2></div><button onClick={() => { setHusbandDraft(husband); setEditingHusband(!editingHusband); }}>{editingHusband ? "Cancel" : "Update"}</button></div>
      {editingHusband ? <form onSubmit={(e) => { e.preventDefault(); onUpdateHusband(husbandDraft); setEditingHusband(false); }}>
        <label>Name<input value={husbandDraft.name} onChange={(e) => setHusbandDraft({ ...husbandDraft, name: e.target.value })} required /></label>
        <label>Phone number<input type="tel" value={husbandDraft.phone} onChange={(e) => setHusbandDraft({ ...husbandDraft, phone: e.target.value })} required /></label>
        <Button type="submit">Save details</Button>
      </form> : <p>{husband.phone}</p>}
    </div>
    {role === "Mother" && <div className="card sharing-card">
      <p className="eyebrow">Next-of-kin access</p>
      <h2>Choose what {mother.kin} can see</h2>
      <p className="muted">You can change these permissions at any time.</p>
      {[
        ["referral", "That a referral has been made"],
        ["facility", "Receiving facility name and location"],
        ["urgency", "Whether the referral is urgent or routine"],
        ["instructions", "Travel instructions and card reminder"],
        ["reminders", "Messages in your preferred language"],
      ].map(([key, label]) => <label className="setting-toggle sharing-toggle" key={key}><span><strong>{label}</strong></span><input type="checkbox" checked={sharing[key]} onChange={(e) => onUpdateSharing(key, e.target.checked)} /></label>)}
      <div className="privacy-note"><strong>Always private</strong><span>Diagnoses, clinical measurements, mood screening, full clinical summaries, address, and identification details are never shared.</span></div>
      <Button variant="outline" onClick={() => onGo("kin")}>Preview next-of-kin view</Button>
    </div>}
    {referral && <div className="card reason-card"><p className="eyebrow">Latest referral reason</p><h2>{referral.reason}</h2><span>{facilities.find((f) => f.id === referral.toFacilityId)?.name} · {referral.status}</span></div>}
    {visit && <div className="card saved-visit"><div><p className="eyebrow">Latest ANC visit · {visit.date}</p><h2>{visit.bp} mmHg</h2></div><div><span>Weight <b>{visit.weight} kg</b></span><span>Haemoglobin <b>{visit.hb}</b></span></div></div>}
    <div className={`action-grid ${role === "Mother" ? "action-grid--mother" : ""}`}>
      {role !== "Mother" && <Button onClick={() => onGo("anc")}>Record ANC visit</Button>}
      {role !== "Mother" && <Button variant="outline" onClick={() => onGo("create")}>Create referral</Button>}
      <Button variant="soft" onClick={() => onGo("postnatal")}>Postnatal follow-up</Button>
      <Button variant="soft" onClick={() => onGo("sms")}>Preview SMS</Button>
    </div>
  </section>;
}

function Detail({ label, value }: { label: string; value: string }) {
  return <div><span>{label}</span><strong>{value}</strong></div>;
}

function AncForm({ mother, onBack, onReferral, onSave }: { mother: typeof mothers[number]; onBack: () => void; onReferral: () => void; onSave: (v: { bp: string; weight: string; hb: string; date: string }) => void }) {
  const [sys, setSys] = useState(""); const [dia, setDia] = useState(""); const [weight, setWeight] = useState(""); const [hb, setHb] = useState(""); const [notPerformed, setNotPerformed] = useState(false); const [errors, setErrors] = useState<Record<string, string>>({});
  const high = Number(sys) >= 140 || Number(dia) >= 90;
  function submit(e: React.FormEvent) {
    e.preventDefault();
    const next: Record<string, string> = {};
    if (!sys) next.sys = "Systolic BP is required.";
    if (!dia) next.dia = "Diastolic BP is required.";
    if (!hb && !notPerformed) next.hb = "Enter haemoglobin or mark Not performed.";
    setErrors(next);
    if (!Object.keys(next).length) onSave({ bp: `${sys}/${dia}`, weight: weight || "—", hb: notPerformed ? "Not performed" : `${hb} g/dL`, date: "Today" });
  }
  return <section><Back onClick={onBack} /><div className="page-heading"><p className="eyebrow">ANC contact · {mother.name}</p><h1>Record ANC visit</h1><p className="muted">Enter today’s clinical observations.</p></div>
    {high && <div className="alert"><strong>High blood pressure.</strong><span>Consider an emergency referral.</span><Button variant="light" onClick={onReferral}>Create referral</Button></div>}
    <form className="card form-card" onSubmit={submit}>
      <div className="field-row"><Field label="Systolic BP" value={sys} setValue={setSys} type="number" suffix="mmHg" error={errors.sys} /><Field label="Diastolic BP" value={dia} setValue={setDia} type="number" suffix="mmHg" error={errors.dia} /></div>
      <Field label="Weight" value={weight} setValue={setWeight} type="number" suffix="kg" />
      <Field label="Haemoglobin" value={hb} setValue={setHb} type="number" suffix="g/dL" disabled={notPerformed} error={errors.hb} />
      <label className="check"><input type="checkbox" checked={notPerformed} onChange={(e) => { setNotPerformed(e.target.checked); if (e.target.checked) setHb(""); }} /> Not performed</label>
      <Button type="submit">Save visit</Button>
    </form>
  </section>;
}

function Field({ label, value, setValue, type = "text", suffix, error, disabled }: { label: string; value: string; setValue: (s: string) => void; type?: string; suffix?: string; error?: string; disabled?: boolean }) {
  return <label className="field">{label}<div className="input-wrap"><input type={type} value={value} onChange={(e) => setValue(e.target.value)} disabled={disabled} />{suffix && <span>{suffix}</span>}</div>{error && <small className="error">{error}</small>}</label>;
}

function CreateReferral({ mother, offline, onBack, onSend }: { mother: typeof mothers[number]; offline: boolean; onBack: () => void; onSend: (f: { urgency: string; toFacilityId: string; reason: string }) => void }) {
  const receiving = facilities.filter((f) => ["HC IV", "RRH"].includes(f.level));
  const [urgency, setUrgency] = useState("Urgent"); const [toFacilityId, setTo] = useState(String(receiving[0].id)); const [reason, setReason] = useState("Pre-eclampsia suspected"); const [error, setError] = useState("");
  return <section><Back onClick={onBack} /><div className="page-heading"><p className="eyebrow">Referral · {mother.name}</p><h1>Create referral</h1><p className="muted">Send a clear handover to the receiving team.</p></div>
    <form className="card form-card" onSubmit={(e) => { e.preventDefault(); if (!reason.trim()) return setError("Reason is required."); onSend({ urgency, toFacilityId, reason }); }}>
      <fieldset><legend>Urgency</legend><div className="toggle">
        <button type="button" className={urgency === "Urgent" ? "urgent selected" : ""} role="switch" aria-checked={urgency === "Urgent"} onClick={() => setUrgency("Urgent")}>Urgent</button>
        <button type="button" className={urgency === "Routine" ? "routine selected" : ""} role="switch" aria-checked={urgency === "Routine"} onClick={() => setUrgency("Routine")}>Routine</button>
      </div></fieldset>
      <label>Receiving facility<select value={toFacilityId} onChange={(e) => setTo(e.target.value)}>{receiving.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}</select></label>
      <label>Reason for referral<textarea value={reason} onChange={(e) => setReason(e.target.value)} rows={3} />{error && <small className="error">{error}</small>}</label>
      <div className="helper">{offline ? "You are offline. " : ""}If offline, the referral is queued and sent when you reconnect.</div>
      <Button type="submit">{offline ? "Queue referral" : "Send referral"}</Button>
    </form>
  </section>;
}

const pipeline = ["Created", "Dispatched", "Delivered", "Acknowledged", "Arrived", "Closed"];
function Tracker({ referral, onBack }: { referral: Referral; onBack: () => void }) {
  const mother = mothers.find((m) => m.id === referral.motherId)!; const facility = facilities.find((f) => f.id === referral.toFacilityId)!;
  const activeIndex = referral.status === "Escalating" ? 2 : pipeline.indexOf(referral.status);
  return <section><Back onClick={onBack} /><div className="page-heading"><p className="eyebrow">Live handover</p><h1>Referral status</h1></div>
    {referral.queued && <div className="helper prominent">Queued offline. The referral will send when you reconnect.</div>}
    {referral.status === "Escalating" && <div className="alert"><strong>Not acknowledged in time.</strong><span>Escalating to the next contact.</span></div>}
    <div className="card referral-summary"><div><span className={`tag ${referral.urgency === "Urgent" ? "tag--high" : "tag--low"}`}>{referral.urgency}</span><h2>{mother.name}</h2><p>{facility.name}</p></div><dl><div><dt>Reason</dt><dd>{referral.reason}</dd></div><div><dt>Blood group</dt><dd>{mother.bloodGroup}</dd></div><div><dt>Sent</dt><dd>{referral.sentAt}</dd></div></dl></div>
    <div className="card timeline">{pipeline.slice(0, 5).map((step, i) => <div className={i <= activeIndex ? "complete" : ""} key={step}><span>{i < activeIndex ? "✓" : i + 1}</span><p><strong>{step}</strong><small>{i <= activeIndex ? (i === activeIndex ? "Current status" : "Completed") : "Waiting"}</small></p></div>)}</div>
  </section>;
}

function Incoming({ referrals, visits, onAction, onTrack }: { referrals: Referral[]; visits: Record<number, { bp: string; hb: string }>; onAction: (id: number, s: string) => void; onTrack: (id: number) => void }) {
  const sorted = [...referrals].sort((a, b) => Number(b.urgency === "Urgent") - Number(a.urgency === "Urgent"));
  return <section><div className="page-heading"><p className="eyebrow">Receiving desk</p><h1>Incoming referrals</h1><p className="muted">Urgent handovers appear first.</p></div>
    <div className="referral-list">{sorted.map((r) => {
      const m = mothers.find((x) => x.id === r.motherId)!; const latest = visits[m.id] ?? { bp: m.latestBp, hb: m.latestHb }; const urgent = r.urgency === "Urgent" && !["Acknowledged", "Arrived", "Closed"].includes(r.status);
      const next = ["Delivered", "Escalating"].includes(r.status) ? ["Acknowledge", "Acknowledged"] : r.status === "Acknowledged" ? ["Mark arrived", "Arrived"] : r.status === "Arrived" ? ["Close", "Closed"] : null;
      return <article className={`card referral-card ${urgent ? "urgent-card" : ""}`} key={r.id}>
        {urgent && <div className="urgent-heading">Urgent · awaiting acknowledgement</div>}
        <div className="referral-top"><div><h2>{m.name}</h2><p>{r.reason}</p></div><span className={`tag ${r.urgency === "Urgent" ? "tag--high" : "tag--low"}`}>{r.urgency}</span></div>
        <div className="meta"><span>From <b>{facilities.find((f) => f.id === r.fromFacilityId)?.name}</b></span><span>Status <b>{r.queued ? "Queued" : r.status}</b></span></div>
        <div className="latest"><span>Blood group <b>{m.bloodGroup}</b></span><span>Latest BP <b>{latest.bp}</b></span><span>Haemoglobin <b className={latest.hb === "Not performed" ? "not-performed" : ""}>{latest.hb}</b></span></div>
        <div className="card-actions">{next && <Button onClick={() => onAction(r.id, next[1])}>{next[0]}</Button>}<Button variant="outline" onClick={() => onTrack(r.id)}>Track</Button></div>
      </article>;
    })}</div>
  </section>;
}

function Postnatal({ mother, onBack, onSubmit }: { mother: typeof mothers[number]; onBack: () => void; onSubmit: (entry: { date: string; checks: string[]; moodScore: number; notes: string }) => void }) {
  const [checks, setChecks] = useState<Record<string, boolean>>({}); const [mood, setMood] = useState<Record<string, string>>({}); const [notes, setNotes] = useState(""); const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const contacts = [["Day 1", "Tomorrow"], ["Day 3", "In 3 days"], ["Day 7", "In 1 week"], ["Week 6", "In 6 weeks"]];
  const recovery = ["Wound checked", "Pain relief reviewed", "Passing urine normally", "Bleeding checked"];
  const questions = ["Feeling sad or low?", "Finding it hard to enjoy things?", "Feeling worried or overwhelmed?"];
  const score = Object.values(mood).filter((v) => v === "Yes").length;
  return <section><Back onClick={onBack} /><div className="page-heading"><p className="eyebrow">{mother.name}</p><h1>Daily postnatal log</h1><p className="muted">Record recovery and wellbeing, then send the update to the care team.</p></div>
    <label className="date-field">Log date<input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></label>
    <SectionTitle title="Contacts" /><div className="card contacts">{contacts.map(([name, due], i) => <div key={name}><span>{i + 1}</span><p><strong>{name}</strong><small>Due {due}</small></p></div>)}</div>
    <SectionTitle title="Caesarean recovery" /><div className="card checklist">{recovery.map((item) => <label className="check" key={item}><input type="checkbox" checked={!!checks[item]} onChange={(e) => setChecks({ ...checks, [item]: e.target.checked })} />{item}</label>)}</div>
    <SectionTitle title="Postpartum mood screen" /><div className="card mood"><p className="helper">Placeholder questions for a validated instrument.</p>{questions.map((q) => <fieldset key={q}><legend>{q}</legend><div className="yes-no"><label><input type="radio" name={q} checked={mood[q] === "Yes"} onChange={() => setMood({ ...mood, [q]: "Yes" })} />Yes</label><label><input type="radio" name={q} checked={mood[q] === "No"} onChange={() => setMood({ ...mood, [q]: "No" })} />No</label></div></fieldset>)}{Object.keys(mood).length > 0 && <div className="score">Screening score <strong>{score} / 3</strong></div>}</div>
    <div className="card notes-card"><label>Anything else to share?<textarea rows={5} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Add symptoms, concerns, questions, or other updates" /></label></div>
    <Button className="submit-log" onClick={() => onSubmit({ date, checks: Object.keys(checks).filter((key) => checks[key]), moodScore: score, notes })}>Submit daily log</Button>
  </section>;
}

function SmsPreview({ mother, language, setLanguage, onBack }: { mother: typeof mothers[number]; language: string; setLanguage: (s: string) => void; onBack: () => void }) {
  const [sent, setSent] = useState<number[]>([]);
  const facility = facilities.find((f) => ["HC IV", "RRH"].includes(f.level))!.name; const messages = smsMessages[language as keyof typeof smsMessages].map((text: string) => text.replaceAll("{facility}", facility).replaceAll("{mother}", mother.name).replaceAll("{kin}", mother.kin));
  return <section><Back onClick={onBack} /><div className="page-heading"><p className="eyebrow">{mother.name}</p><h1>SMS preview</h1><p className="muted">Messages that support the referral journey.</p></div>
    <label>Message language<select value={language} onChange={(e) => setLanguage(e.target.value)}><option>English</option><option>Luganda</option><option>Runyankole</option></select></label>
    <div className="phone-preview"><div className="phone-top">Mama Care messages</div>{messages.map((text: string, i: number) => <div className="bubble" key={text}><small>{["Referral sent", "Clinic warned", "Next of kin informed"][i]}</small><p>{text}</p><button onClick={() => setSent((current) => [...current, i])}>{sent.includes(i) ? "Sent" : "Send SMS"}</button></div>)}</div>
    <SectionTitle title="Automatic pregnancy messages" />
    <div className="card schedule-list">{pregnancySmsSchedule.map((item) => <div key={item.id}><span>{item.timing}</span><p><strong>{item.title}</strong><small>{item.message}</small></p><b>Automatic</b></div>)}</div>
    <p className="draft-note">Luganda and Runyankole text is a draft. Verify with a fluent speaker before real use.</p>
  </section>;
}

function Inbox({ feedback, onOpen }: { feedback: { id: number; motherId: number; date: string; checks: string[]; moodScore: number; notes: string }[]; onOpen: (id: number) => void }) {
  return <section><div className="page-heading"><p className="eyebrow">Care team</p><h1>Follow-up inbox</h1><p className="muted">Daily postnatal updates submitted by mothers.</p></div>
    <div className="inbox-list">{feedback.length === 0 ? <div className="card empty">No new follow-up updates.</div> : feedback.map((item) => {
      const mother = mothers.find((m) => m.id === item.motherId)!;
      return <article className="card inbox-card" key={item.id}><div className="card-heading"><div><p className="eyebrow">{item.date}</p><h2>{mother.name}</h2></div><span className="tag tag--low">Mood {item.moodScore}/3</span></div><p><strong>Recovery checks:</strong> {item.checks.length ? item.checks.join(", ") : "None selected"}</p><p><strong>Other update:</strong> {item.notes || "No additional notes"}</p><Button variant="outline" onClick={() => onOpen(mother.id)}>Open profile</Button></article>;
    })}</div>
  </section>;
}

function MotherInbox({ mother, referral, onBack }: { mother: typeof mothers[number]; referral?: Referral; onBack: () => void }) {
  return <section><Back onClick={onBack} /><div className="page-heading"><p className="eyebrow">My care messages</p><h1>Inbox</h1><p className="muted">Updates and reminders from your care team.</p></div>
    <div className="inbox-list">
      {referral && <article className="card inbox-card inbox-card--important"><div className="card-heading"><div><p className="eyebrow">Referral update</p><h2>{referral.status}</h2></div><span className={`tag ${referral.urgency === "Urgent" ? "tag--high" : "tag--low"}`}>{referral.urgency}</span></div><p>Your referral to <strong>{facilities.find((f) => f.id === referral.toFacilityId)?.name}</strong> is {referral.status.toLowerCase()}.</p><p><strong>Reason:</strong> {referral.reason}</p></article>}
      {pregnancySmsSchedule.map((message) => <article className="card inbox-card" key={message.id}><div className="card-heading"><div><p className="eyebrow">{message.timing}</p><h2>{message.title}</h2></div><span className="tag tag--low">Care reminder</span></div><p>{message.message}</p><small>For {mother.name}</small></article>)}
    </div>
  </section>;
}

function NextOfKinView({ mother, referral, sharing, language, standalone, onBack }: { mother: typeof mothers[number]; referral?: Referral; sharing: Record<string, boolean>; language: string; standalone: boolean; onBack: () => void }) {
  const facility = referral ? facilities.find((f) => f.id === referral.toFacilityId) : undefined;
  const reminder = smsMessages[language as keyof typeof smsMessages][2]
    .replaceAll("{facility}", facility?.name ?? "the receiving facility")
    .replaceAll("{mother}", mother.name)
    .replaceAll("{kin}", mother.kin);
  return <section>{!standalone && <Back onClick={onBack} />}<div className="page-heading"><p className="eyebrow">{standalone ? "Next-of-kin access" : "Next-of-kin preview"}</p><h1>Hello, {mother.kin}</h1><p className="muted">Information {mother.name} has chosen to share with you.</p></div>
    {!referral || !sharing.referral ? <div className="card empty">No referral update has been shared.</div> : <div className="card kin-referral">
      <div className="card-heading"><div><p className="eyebrow">Referral update</p><h2>A referral has been made for {mother.name}</h2></div>{sharing.urgency && <span className={`tag ${referral.urgency === "Urgent" ? "tag--high" : "tag--low"}`}>{referral.urgency}</span>}</div>
      {sharing.facility && facility && <div className="kin-facility"><span>Receiving facility</span><strong>{facility.name}</strong><small>{facility.location}</small></div>}
      {sharing.instructions && <div className="kin-instruction"><strong>{referral.urgency === "Urgent" ? "Go now" : "Please prepare to go"}</strong><span>Go with {mother.name} and bring her clinic card.</span></div>}
      {sharing.reminders && <div className="kin-message"><small>{language} message</small><p>{reminder}</p></div>}
    </div>}
    <p className="restricted-note">Clinical and personal health details are not available in this view.</p>
  </section>;
}

function Settings({ language, setLanguage, escalation, setEscalation, offline, setOffline, queued }: { language: string; setLanguage: (s: string) => void; escalation: number; setEscalation: (n: number) => void; offline: boolean; setOffline: (b: boolean) => void; queued: number }) {
  return <section><div className="page-heading"><p className="eyebrow">Preferences</p><h1>Settings</h1><p className="muted">Configure this demo environment.</p></div>
    <div className="card settings-card">
      <label>SMS language<select value={language} onChange={(e) => setLanguage(e.target.value)}><option>English</option><option>Luganda</option><option>Runyankole</option></select></label>
      <label>Escalation timer in seconds<input type="number" min="3" max="600" value={escalation} onChange={(e) => setEscalation(Math.min(600, Math.max(3, Number(e.target.value))))} /><small>Referrals escalate when delivered but not acknowledged.</small></label>
      <label className="setting-toggle"><span><strong>Offline mode</strong><small>Queue new referrals until you reconnect.</small></span><input type="checkbox" checked={offline} onChange={(e) => setOffline(e.target.checked)} /></label>
    </div>
    <div className="sync-card"><span>{offline ? "Offline" : "Online"}</span><div><strong>{queued} referral{queued === 1 ? "" : "s"} queued</strong><small>{offline ? "Will send when you reconnect" : "All referrals are synced"}</small></div></div>
  </section>;
}

export default App;
