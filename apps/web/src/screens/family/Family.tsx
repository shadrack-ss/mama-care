import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { uuidv7 } from "uuidv7";
import { api, type FamilyViewWire } from "../../api";
import { AppBar } from "../../components/AppBar";
import { Button } from "../../components/ui";
import { Community } from "../../community/Community";
import { RecordAccessCard } from "./RecordAccess";

export interface FamilySession { role: "MOTHER" | "KIN"; viewerName: string }

/** Shown until the server lists everyone (and if it lists no one, as a real server does). */
const DEMO_FAMILY = [
  { phone: "+256 700 000 013", name: "Nakato Harriet", role: "MOTHER", relation: "Mother · Bukoto" },
  { phone: "+256 780 000 013", name: "Moses Nakato", role: "KIN", relation: "Next of kin of Nakato Harriet" },
] as const;
const SHOW = 6;

/** Family access sign-in (Figma E1): a phone number and an SMS code, no passphrase. */
export function FamilySignIn({ onSignedIn, onStaff }: { onSignedIn: (s: FamilySession) => void; onStaff: () => void }) {
  const [phone, setPhone] = useState("");
  const [code, setCode] = useState("");
  const [sent, setSent] = useState<{ demoCode?: string } | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [who, setWho] = useState("");
  const [showAll, setShowAll] = useState(false);
  const accountsQ = useQuery({ queryKey: ["family-demo-accounts"], queryFn: () => api.familyDemoAccounts(), staleTime: 60_000, retry: false });
  const accounts = accountsQ.data?.length ? accountsQ.data : DEMO_FAMILY;
  const needle = who.trim().toLowerCase();
  const nd = needle.replace(/\D/g, "").replace(/^0/, ""); // "0780 000 013" finds +256 780 000 013
  const found = accounts.filter((a) => !needle || `${a.name} ${a.relation} ${a.phone}`.toLowerCase().includes(needle) || (nd.length >= 3 && a.phone.replace(/\D/g, "").includes(nd)));
  const listed = showAll || needle ? found : found.slice(0, SHOW);

  async function request(p: string) {
    setError(""); setBusy(true);
    try { const r = await api.familyRequestCode({ phone: p }); setSent({ demoCode: r.demoCode }); return r; }
    catch (e) { setError((e as Error).message); return null; }
    finally { setBusy(false); }
  }
  async function verify(p: string, c: string) {
    setError(""); setBusy(true);
    try { const v = await api.familyVerify({ phone: p, code: c }); onSignedIn({ role: v.role, viewerName: v.viewerName }); }
    catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  }
  /** Demo: request and verify in one tap (no SMS gateway in the prototype). */
  async function demo(p: string) {
    setPhone(p);
    const r = await request(p);
    if (r?.demoCode) await verify(p, r.demoCode);
  }

  return (
    <section className="fam-signin">
      <img src="/logo-mark.svg" width={111} height={120} alt="MamaCare" className="signin-logo" />
      <h1 className="signin-title" style={{ color: "#6b0f33" }}>MamaCare</h1>
      <p className="signin-sub">Family access</p>
      <div className="signin-card">
        {!sent ? (
          <form onSubmit={(e) => { e.preventDefault(); void request(phone); }}>
            <label>Phone number
              <input type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="+256 7•• ••• •••" autoComplete="tel" required />
            </label>
            {error && <p role="alert" className="error">{error}</p>}
            <Button type="submit" disabled={busy}>Send code</Button>
            <p className="hint" style={{ textAlign: "left" }}>We send a 6-digit code by SMS. No passphrase to remember.</p>
          </form>
        ) : (
          <form onSubmit={(e) => { e.preventDefault(); void verify(phone, code); }}>
            <p className="muted" style={{ margin: "0 0 10px" }}>We sent a 6-digit code to {phone}.</p>
            {sent.demoCode && <div className="sms-bubble" aria-label="Demo SMS"><small>Demo SMS · no gateway in the prototype</small><p>MamaCare: your code is <b>{sent.demoCode}</b></p></div>}
            <label>6-digit code
              <input inputMode="numeric" pattern="[0-9]{6}" maxLength={6} value={code} onChange={(e) => setCode(e.target.value)} autoFocus required />
            </label>
            {error && <p role="alert" className="error">{error}</p>}
            <Button type="submit" disabled={busy || code.length !== 6}>Sign in</Button>
            <button type="button" className="demo-toggle" onClick={() => { setSent(null); setCode(""); }}>Use a different number</button>
          </form>
        )}
      </div>
      <p className="note note--blue">You can only see your own pregnancy, or the mother you were named next of kin for. Staff sign in on the staff screen.</p>
      <button type="button" className="demo-toggle" onClick={onStaff}>Staff sign in</button>
      <div className="demo-accounts">
        <strong>Tap to sign in · {accounts.length} demo accounts</strong>
        {accounts.length > SHOW && (
          <input type="search" value={who} onChange={(e) => setWho(e.target.value)} placeholder="Find a mother or next of kin" aria-label="Find a demo account" autoComplete="off" style={{ margin: "6px 0 8px" }} />
        )}
        {listed.map((a) => (
          <button key={`${a.role}-${a.phone}`} type="button" className="demo-tap" disabled={busy} onClick={() => void demo(a.phone)}>
            <span><b>{a.name} <em className={`who who--${a.role.toLowerCase()}`}>{a.role === "MOTHER" ? "Mother" : "Next of kin"}</em></b><small>{a.relation} · {a.phone}</small></span><i>Tap</i>
          </button>
        ))}
        {needle && found.length === 0 && <p className="hint">No one matches.</p>}
        {!needle && !showAll && found.length > SHOW && (
          <button type="button" className="demo-toggle" onClick={() => setShowAll(true)}>Show all {found.length}</button>
        )}
      </div>
    </section>
  );
}

