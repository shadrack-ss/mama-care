import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState } from "react";
import { api, facilities, type MessageDto, type MotherDto, type ReferralDto } from "./api";
import { AlertBar, useReferralAlerts } from "./components/Alerts";
import { AppBar } from "./components/AppBar";
import { NotYetSentBanner } from "./components/Banners";
import { loadCache, saveCache } from "./lib/storage/cache";
import { Back, Button, Detail, RiskTag, SectionTitle, Stat } from "./components/ui";
import { isOpen as isOpenRef, isUrgent, stateLabel, urgencyLabel } from "./lib/labels";
import { uid } from "./api/ids";
import { uuidv7 } from "uuidv7";
import { ancContactHistory } from "./api/seed";
import { pregnancySmsSchedule, smsMessages } from "./data";
import { AdminConsole } from "./screens/admin/Admin";
import { ChooseFacility, NotificationPrompt } from "./screens/Access";
import { DeliveryRecord } from "./screens/Delivery";
import { FlagDetail } from "./screens/Flag";
import { Home } from "./screens/Home";
import { MothersList, type MotherFilter } from "./screens/Mothers";
import { RegisterMother } from "./screens/Register";
import { AncForm, FlagList } from "./screens/Anc";
import { CreateReferral, ReferralDetail, ReferralsScreen, Tracker } from "./screens/Referrals";
import { Settings } from "./screens/Settings";
import { FamilyApp, type FamilySession } from "./screens/family/Family";
import { Unlock } from "./screens/SignIn";
import { useApp } from "./state/app";
import { loadPendingReferrals, useSync } from "./state/sync";
import { db } from "./lib/storage/db";
import type { TimelineEntryWire } from "@mama-care/shared";
import { Landing } from "./redesign/Landing";
import { MessageComposer } from "./redesign/MessageComposer";
import { OtherFacility, SharedRecordView } from "./redesign/OtherFacility";
import { SetPassphrase } from "./redesign/SetPassphrase";
import { FamilySignInPage, StaffSignIn } from "./redesign/SignInPage";
import { NurseWorkspace } from "./redesign/NurseWorkspace";
import "./redesign/redesign.css";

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
  | "settings"
  | "other"
  | "shared"
  | "admin"
  | "register"
  | "flag"
  | "delivery"
  | "referralDetail";
type Referral = ReferralDto;

const navItems: { label: string; screen: Screen; icon: string }[] = [
  { label: "Home", screen: "home", icon: "⌂" },
  { label: "Mothers", screen: "mothers", icon: "♡" },
  { label: "Referrals", screen: "referrals", icon: "⇄" },
  { label: "Other facility", screen: "other", icon: "⌕" },
  { label: "Settings", screen: "settings", icon: "◎" },
];

function MotherRow({ mother, onClick }: { mother: MotherDto; onClick: () => void }) {
  return <button className="mother-row" onClick={onClick}>
    <span className="avatar">{mother.name.split(" ").map((n) => n[0]).join("")}</span>
    <span className="mother-main"><strong>{mother.name}</strong><small>{mother.village} · ANC {mother.anc}</small></span>
    <RiskTag risk={mother.risk} /><span className="chevron">›</span>
  </button>;
}