type Screen = "home" | "visits" | "messages" | "community" | "referral" | "help" | "checkin" | "privacy" | "preview";
const when = (iso: string, opts: Intl.DateTimeFormatOptions) => new Date(iso).toLocaleString("en-GB", opts);
const hhmm = (iso: string) => when(iso, { hour: "2-digit", minute: "2-digit" });

/** The mother's app (Figma F1 to F7) and the restricted next-of-kin view. */
export function FamilyApp({ session, onSignOut }: { session: FamilySession; onSignOut: () => void }) {
  const qc = useQueryClient();
  const [screen, setScreen] = useState<Screen>("home");
  const q = useQuery({ queryKey: ["family"], queryFn: () => api.familyMe(), refetchInterval: 3000 });
  const v = q.data;
  const mother = session.role === "MOTHER";
  const noticeQ = useQuery({ queryKey: ["community", "me"], queryFn: () => api.communityMe(), refetchInterval: 20_000, enabled: mother });
  const unread = noticeQ.data?.unreadNotices ?? 0;
  if (!v) return <div className="fam-theme"><div className="app"><main className="main"><div className="fam-skeleton" aria-label="Loading"><i /><i /><i /></div></main></div></div>;

  const kin = v.kinName ?? "your next of kin";
  const meta: Record<Screen, { title: string; subtitle?: string; back?: Screen; brand?: boolean }> = {
    home: mother
      ? { title: `Hello, ${session.viewerName}`, subtitle: v.mother.weeks ? `Week ${v.mother.weeks} of pregnancy · due ${when(`${v.mother.edd}T00:00:00Z`, { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" })}` : v.mother.edd ? `Due ${when(`${v.mother.edd}T00:00:00Z`, { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" })}` : undefined, brand: true }
      : { title: `Hello, ${session.viewerName}`, subtitle: `Information ${v.mother.name} has chosen to share with you`, brand: true },
    visits: { title: "My visits", subtitle: "Your clinic visits in plain words", back: "home" },
    messages: { title: mother ? "My messages" : "Messages", subtitle: mother ? "Updates and reminders from your care team" : `Updates ${v.mother.name} has shared`, brand: true },
    community: { title: "Community", subtitle: mother ? "Ask, and hear from other mothers and nurses" : "What mothers share. You can read along.", brand: true },
    referral: { title: "My referral", subtitle: v.referral?.facility, back: "home" },
    help: { title: "Get help now", subtitle: "Go to the clinic at once if you have any of these", back: "home" },
    checkin: { title: "Daily check-in", subtitle: "After delivery · tell your care team how you are", brand: true },
    privacy: { title: "Privacy", subtitle: `You decide what ${kin} can see`, brand: true },
    preview: { title: `What ${kin} sees`, subtitle: "A preview. Nothing is sent.", back: "privacy" },
  };
  const m = meta[screen];
  const tabs: [Screen, string, string][] = mother
    ? [["home", "Home", "⌂"], ["messages", "Messages", "✉"], ["community", "Community", "☺"], ["checkin", "Check-in", "✎"], ["privacy", "Privacy", "◎"]]
    : [["home", "Home", "⌂"], ["messages", "Messages", "✉"], ["community", "Community", "☺"]];
  const tabOf = (s: Screen): Screen => (s === "visits" || s === "referral" || s === "help" ? "home" : s === "preview" ? "privacy" : s);

  return (
    <div className="fam-theme"><div className="app">
      <AppBar title={m.title} subtitle={m.subtitle} brand={m.brand} offline={false} unsent={0} onBack={m.back ? () => setScreen(m.back!) : undefined} />
      <main className="main">
        {screen === "home" && (mother ? <MotherHome v={v} go={setScreen} /> : <KinHome v={v} go={setScreen} onSignOut={onSignOut} />)}
        {screen === "visits" && <Visits v={v} />}
        {screen === "messages" && <Messages v={v} />}
        {screen === "community" && <Community />}
        {screen === "referral" && <MyReferral v={v} />}
        {screen === "help" && <Help v={v} kin={kin} />}
        {screen === "checkin" && <CheckIn v={v} onSent={() => void qc.invalidateQueries({ queryKey: ["family"] })} />}
        {screen === "privacy" && <Privacy v={v} kin={kin} onPreview={() => setScreen("preview")} onSignOut={onSignOut} />}
        {screen === "preview" && <KinCard v={v} />}
      </main>
      <nav className="bottom-nav" aria-label="Main navigation" style={{ gridTemplateColumns: `repeat(${tabs.length}, 1fr)` }}>
        {tabs.map(([s, label, icon]) => (
          <button key={s} className={tabOf(screen) === s ? "active" : ""} onClick={() => setScreen(s)}><span aria-hidden="true">{icon}</span>{label}{s === "community" && unread > 0 && <b className="fam-dot" aria-label={`${unread} new replies`}>{unread}</b>}</button>
        ))}
      </nav>
    </div></div>
  );
}

function MotherHome({ v, go }: { v: FamilyViewWire; go: (s: Screen) => void }) {
  const weeks = v.mother.weeks ?? 0;
  const r = v.referral;
  const open = r && ["DISPATCHED", "DELIVERED", "ESCALATING", "ACKNOWLEDGED", "ARRIVED"].includes(r.state);
  return (
    <>
      {v.mother.weeks !== null && (
        <div className="fcard"><small className="cap">Your pregnancy</small>
          <div className="prog" role="img" aria-label={`${weeks} of 40 weeks`}><i style={{ width: `${Math.min(100, (weeks / 40) * 100)}%` }} /></div>
          <span className="muted">{weeks} of 40 weeks</span></div>
      )}
      {open && (
        <button className="fcard referred" onClick={() => go("referral")}>
          <small className="cap">You have been referred</small>
          <strong>Please go to {r!.facility} now</strong>
          <span className="link">See what to bring and who to call ›</span>
        </button>
      )}
      {v.nextContact && (
        <div className="fcard"><small className="cap">Next clinic visit</small>
          <strong className="big">{when(v.nextContact.at, { weekday: "short", day: "numeric", month: "short", year: "numeric" })}, {hhmm(v.nextContact.at)}</strong>
          <span className="muted">{v.nextContact.facility} · {v.nextContact.label}</span></div>
      )}
      <div className="duo"><button className="soft-btn" onClick={() => go("visits")}>My visits</button><button className="soft-btn" onClick={() => go("messages")}>My messages</button></div>
      <button className="help-btn" onClick={() => go("help")}>Get help now</button>
    </>
  );
}