function Profile({ mother, visit, role, husband, sharing, referral, timeline, onOpenFlag, onUpdateSharing, onUpdateHusband, onBack, onGo }: { timeline: TimelineEntryWire[]; onOpenFlag: (id: string) => void; mother: MotherDto; visit?: { bp: string; weight: string; hb: string; date: string }; role: string; husband: { name: string; phone: string }; sharing: Record<string, boolean>; referral?: Referral; onUpdateSharing: (key: string, value: boolean) => void; onUpdateHusband: (d: { name: string; phone: string }) => void; onBack: () => void; onGo: (s: Screen) => void }) {
  const [editingHusband, setEditingHusband] = useState(false);
  const [husbandDraft, setHusbandDraft] = useState(husband);
  const [showAllAnc, setShowAllAnc] = useState(false);
  const [selectedAncContact, setSelectedAncContact] = useState<number | null>(null);
  return <section>
    {mother.flags.length > 0 && (
      <div className="flags-card" aria-label="Open flags">
        <strong>Open flags</strong>
        <div className="flag-chips">{mother.flags.map((f) => (
          <button key={f.ruleCode} className={f.kind === "UNRESOLVED" || f.severity !== "HIGH" ? "amber" : "rose"} onClick={() => f.id && onOpenFlag(f.id)}>
            {f.kind === "UNRESOLVED" ? "Hb unresolved" : f.message}</button>))}</div>
        <p>{mother.flags[0]!.kind === "UNRESOLVED" ? `Hb not recorded at contact ${mother.anc}. See rule ${mother.flags[0]!.ruleCode}.` : `${mother.flags[0]!.message}. See rule ${mother.flags[0]!.ruleCode}.`}</p>
      </div>
    )}
    <div className="kin-card"><small>Next of kin</small><strong>{mother.kin}</strong><span>Consent: reminders and referral updates</span></div>
    <h3 className="home-h2">Timeline</h3>
    <div className="tl-card">
      {timeline.length === 0 && <p className="muted">Nothing recorded yet.</p>}
      {timeline.map((t, i) => (
        <div className="tl" key={i}><time>{new Date(t.at).toLocaleDateString("en-GB", { day: "numeric", month: "short" })}</time>
          <i className={`dot dot--${t.kind.toLowerCase()}`} aria-hidden="true" /><span><strong>{t.title}</strong><small>{t.detail}</small></span></div>
      ))}
    </div>
    <div className="profile-actions">
      {role !== "Mother" && <Button onClick={() => onGo("anc")}>New visit</Button>}
      {role !== "Mother" && <Button variant="outline" onClick={() => onGo("create")}>Refer</Button>}
    </div>
    <details className="more"><summary>More details and actions</summary>
    <div className="card detail-grid">
      <Detail label="Age" value={`${mother.age} years`} /><Detail label="Gravida" value={`G${mother.gravida}`} />
      <Detail label="ANC contact" value={`${mother.anc} contacts`} /><Detail label="EDD" value={mother.edd} />
      <Detail label="Village" value={mother.village} /><Detail label="Blood group" value={mother.bloodGroup} />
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
    {referral && <div className="card reason-card"><p className="eyebrow">Latest referral reason</p><h2>{referral.reason}</h2><span>{facilities.find((f) => f.id === referral.toFacilityId)?.name} · {stateLabel(referral)}</span></div>}
    {visit && <div className="card saved-visit"><div><p className="eyebrow">Latest ANC visit · {visit.date}</p><h2>{visit.bp} mmHg</h2></div><div><span>Weight <b>{visit.weight} kg</b></span><span>Haemoglobin <b>{visit.hb}</b></span></div></div>}
    <div className={`action-grid ${role === "Mother" ? "action-grid--mother" : ""}`}>
      <Button variant="soft" onClick={() => onGo("delivery")}>Delivery record</Button>
      <Button variant="soft" onClick={() => onGo("postnatal")}>Postnatal follow-up</Button>
      <Button variant="soft" onClick={() => onGo("sms")}>Preview SMS</Button>
    </div>
  </details>
  </section>;
}