function Visits({ v }: { v: FamilyViewWire }) {
  const rows = [...v.contacts].sort((a, b) => b.n - a.n);
  // The latest visit opens by itself; tap any visit to see everything that was measured.
  const [open, setOpen] = useState<number | null>(rows[0]?.n ?? null);
  return (
    <>
      {rows.length === 0 && <p className="muted">No visits yet.</p>}
      {rows.map((c) => {
        const bp = c.bp ? (c.bp.systolic >= 140 || c.bp.diastolic >= 90 ? "Raised. Your clinic will review it." : "Normal") : "Not checked";
        const hb = !c.hb || c.hb.status !== "RECORDED" ? "Not checked yet. Your clinic will check it." : c.note ?? (c.hb.value! >= 11 ? "Normal" : "Low");
        return (
          <article className="fcard visit" key={c.n}>
            <button type="button" className="visit__head" aria-expanded={open === c.n} onClick={() => setOpen(open === c.n ? null : c.n)}>
              <strong>{when(c.at, { day: "numeric", month: "short", year: "numeric" })} · Contact {c.n}</strong>
              <span className={`tag ${c.followUp ? "tag--medium" : "tag--ok"}`}>{c.followUp ? "Follow-up needed" : "Done"}</span>
              <span className="visit__chev" aria-hidden="true">{open === c.n ? "▲" : "▼"}</span>
            </button>
            {open !== c.n && <small className="muted">Tap to see everything from this visit</small>}
            {open === c.n && (
              <>
                <dl>
                  {c.details && c.details.length > 0
                    ? c.details.map((d) => <div key={d.label}><dt>{d.label}</dt><dd>{d.value}</dd></div>)
                    : <>
                        <div><dt>Blood pressure</dt><dd>{bp}</dd></div>
                        {c.weightKg !== null && <div><dt>Weight</dt><dd>{c.weightKg} kg</dd></div>}
                        <div><dt>Blood count</dt><dd>{hb}</dd></div>
                      </>}
                </dl>
                {c.note && <p className="visit__note"><b>From your clinic:</b> {c.note}</p>}
                {c.followUp && <p className="visit__note">Something still needs checking. Your clinic will tell you at your next visit.</p>}
              </>
            )}
          </article>
        );
      })}
      <p className="note note--blue">Only you and your clinic see these results. Your next of kin never sees them.</p>
    </>
  );
}

function Messages({ v }: { v: FamilyViewWire }) {
  return (
    <>
      {v.messages.length === 0 && <p className="muted">No messages yet.</p>}
      {v.messages.map((m) => m.kind === "REFERRAL" ? (
        <article className={`fcard ${m.urgent ? "referred" : ""}`} key={m.id}>
          <div className="vhead"><small className="cap">Referral update</small>{m.urgent && <small className="cap">Urgent</small>}</div>
          <strong className="big">{m.title}</strong><p>{m.text}</p>
        </article>
      ) : (
        <article className="fcard" key={m.id}>
          <div className="vhead"><small className="cap">{when(m.at, { day: "numeric", month: "short" })} · {hhmm(m.at)}</small>{m.urgent ? <span className="tag tag--high">Please come</span> : <span className="tag tag--low">{m.kind === "CLINIC" ? "From your clinic" : "Care reminder"}</span>}</div>
          <strong>{m.title}</strong><p>{m.text}</p>
        </article>
      ))}
    </>
  );
}

function MyReferral({ v }: { v: FamilyViewWire }) {
  const r = v.referral;
  if (!r) return <p className="muted">You have no referral right now.</p>;
  const t = r.times;
  const steps: [string, string | null][] = [
    [`Sent from ${v.clinic?.name ?? "your clinic"}`, t ? hhmm(t.sentAt) : null],
    [`Received by ${r.facility}`, t?.receivedAt ? hhmm(t.receivedAt) : null],
    ["They are expecting you", t?.expectedAt ? hhmm(t.expectedAt) : null],
    ["You arrive", t?.arrivedAt ? hhmm(t.arrivedAt) : null],
  ];
  const firstPending = steps.findIndex(([, time]) => !time);
  return (
    <>
      <div className="fcard"><div className="vhead"><small className="cap">Where things stand</small>{r.urgency && <span className={`tag ${r.urgency === "ROUTINE" ? "tag--low" : "tag--high"}`}>{r.urgency === "ROUTINE" ? "Routine" : "Urgent"}</span>}</div>
        {steps.map(([label, time], i) => (
          <div className={`rstep ${time ? "done" : ""}`} key={label}><span>{time ? "✓" : ""}</span><b>{label}</b><small>{time ?? (i === firstPending ? "" : "")}</small></div>
        ))}
      </div>
      {r.instructions && <div className="note note--amber"><strong>Go now</strong><p>{r.instructions}</p></div>}
      {r.plainReason && <div className="fcard"><small className="cap">Why you were referred</small><p style={{ margin: "4px 0 0", fontSize: 15 }}>{r.plainReason}</p></div>}
      <div className="sticky-cta" style={{ display: "grid", gap: 10 }}>
        <Button onClick={() => (r.facilityPhone ? (window.location.href = `tel:${r.facilityPhone}`) : alert("The clinic's phone number is not set in the demo."))}>Call {r.facility}</Button>
        <Button variant="outline" onClick={() => window.open(`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${r.facility ?? ""} Uganda`)}`, "_blank", "noopener")}>Show directions</Button>
      </div>
    </>
  );
}

const DANGER = ["Heavy bleeding", "Severe headache with blurred vision", "Fits or fainting", "Baby moving much less than usual", "Fever or severe belly pain", "Water breaks early"];

function Help({ v, kin }: { v: FamilyViewWire; kin: string }) {
  const [told, setTold] = useState<string[] | null>(null);
  const help = useMutation({
    mutationFn: () => api.familyHelp({ id: uuidv7(), idemKey: uuidv7(), clientTime: new Date().toISOString() }),
    onSuccess: (r) => setTold(r.told),
  });
  return (
    <>
      <div className="fcard dangers">{DANGER.map((d) => <p key={d}><i />{d}</p>)}</div>
      <p className="note note--amber">If you cannot reach the clinic, go to the nearest health centre. Ask someone to go with you.</p>
      {told && <p className="note note--blue" role="status">We have told {told.join(" and ")}. Go to the clinic now if you can.</p>}
      <div className="sticky-cta" style={{ display: "grid", gap: 10 }}>
        <button className="help-btn" onClick={() => alert("The clinic's phone number is not set in the demo.")}>Call {v.clinic?.name ?? "my clinic"}</button>
        <Button variant="outline" disabled={help.isPending} onClick={() => help.mutate()}>Tell {kin} I need help</Button>
      </div>
    </>
  );
}

const RECOVERY = ["Wound checked", "Pain relief reviewed", "Passing urine normally", "Bleeding checked"];
// Placeholder questions: the validated instrument is not confirmed yet (SRS C7, D3).
const MOOD = ["Feeling sad or low?", "Finding it hard to enjoy things?", "Feeling worried or overwhelmed?"];

function CheckIn({ onSent }: { v: FamilyViewWire; onSent: () => void }) {
  const [rec, setRec] = useState<string[]>([]);
  const [mood, setMood] = useState<Record<string, "YES" | "NO">>({});
  const [note, setNote] = useState("");
  const [result, setResult] = useState<{ seekCareNow: boolean } | null>(null);
  const send = useMutation({
    mutationFn: () => api.familyReport({
      id: uuidv7(), idemKey: uuidv7(), kind: note.trim() ? "SYMPTOM" : "MOOD", recovery: rec,
      answers: MOOD.filter((q) => mood[q]).map((q) => ({ question: q, answer: mood[q]! })),
      symptoms: note.trim() ? [note.trim()] : [], note: note.trim() || undefined, clientTime: new Date().toISOString(),
    }),
    onSuccess: (r) => { setResult(r); onSent(); },
  });
  if (result) {
    return (
      <>
        <p className={`note ${result.seekCareNow ? "note--rose" : "note--blue"}`} role="status">
          {result.seekCareNow ? "Thank you. Please go to the clinic now. Do not wait for a reply." : "Sent to your clinic. Thank you."}
        </p>
        <Button variant="outline" className="w-full" onClick={() => { setResult(null); setRec([]); setMood({}); setNote(""); }}>New check-in</Button>
      </>
    );
  }
  return (
    <>
      <div className="fcard"><strong>My recovery today</strong>
        {RECOVERY.map((r) => (
          <label className="check" key={r}><input type="checkbox" checked={rec.includes(r)} onChange={(e) => setRec(e.target.checked ? [...rec, r] : rec.filter((x) => x !== r))} />{r}</label>
        ))}
      </div>
      <div className="fcard"><strong>How are you feeling?</strong>
        {MOOD.map((q) => (
          <div className="yn" key={q}><span>{q}</span>
            <div><button className={mood[q] === "YES" ? "on" : ""} onClick={() => setMood((m) => ({ ...m, [q]: "YES" }))}>Yes</button><button className={mood[q] === "NO" ? "on" : ""} onClick={() => setMood((m) => ({ ...m, [q]: "NO" }))}>No</button></div></div>
        ))}
      </div>
      <div className="fcard"><label className="lbl" style={{ margin: 0 }}>Anything else to share?
        <textarea rows={3} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Add symptoms or questions" /></label></div>
      <p className="note note--blue">If you feel unsafe or want to harm yourself, tell someone now and call your clinic.</p>
      <Button className="w-full" disabled={send.isPending} onClick={() => send.mutate()}>Send to my clinic</Button>
    </>
  );
}

const SHARE_ROWS: [keyof NonNullable<FamilyViewWire["sharing"]>, string][] = [
  ["referral", "That a referral has been made"], ["facility", "Receiving facility name and location"], ["urgency", "Whether it is urgent or routine"],
  ["instructions", "Travel instructions and card reminder"], ["reminders", "Messages in my language"],
];

function Privacy({ v, kin, onPreview, onSignOut }: { v: FamilyViewWire; kin: string; onPreview: () => void; onSignOut: () => void }) {
  const qc = useQueryClient();
  const sharing = v.sharing!;
  const set = useMutation({ mutationFn: (s: typeof sharing) => api.familySetSharing(s), onSuccess: () => void qc.invalidateQueries({ queryKey: ["family"] }) });
  return (
    <>
      <div className="fcard"><strong>Next of kin: {kin}</strong><small className="muted" style={{ display: "block" }}>You can change this at any time.</small>
        {SHARE_ROWS.map(([k, label]) => (
          <div className="toggle-row" key={k}><span><strong>{label}</strong></span>
            <button role="switch" aria-checked={sharing[k]} aria-label={label} className={`switch ${sharing[k] ? "on" : ""}`} onClick={() => set.mutate({ ...sharing, [k]: !sharing[k] })}><i /></button></div>
        ))}
      </div>
      {v.sharing && <RecordAccessCard />}
      <div className="always-private"><strong>Always private</strong><p>Diagnoses, test results, mood answers, address and ID are never shared.</p></div>
      <Button variant="outline" className="w-full" onClick={onPreview}>Preview what {kin.split(" ")[0]} sees</Button>
      <button className="stop-share" onClick={() => set.mutate({ referral: false, facility: false, urgency: false, instructions: false, reminders: false })}>Stop sharing with next of kin</button>
      <button className="demo-toggle" onClick={onSignOut} style={{ display: "block", margin: "16px auto 0" }}>Sign out</button>
    </>
  );
}

/** What a next of kin sees: only the parts the mother shared, never clinical detail. */
function KinCard({ v }: { v: FamilyViewWire }) {
  const r = v.referral;
  // A preview derives the next-of-kin view from the mother's own choices.
  const s = v.sharing;
  const shown = !r || (s && !s.referral) ? null : r;
  return (
    <>
      {!shown ? <div className="fcard"><p className="muted" style={{ margin: 0 }}>No referral update has been shared.</p></div> : (
        <div className="fcard referred">
          <div className="vhead"><small className="cap">Referral update</small>{(!s || s.urgency) && shown.urgency && <span className={`tag ${shown.urgency === "ROUTINE" ? "tag--low" : "tag--high"}`}>{shown.urgency === "ROUTINE" ? "Routine" : "Urgent"}</span>}</div>
          <strong className="big">A referral has been made for {v.mother.name}</strong>
          {(!s || s.facility) && shown.facility && <p>Receiving facility: <b>{shown.facility}</b></p>}
          {(!s || s.instructions) && shown.instructions && <p>{shown.instructions}</p>}
        </div>
      )}
      <p className="note note--blue">Clinical and personal health details are not available in this view.</p>
    </>
  );
}

function KinHome({ v, go, onSignOut }: { v: FamilyViewWire; go: (s: Screen) => void; onSignOut: () => void }) {
  return (
    <>
      <KinCard v={v} />
      <div className="duo"><button className="soft-btn" onClick={() => go("messages")}>Messages</button><button className="soft-btn" onClick={onSignOut}>Sign out</button></div>
    </>
  );
}