function Postnatal({ mother, onBack, onSubmit }: { mother: MotherDto; onBack: () => void; onSubmit: (entry: { date: string; checks: string[]; moodScore: number; notes: string }) => void }) {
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

function SmsPreview({ mother, messages: log, offline, language, setLanguage, onBack }: { mother: MotherDto; messages: MessageDto[]; offline: boolean; language: string; setLanguage: (s: string) => void; onBack: () => void }) {
  const [sent, setSent] = useState<number[]>([]);
  const facility = facilities.find((f) => ["HC IV", "RRH"].includes(f.level))!.name; const messages = smsMessages[language as keyof typeof smsMessages].map((text: string) => text.replaceAll("{facility}", facility).replaceAll("{mother}", mother.name).replaceAll("{kin}", mother.kin));
  return <section><Back onClick={onBack} /><div className="page-heading"><p className="eyebrow">{mother.name}</p><h1>SMS preview</h1><p className="muted">Messages that support the referral journey.</p></div>
    <label>Message language<select value={language} onChange={(e) => setLanguage(e.target.value)}><option>English</option><option>Luganda</option><option>Runyankole</option></select></label>
    <div className="phone-preview"><div className="phone-top">Mama Care messages</div>{messages.map((text: string, i: number) => <div className="bubble" key={text}><small>{["Referral sent", "Clinic warned", "Next of kin informed"][i]}</small><p>{text}</p><button onClick={() => setSent((current) => [...current, i])}>{sent.includes(i) ? "Sent" : "Send SMS"}</button></div>)}</div>
    <div className="rd"><MessageComposer motherId={mother.id} firstName={mother.name.split(" ")[0]!} /></div>
    <SectionTitle title="Message log" />
    <div className="card schedule-list">{log.length === 0
      ? <p className="empty">{offline ? "Offline: the log loads when you reconnect." : "No messages sent for this mother yet. Create a referral to see alerts and family updates."}</p>
      : log.map((m) => <div key={m.id}><span>{m.channel}</span><p><strong>To {m.to}</strong><small>{m.text}</small>{m.reason && <small>Not sent: {m.reason}</small>}</p><b>{m.status}</b></div>)}</div>
    <SectionTitle title="Automatic pregnancy messages" />
    <div className="card schedule-list">{pregnancySmsSchedule.map((item) => <div key={item.id}><span>{item.timing}</span><p><strong>{item.title}</strong><small>{item.message}</small></p><b>Automatic</b></div>)}</div>
    <p className="draft-note">Luganda and Runyankole text is a draft. Verify with a fluent speaker before real use.</p>
  </section>;
}

function Inbox({ feedback, mothers, onOpen }: { mothers: MotherDto[]; feedback: { id: number; motherId: string; date: string; checks: string[]; moodScore: number; notes: string }[]; onOpen: (id: string) => void }) {
  return <section><div className="page-heading"><p className="eyebrow">Care team</p><h1>Follow-up inbox</h1><p className="muted">Daily postnatal updates submitted by mothers.</p></div>
    <div className="inbox-list">{feedback.length === 0 ? <div className="card empty">No new follow-up updates.</div> : feedback.map((item) => {
      const mother = mothers.find((m) => m.id === item.motherId)!;
      return <article className="card inbox-card" key={item.id}><div className="card-heading"><div><p className="eyebrow">{item.date}</p><h2>{mother.name}</h2></div><span className="tag tag--low">Mood {item.moodScore}/3</span></div><p><strong>Recovery checks:</strong> {item.checks.length ? item.checks.join(", ") : "None selected"}</p><p><strong>Other update:</strong> {item.notes || "No additional notes"}</p><Button variant="outline" onClick={() => onOpen(mother.id)}>Open profile</Button></article>;
    })}</div>
  </section>;
}

function NextOfKinView({ mother, referral, sharing, language, standalone, onBack }: { mother: MotherDto; referral?: Referral; sharing: Record<string, boolean>; language: string; standalone: boolean; onBack: () => void }) {
  const facility = referral ? facilities.find((f) => f.id === referral.toFacilityId) : undefined;
  const reminder = smsMessages[language as keyof typeof smsMessages][2]
    .replaceAll("{facility}", facility?.name ?? "the receiving facility")
    .replaceAll("{mother}", mother.name)
    .replaceAll("{kin}", mother.kin);
  return <section>{!standalone && <Back onClick={onBack} />}<div className="page-heading"><p className="eyebrow">{standalone ? "Next-of-kin access" : "Next-of-kin preview"}</p><h1>Hello, {mother.kin}</h1><p className="muted">Information {mother.name} has chosen to share with you.</p></div>
    {!referral || !sharing.referral ? <div className="card empty">No referral update has been shared.</div> : <div className="card kin-referral">
      <div className="card-heading"><div><p className="eyebrow">Referral update</p><h2>A referral has been made for {mother.name}</h2></div>{sharing.urgency && <span className={`tag ${isUrgent(referral.urgency) ? "tag--high" : "tag--low"}`}>{urgencyLabel(referral.urgency)}</span>}</div>
      {sharing.facility && facility && <div className="kin-facility"><span>Receiving facility</span><strong>{facility.name}</strong><small>{facility.location}</small></div>}
      {sharing.instructions && <div className="kin-instruction"><strong>{isUrgent(referral.urgency) ? "Go now" : "Please prepare to go"}</strong><span>Go with {mother.name} and bring her clinic card.</span></div>}
      {sharing.reminders && <div className="kin-message"><small>{language} message</small><p>{reminder}</p></div>}
    </div>}
    <p className="restricted-note">Clinical and personal health details are not available in this view.</p>
  </section>;
}

const NO_REFERRALS: ReferralDto[] = [];
const NO_MOTHERS: MotherDto[] = [];

function App() {
  // Mother and next-of-kin access is separate from staff sign-in (Figma E1, F1 to F7).
  const [family, setFamily] = useState<FamilySession | null>(null);
  // Before sign-in: the public landing page, then staff or family sign-in (web/redesign).
  const [entry, setEntry] = useState<"landing" | "staff" | "family">("landing");
  const { session, membership, key, locked, offline, signOut, needsFacility, mustChange } = useApp();
  const sync = useSync();
  const qc = useQueryClient();
  const [screen, setScreen] = useState<Screen>("home");
  const [selectedMotherId, setSelectedMotherId] = useState(uid("m", 13));
  const [selectedReferralId, setSelectedReferralId] = useState<string>("");
  const [sharedMotherId, setSharedMotherId] = useState<string>("");
  const [selectedFlagId, setSelectedFlagId] = useState<string>("");
  const [filter, setFilter] = useState<MotherFilter>("all");
  const [searchSeed, setSearchSeed] = useState("");
  const [notifDone, setNotifDone] = useState(true);
  const [language, setLanguage] = useState("English");
  const [feedback, setFeedback] = useState<{ id: number; motherId: string; date: string; checks: string[]; moodScore: number; notes: string }[]>([]);
  const [husbands, setHusbands] = useState<Record<string, { name: string; phone: string }>>({});
  const [kinSharing, setKinSharing] = useState<Record<string, Record<string, boolean>>>({});

  const signedIn = !!session && !!membership;
  const motherQ = useQuery({ queryKey: ["mothers"], queryFn: () => api.listMothers(), enabled: signedIn && !offline, staleTime: 5000 });
  // Server-derived timers: poll every second (stand-in for server-sent events, SDD plan).
  const refQ = useQuery({ queryKey: ["referrals"], queryFn: () => api.listReferrals(), enabled: signedIn && !offline, refetchInterval: 1000 });
  const homeQ = useQuery({ queryKey: ["home"], queryFn: () => api.homeSummary(), enabled: signedIn && !offline && screen === "home", refetchInterval: 5000 });
  const flagQ = useQuery({ queryKey: ["flag", selectedFlagId], queryFn: () => api.getFlag(selectedFlagId), enabled: signedIn && !offline && screen === "flag" && !!selectedFlagId });
  const timelineQ = useQuery({ queryKey: ["timeline", selectedMotherId], queryFn: () => api.timeline(selectedMotherId), enabled: signedIn && !offline && screen === "profile" });
  const pendQ = useQuery({ queryKey: ["pending"], queryFn: () => loadPendingReferrals(key!), enabled: !!key, refetchInterval: 1500 });

  const [cache, setCache] = useState<{ mothers?: MotherDto[]; referrals?: ReferralDto[] }>({});
  // Encrypted cache: lists survive a reload while offline (SDD 5.1).
  useEffect(() => {
    if (!key) return;
    void Promise.all([loadCache<MotherDto[]>(key, "mothers"), loadCache<ReferralDto[]>(key, "referrals")]).then(([m, r]) => setCache({ mothers: m, referrals: r }));
  }, [key]);
  useEffect(() => { if (key && motherQ.data) void saveCache(key, "mothers", motherQ.data); }, [key, motherQ.data]);
  useEffect(() => { if (key && refQ.data) void saveCache(key, "referrals", refQ.data); }, [key, refQ.data]);
  const msgQ = useQuery({ queryKey: ["messages", selectedMotherId], queryFn: () => api.listMessages(selectedMotherId), enabled: signedIn && !offline && screen === "sms", refetchInterval: 2000 });

  const mothers: MotherDto[] = motherQ.data ?? cache.mothers ?? NO_MOTHERS;
  const serverRefs: ReferralDto[] = refQ.data ?? cache.referrals ?? NO_REFERRALS;
  const pending: ReferralDto[] = (pendQ.data ?? []).filter((p) => !serverRefs.some((s) => s.id === p.id))
    .map((p) => { const m = mothers.find((x) => x.id === p.motherId); return m ? { ...p, motherName: m.name, motherAge: m.age } : p; });
  const referrals = useMemo(() => [...pending, ...serverRefs], [pending, serverRefs]);

  const role = membership?.role ?? "NURSING";
  // The receiving desk works from incoming referrals, so it opens there once after signing in.
  const landed = useRef<string | null>(null);
  useEffect(() => {
    if (!signedIn || !session || landed.current === session.user.id) return;
    landed.current = session.user.id;
    if (role === "CLINICAL") setScreen("referrals");
  }, [signedIn, session, role]);
  const facilityId = membership?.facilityId ?? "";
  const alerts = useReferralAlerts(serverRefs, facilityId, signedIn && role !== "ADMIN");
  const selectedMother = mothers.find((m) => m.id === selectedMotherId) ?? mothers[0];
  const openCount = serverRefs.filter((r) => r.nextDueAt !== null).length;
  const urgentCount = serverRefs.filter((r) => isUrgent(r.urgency) && r.nextDueAt !== null && r.toFacilityId === facilityId).length;

  useEffect(() => { setScreen("home"); }, [session?.user.id, role, membership?.facilityId]);
  // Offer referral alerts once to staff who receive referrals (Figma E6).
  useEffect(() => {
    if (!signedIn || role === "NURSING" || typeof Notification === "undefined" || Notification.permission !== "default") return;
    void db.meta.get("notifPromptDone").then((r) => setNotifDone(!!r));
  }, [signedIn, role]);

  const nav = useMemo(() => role === "ADMIN"
    ? [{ label: "Dashboard", screen: "admin" as Screen, icon: "▦" }, { label: "Referrals", screen: "referrals" as Screen, icon: "⇄" }, { label: "Settings", screen: "settings" as Screen, icon: "⚙" }]
    : navItems, [role]);

  function openMother(id: string) { setSelectedMotherId(id); setScreen("profile"); }

  if (family) return <FamilyApp session={family} onSignOut={() => setFamily(null)} />;
  if (!signedIn) {
    if (entry === "landing") return <Landing onStaff={() => setEntry("staff")} onFamily={() => setEntry("family")} />;
    return entry === "family"
      ? <FamilySignInPage onSignedIn={setFamily} onStaff={() => setEntry("staff")} onHome={() => setEntry("landing")} />
      : <StaffSignIn onFamily={() => setEntry("family")} onHome={() => setEntry("landing")} />;
  }
  if (mustChange) return <SetPassphrase />; // a temporary passphrase opens only this step (the server enforces it too)
  if (locked || !key) return <div className="app"><main className="main main--signin"><Unlock /></main></div>;
  if (needsFacility) return <div className="app"><main className="main main--signin"><ChooseFacility /></main></div>;
  if (!notifDone) return <div className="app"><main className="main main--signin"><NotificationPrompt onDone={() => { void db.meta.put({ key: "notifPromptDone", value: true }); setNotifDone(true); }} /></main></div>;
  if (role === "ADMIN") return <AdminConsole />;
  // Redesigned nurse workspace (web/redesign). The receiving desk keeps the screens below for now.
  if (role === "NURSING") {
    return <NurseWorkspace session={session} membership={membership} mothers={mothers} referrals={referrals} pending={pending}
      summary={homeQ.data} offline={offline} sync={sync} onSignOut={signOut} />;
  }
  const roleLabel = role === "CLINICAL" ? "Receiving clinician" : "Clinician";
  const first = session.user.name.replace(/^(Dr|Sr)\.\s*/, "").split(" ")[0];
  const hour = new Date().getHours();
  const greet = hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening";
  const barMeta: { title: string; subtitle?: string; back?: Screen; brand?: boolean } = ({
    home: { title: `${greet}, ${first}`, subtitle: `${membership.facilityName} · ${roleLabel}`, brand: true },
    mothers: { title: "Mothers", subtitle: `${membership.facilityName} · ${mothers.length} mothers`, brand: true },
    referrals: { title: role === "CLINICAL" ? "Incoming referrals" : "Referrals", subtitle: `${membership.facilityName} · ${roleLabel}` },
    settings: { title: "Sync centre", subtitle: `${membership.facilityName} · ${roleLabel}` },
    inbox: { title: "Follow-up inbox", subtitle: membership.facilityName },
    profile: { title: selectedMother?.name ?? "Mother", subtitle: selectedMother ? `${selectedMother.age} y · G${selectedMother.gravida} · EDD ${selectedMother.edd} · ${selectedMother.village}` : undefined, back: "mothers" },
    anc: { title: "ANC visit", back: "profile" }, create: { title: "New referral", back: "profile" }, tracker: { title: "Referral status", back: "referrals" },
    other: { title: "Records from another facility", subtitle: membership.facilityName }, shared: { title: "Shared record", subtitle: membership.facilityName, back: "other" },
    referralDetail: { title: "Referral detail", subtitle: `${membership.facilityName} · ${roleLabel}`, back: "referrals" },
    flag: { title: "Flag detail", back: "profile" }, delivery: { title: "Delivery record", back: "profile" }, register: { title: "Register mother", back: "mothers" },
    postnatal: { title: "Postnatal follow-up", back: "profile" }, sms: { title: "Message log", back: "profile" }, kin: { title: "Next of kin", back: "profile" },
    signin: { title: "Mama Care" }, admin: { title: "Admin" },
  } as const)[screen];
  // Only the very first load waits. A facility with no mothers of its own (a receiving hospital) is a normal state, not a loading one.
  if (!selectedMother && motherQ.isPending && !offline && !cache.mothers) return <div className="app"><main className="main"><p className="muted">Loading…</p></main></div>;

  return (
    <div className="app app--staff">
      <div className="shell-body">
      <NotYetSentBanner pending={pending} />
      {screen !== "referrals" && screen !== "referralDetail" && <AlertBar alerts={alerts} onOpen={() => setScreen("referrals")} />}
      <AppBar {...barMeta} offline={offline} unsent={pending.length} onSignOut={signOut} onBack={barMeta.back ? () => setScreen(barMeta.back!) : undefined} />

      <main className={`main main--${screen}`}>
        {screen === "home" && (
          <Home summary={homeQ.data} unsent={pending.length} name={session.user.name.replace(/^(Dr|Sr)\.\s*/, "").split(" ")[0]!} facility={membership.facilityName}
            role={role === "CLINICAL" ? "Receiving clinician" : "Clinician"} offline={offline}
            onRegister={() => setScreen("register")} onOpenMother={openMother}
            onOpenReferral={() => { const r = referrals.find((x) => x.fromFacilityId === facilityId && isOpenRef(x)); if (r) { setSelectedReferralId(r.id); setScreen("tracker"); } }}
            onFilter={(f) => { setFilter(f); setSearchSeed(""); setScreen("mothers"); }} onSearch={(q) => { setFilter("all"); setSearchSeed(q); setScreen("mothers"); }} />
        )}

        {screen === "mothers" && <MothersList key={`${filter}|${searchSeed}`} initial={filter} initialQuery={searchSeed} mothers={mothers} unsentMotherIds={new Set(pending.map((p) => p.motherId))} onOpen={openMother} onRegister={() => setScreen("register")} />}
        {screen === "flag" && flagQ.data && (
          <FlagDetail flag={flagQ.data} offline={offline} onBack={() => setScreen("profile")}
            onAcknowledge={async () => { await sync.acknowledgeFlag(flagQ.data!.id); await qc.invalidateQueries(); }}
            onRecordHb={async (value) => { await sync.recordObservation(flagQ.data!.motherId, { id: uuidv7(), idemKey: uuidv7(), code: "HB", value, unit: "g/dL", clientTime: new Date().toISOString() }); await qc.invalidateQueries(); setScreen("profile"); }}
            onReferral={() => setScreen("create")} />
        )}
        {selectedMother && screen === "delivery" && <DeliveryRecord mother={selectedMother} defaultPlace={membership.facilityName} onBack={() => setScreen("profile")} onSave={(req) => sync.recordDelivery(selectedMother.id, req)} />}
        {screen === "register" && <RegisterMother offline={offline} onBack={() => setScreen("mothers")} onSubmit={(req) => sync.registerMother(req)} onOpenExisting={(id) => openMother(id)} />}
        {selectedMother && screen === "profile" && (
          <Profile mother={selectedMother} visit={selectedMother.visit} role="Clinician"
            husband={husbands[selectedMother.id] ?? { name: selectedMother.kin, phone: selectedMother.phone }}
            sharing={kinSharing[selectedMother.id] ?? { referral: true, facility: true, urgency: true, instructions: true, reminders: true }}
            referral={referrals.find((r) => r.motherId === selectedMother.id)} timeline={timelineQ.data ?? []}
            onOpenFlag={(id) => { setSelectedFlagId(id); setScreen("flag"); }}
            onUpdateSharing={(k, v) => setKinSharing((c) => ({ ...c, [selectedMother.id]: { referral: true, facility: true, urgency: true, instructions: true, reminders: true, ...c[selectedMother.id], [k]: v } }))}
            onUpdateHusband={(d) => setHusbands((c) => ({ ...c, [selectedMother.id]: d }))}
            onBack={() => setScreen("mothers")} onGo={setScreen} />
        )}
        {selectedMother && screen === "anc" && (
          <AncForm mother={selectedMother} onBack={() => setScreen("profile")} onReferral={() => setScreen("create")}
            onSave={(observations) => sync.saveVisit(selectedMother.id, observations)} />
        )}
        {selectedMother && screen === "create" && (
          <CreateReferral mother={selectedMother} fromFacilityId={facilityId} offline={offline}
            onSend={async (form) => {
              const id = await sync.createReferral({ motherId: selectedMother.id, fromFacilityId: facilityId, toFacilityId: form.toFacilityId, reason: form.reason, urgency: form.urgency });
              setSelectedReferralId(id);
              setScreen("tracker");
            }} />
        )}
        {screen === "tracker" && (() => {
          const r = referrals.find((x) => x.id === selectedReferralId) ?? referrals[0];
          return r ? <Tracker referral={r} offline={offline} onRetry={() => void sync.syncNow()} /> : <p className="muted">No referral selected.</p>;
        })()}
        {screen === "referrals" && (
          <ReferralsScreen referrals={referrals} facilityId={facilityId}
            onOpen={(id) => { setSelectedReferralId(id); setScreen("referralDetail"); }}
            onTrack={(id) => { setSelectedReferralId(id); setScreen("tracker"); }}
            onAction={async (a) => {
              if (a.type === "arrive") await sync.arrive(a.id);
              else await sync.close(a.id, { outcome: "CLOSED", result: a.reason ?? "Closed" });
            }} />
        )}
        {screen === "referralDetail" && selectedReferralId && (
          <ReferralDetail id={selectedReferralId} onAcknowledge={async () => { await sync.acknowledge(selectedReferralId); await qc.invalidateQueries(); setScreen("referrals"); }} />
        )}
        {selectedMother && screen === "postnatal" && <Postnatal mother={selectedMother} onBack={() => setScreen("profile")} onSubmit={(entry) => { setFeedback((c) => [{ ...entry, id: Date.now(), motherId: selectedMother.id }, ...c]); setScreen("profile"); }} />}
        {selectedMother && screen === "sms" && <SmsPreview mother={selectedMother} messages={msgQ.data ?? []} offline={offline} language={language} setLanguage={setLanguage} onBack={() => setScreen("profile")} />}
        {screen === "inbox" && <Inbox feedback={feedback} mothers={mothers} onOpen={(id) => openMother(id)} />}
        {selectedMother && screen === "kin" && <NextOfKinView mother={selectedMother} referral={referrals.find((r) => r.motherId === selectedMother.id)} sharing={kinSharing[selectedMother.id] ?? { referral: true, facility: true, urgency: true, instructions: true, reminders: true }} language={language} standalone={false} onBack={() => setScreen("profile")} />}
        {screen === "other" && <div className="rd"><OtherFacility facilityId={facilityId} onOpen={(id) => { setSharedMotherId(id); setScreen("shared"); }} /></div>}
        {screen === "shared" && sharedMotherId && <div className="rd"><SharedRecordView motherId={sharedMotherId} onBack={() => setScreen("other")} /></div>}
        {screen === "settings" && <Settings language={language} setLanguage={setLanguage} pendingCount={pending.length} onSyncNow={() => void sync.syncNow()} onInbox={() => setScreen("inbox")} inboxCount={feedback.length} onSignOut={signOut} nameOf={(id) => mothers.find((m) => m.id === id)?.name ?? "Mother"} />}
      </main>
      </div>

      <nav className="bottom-nav" aria-label="Main navigation">
        <div className="nav-brand" aria-hidden="true"><strong>Mama Care</strong><small>{membership.facilityName}</small></div>
        {nav.map((item) => <button key={item.screen} className={screen === item.screen || (item.screen === "other" && screen === "shared") ? "active" : ""} onClick={() => setScreen(item.screen)}>
          <span aria-hidden="true">{item.icon}</span>{item.label}
        </button>)}
        <div className="nav-user">
          <strong>{session.user.name}</strong>
          <small>{roleLabel} · {membership.facilityName}</small>
          <button type="button" onClick={signOut}>Sign out</button>
        </div>
      </nav>
    </div>
  );
}

export default App;
