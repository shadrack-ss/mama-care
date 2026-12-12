import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import { api, facilities, type AdminDeviceWire, type ChainWire } from "../../api";
import { useNow } from "../../lib/labels";
import { useApp } from "../../state/app";

export type AdminPage = "dashboard" | "users" | "devices" | "chain" | "messages" | "reminders" | "audit" | "duplicates" | "hmis";

const NAV: [AdminPage, string][] = [
  ["dashboard", "Dashboard"], ["users", "Users and roles"], ["devices", "Devices"], ["chain", "Escalation chain"],
  ["messages", "Messages"], ["reminders", "Reminders"], ["audit", "Audit log"], ["duplicates", "Duplicates"], ["hmis", "HMIS export"],
];
const LATER: Partial<Record<AdminPage, string>> = {
  messages: "Message templates per language, with the banned-content check, are built next.",
  reminders: "The reminder policy table (when, who, channel, quiet hours) is built next.",
  duplicates: "The duplicate queue with side-by-side comparison is built next.",
  hmis: "Monthly district CSV export is built next.",
};

const ago = (iso: string | null) => {
  if (!iso) return "never";
  const s = Math.max(0, (Date.now() - Date.parse(iso)) / 1000);
  if (s < 90) return "just now";
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86400)} days ago`;
};
const mmss = (ms: number) => { const s = Math.max(0, Math.round(ms / 1000)); return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`; };

export function AdminConsole() {
  const { session, signOut, membership } = useApp();
  const [page, setPage] = useState<AdminPage>("dashboard");
  return (
    <div className="admin">
      <aside className="admin-side">
        <div className="admin-brand"><span className="admin-logo">MC</span><div><strong>Mama Care</strong><small>Admin console</small></div></div>
        <nav aria-label="Admin navigation">
          {NAV.map(([k, label]) => <button key={k} className={page === k ? "active" : ""} onClick={() => setPage(k)}>{label}</button>)}
        </nav>
        <div className="admin-user"><strong>{session?.user.name}</strong><small>{membership?.facilityName}</small>
          <button onClick={signOut}>Sign out</button></div>
      </aside>
      <main className="admin-main">
        {page === "dashboard" && <DashboardPage />}
        {page === "users" && <UsersPage />}
        {page === "devices" && <DevicesPage />}
        {page === "chain" && <ChainPage />}
        {page === "audit" && <AuditPage />}
        {LATER[page] && <Later title={NAV.find(([k]) => k === page)![1]} note={LATER[page]!} />}
      </main>
    </div>
  );
}

function Later({ title, note }: { title: string; note: string }) {
  return <section><h1>{title}</h1><div className="panel"><p className="muted">{note}</p><span className="chip">Next up</span></div></section>;
}

const CHIP = ["", "chip--blue", "chip--amber", "chip--pink", "chip--pink"];

function DashboardPage() {
  const q = useQuery({ queryKey: ["admin", "dashboard"], queryFn: () => api.adminDashboard(), refetchInterval: 1000 });
  const now = useNow(250);
  const d = q.data;
  if (!d) return <section><h1>Dashboard</h1><p className="muted">Loading…</p></section>;
  const max = Math.max(1, ...d.facilityActivity.map((f) => f.referrals));
  return (
    <section>
      <header className="admin-head"><div><h1>Dashboard</h1><p className="muted">Live view for Mbarara district. Synthetic data in the prototype.</p></div>
        <div className="admin-actions"><span className="select-lite">Last 7 days ▾</span><button className="btn btn--outline" disabled title="Built next">Export HMIS</button></div></header>
      <div className="kpis">
        <Tile label="Referrals sent" value={d.referralsSent.total} hint={`${d.referralsSent.today} today`} />
        <Tile label="Acknowledged under 60 s" value={d.ackUnder60s.count} hint={`${d.ackUnder60s.pct}%`} tone="good" />
        <Tile label="Open and escalating" value={d.openEscalating} hint="L2 or higher" tone="critical" />
        <Tile label="Unresolved Hb flags" value={d.unresolvedHbFlags.flags} hint={`across ${d.unresolvedHbFlags.mothers} mothers`} tone="warn" />
        <Tile label="Unsent offline items" value={d.unsentOfflineItems.items} hint={`on ${d.unsentOfflineItems.devices} devices`} tone="info" />
      </div>
      <div className="dash-grid">
        <div className="panel">
          <h2>Escalating now</h2>
          {d.escalatingNow.length === 0 && <p className="muted">No referral is waiting for acknowledgement.</p>}
          {d.escalatingNow.map((e) => (
            <div className="esc-row" key={e.referralId}>
              <div><strong>{e.mother}</strong><small>{e.from} → {e.to}</small></div>
              <span className={`chip ${CHIP[Math.min(e.level, 4)]}`}>L{e.level} · {e.levelLabel}</span>
              <span className="esc-time" aria-label="Time to next level">{mmss(Date.parse(e.nextDueAt) - now)}</span>
            </div>
          ))}
          <p className="muted foot">Timers run on the server and keep counting if a phone goes offline.</p>
        </div>
        <div className="side-col">
          <div className="panel">
            <h2>Facility activity</h2>
            {d.facilityActivity.length === 0 && <p className="muted">No referrals yet.</p>}
            {d.facilityActivity.map((f) => (
              <div className="bar-row" key={f.facilityId}>
                <div className="bar-label"><span>{f.name}</span><b>{f.referrals} referrals</b></div>
                <div className="bar-track" role="img" aria-label={`${f.name}: ${f.referrals} referrals`}><div className="bar-fill" style={{ width: `${(f.referrals / max) * 100}%` }} /></div>
              </div>
            ))}
          </div>
          <div className="panel">
            <h2>Needs attention</h2>
            {d.needsAttention.length === 0 && <p className="muted">Nothing needs attention.</p>}
            {d.needsAttention.map((n) => <div key={n.label} className={`attn ${n.type === "INVITED_NOT_SIGNED_IN" ? "attn--info" : ""}`}>{n.label}</div>)}
          </div>
        </div>
      </div>
    </section>
  );
}

function Tile({ label, value, hint, tone }: { label: string; value: number; hint: string; tone?: "good" | "critical" | "warn" | "info" }) {
  return <article className="tile"><span>{label}</span><strong className={tone ? `tone-${tone}` : ""}>{value}</strong><small>{hint}</small></article>;
}

function UsersPage() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["admin", "users"], queryFn: () => api.adminUsers() });
  const [search, setSearch] = useState(""); const [fac, setFac] = useState(""); const [status, setStatus] = useState("");
  const [inviting, setInviting] = useState(false);
  const [form, setForm] = useState({ name: "", phone: "", facilityId: facilities[0]!.id, role: "NURSING" as "NURSING" | "CLINICAL" | "ADMIN" });
  const invite = useMutation({ mutationFn: () => api.inviteUser(form), onSuccess: () => { setInviting(false); setForm({ ...form, name: "", phone: "" }); void qc.invalidateQueries({ queryKey: ["admin"] }); } });
  const rows = (q.data ?? []).filter((u) => (!fac || u.facilityId === fac) && (!status || u.status === status)
    && `${u.name} ${u.staffId}`.toLowerCase().includes(search.toLowerCase()));
  return (
    <section>
      <header className="admin-head"><div><h1>Users and roles</h1><p className="muted">Roles are assigned here. Users never pick their own role or facility.</p></div>
        <div className="admin-actions"><button className="btn" onClick={() => setInviting(!inviting)}>Invite user</button></div></header>
      {inviting && (
        <form className="panel invite" onSubmit={(e) => { e.preventDefault(); invite.mutate(); }}>
          <label>Name<input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required /></label>
          <label>Phone<input value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} minLength={7} required /></label>
          <label>Facility<select value={form.facilityId} onChange={(e) => setForm({ ...form, facilityId: e.target.value })}>{facilities.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}</select></label>
          <label>Role<select value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value as typeof form.role })}><option value="NURSING">Clinician</option><option value="CLINICAL">Receiving clinician</option><option value="ADMIN">Administrator</option></select></label>
          <button className="btn" type="submit">Send invite</button>
        </form>
      )}
      <div className="filters">
        <input placeholder="Search name or staff ID" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search users" />
        <select value={fac} onChange={(e) => setFac(e.target.value)} aria-label="Facility filter"><option value="">All facilities</option>{facilities.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}</select>
        <select value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Status filter"><option value="">Any status</option><option value="ACTIVE">Active</option><option value="INVITED">Invited</option></select>
      </div>
      <table className="grid">
        <thead><tr><th>Name</th><th>Staff ID</th><th>Facility</th><th>Role</th><th>Status</th><th>Last active</th></tr></thead>
        <tbody>{rows.map((u) => (
          <tr key={u.id}><td><strong>{u.name}</strong></td><td>{u.staffId}</td><td>{u.facilityName}</td><td>{u.roleLabel}</td>
            <td><span className={`chip ${u.status === "ACTIVE" ? "chip--green" : "chip--amber"}`}>{u.status === "ACTIVE" ? "Active" : "Invited"}</span></td><td>{ago(u.lastActiveAt)}</td></tr>
        ))}</tbody>
      </table>
    </section>
  );
}

function DevicesPage() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["admin", "devices"], queryFn: () => api.adminDevices(), refetchInterval: 3000 });
  const [pendingOnly, setPendingOnly] = useState(false);
  const act = useMutation({ mutationFn: (a: { id: string; action: "approve" | "deny" | "revoke" }) => api.deviceAction(a.id, a.action), onSuccess: () => void qc.invalidateQueries({ queryKey: ["admin"] }) });
  const all = q.data ?? [];
  const pending = all.filter((d) => d.status === "PENDING").length;
  const rows: AdminDeviceWire[] = pendingOnly ? all.filter((d) => d.status === "PENDING") : all;
  return (
    <section>
      <header className="admin-head"><div><h1>Devices</h1><p className="muted">Approve a phone before it can hold patient data. Revoking wipes it on its next connection.</p></div>
        <div className="admin-actions"><button className={`btn btn--outline ${pendingOnly ? "on" : ""}`} onClick={() => setPendingOnly(!pendingOnly)}>Pending only</button></div></header>
      {pending > 0 && <div className="banner-amber"><strong>{pending} device{pending === 1 ? " is" : "s are"} waiting for approval</strong> Check the person and phone before approving.</div>}
      <table className="grid">
        <thead><tr><th>Device</th><th>User</th><th>Facility</th><th>First seen</th><th>Last sync</th><th>Status</th><th>Action</th></tr></thead>
        <tbody>{rows.map((d) => (
          <tr key={d.id} className={d.status === "PENDING" ? "row-pending" : ""}>
            <td><strong>{d.label}</strong></td><td>{d.userName}</td><td>{d.facilityName}</td><td>{ago(d.firstSeenAt)}</td><td>{ago(d.lastSyncAt)}</td>
            <td><span className={`chip ${d.status === "APPROVED" ? "chip--green" : d.status === "PENDING" ? "chip--amber" : "chip--pink"}`}>{d.status[0] + d.status.slice(1).toLowerCase()}</span></td>
            <td>{d.status === "PENDING" && <><button className="btn" onClick={() => act.mutate({ id: d.id, action: "approve" })}>Approve</button> <button className="btn btn--danger" onClick={() => act.mutate({ id: d.id, action: "deny" })}>Deny</button></>}
              {d.status === "APPROVED" && <button className="btn btn--danger" onClick={() => { if (window.confirm(`Revoke ${d.label}? It will be wiped on its next connection.`)) act.mutate({ id: d.id, action: "revoke" }); }}>Revoke</button>}
              {d.status === "REVOKED" && <span className="muted">Wiped {ago(d.wipedAt ?? null)}</span>}</td>
          </tr>
        ))}</tbody>
      </table>
      <div className="banner-blue">Revoked phones lose access immediately. Their local data is erased the next time the app connects, and encrypted data stays unreadable without the user’s passphrase.</div>
    </section>
  );
}

const TYPES: [ChainWire["type"], string][] = [["URGENT", "Urgent referral"], ["ROUTINE", "Routine referral"], ["MENTAL_HEALTH", "Mental health alert"]];

function ChainPage() {
  const qc = useQueryClient();
  const [facilityId, setFacilityId] = useState(facilities[0]!.id);
  const [type, setType] = useState<ChainWire["type"]>("URGENT");
  const q = useQuery({ queryKey: ["admin", "chain", facilityId, type], queryFn: () => api.getChain(facilityId, type) });
  const usersQ = useQuery({ queryKey: ["admin", "users"], queryFn: () => api.adminUsers() });
  const [draft, setDraft] = useState<ChainWire | null>(null);
  const [saved, setSaved] = useState(false);
  useEffect(() => { if (q.data) setDraft(q.data); }, [q.data]);
  useEffect(() => { setSaved(false); }, [facilityId, type]);
  const save = useMutation({ mutationFn: (c: ChainWire) => api.saveChain(c), onSuccess: () => { setSaved(true); void qc.invalidateQueries({ queryKey: ["admin"] }); } });
  const dirty = useMemo(() => JSON.stringify(draft) !== JSON.stringify(q.data), [draft, q.data]);
  if (!draft) return <section><h1>Escalation chain</h1><p className="muted">Loading…</p></section>;
  const interval = draft.levels.length > 1 ? draft.levels[1]!.offsetSeconds - draft.levels[0]!.offsetSeconds : 15;
  const upd = (i: number, patch: Partial<ChainWire["levels"][number]>) => setDraft({ ...draft, levels: draft.levels.map((l, j) => (j === i ? { ...l, ...patch } : l)) });
  const toggleCh = (i: number, ch: "PUSH" | "SMS" | "CALL") => {
    const cur = draft.levels[i]!.channels;
    const next = cur.includes(ch) ? cur.filter((c) => c !== ch) : [...cur, ch];
    if (next.length) upd(i, { channels: next });
  };
  return (
    <section>
      <header className="admin-head"><div><h1>Escalation chain</h1><p className="muted">Who is alerted, in what order, when a referral is not acknowledged.</p></div>
        <div className="admin-actions"><button className="btn btn--outline" disabled={!dirty} onClick={() => q.data && setDraft(q.data)}>Discard</button>
          <button className="btn" disabled={!dirty || save.isPending} onClick={() => save.mutate(draft)}>Save chain</button></div></header>
      <div className="pills">
        {TYPES.map(([t, label]) => <button key={t} className={`pill ${type === t ? "on" : ""}`} onClick={() => setType(t)}>{label}</button>)}
        <select value={facilityId} onChange={(e) => setFacilityId(e.target.value)} aria-label="Facility">{facilities.map((f) => <option key={f.id} value={f.id}>For: {f.name}</option>)}</select>
      </div>
      {saved && !dirty && <div className="banner-blue" role="status">Chain saved. Running referrals keep the chain they started with; new referrals use this one.</div>}
      <div className="chain-grid">
        <div>
          {draft.levels.map((l, i) => (
            <div className="level" key={l.level}>
              <span className="level-no">L{l.level}</span>
              <div className="level-main">
                <input value={l.label} onChange={(e) => upd(i, { label: e.target.value })} aria-label={`Level ${l.level} label`} />
                <small>{l.place}</small>
                <select className="notify" value={l.userIds[0] ?? ""} onChange={(e) => upd(i, { userIds: e.target.value ? [e.target.value] : [] })} aria-label={`Level ${l.level} recipient`}>
                  <option value="">No one set: alerts nobody</option>
                  {(usersQ.data ?? []).map((u) => <option key={u.id} value={u.id}>Notify {u.name} · {u.facilityName}</option>)}
                </select>
              </div>
              <div className="channels" role="group" aria-label={`Level ${l.level} channels`}>
                {(["PUSH", "SMS", "CALL"] as const).map((c) => (
                  <button key={c} className={`pill pill--sm ${l.channels.includes(c) ? "on" : ""}`} aria-pressed={l.channels.includes(c)} onClick={() => toggleCh(i, c)}>{c === "CALL" ? "Call" : c === "PUSH" ? "Push" : "SMS"}</button>
                ))}
              </div>
              <label className="offset">{i === 0 ? "at" : "+"}<input type="number" min={0} value={i === 0 ? l.offsetSeconds : l.offsetSeconds - draft.levels[i - 1]!.offsetSeconds}
                onChange={(e) => { const v = Math.max(0, Number(e.target.value)); const base = i === 0 ? 0 : draft.levels[i - 1]!.offsetSeconds; const delta = base + v - l.offsetSeconds;
                  setDraft({ ...draft, levels: draft.levels.map((x, j) => (j >= i ? { ...x, offsetSeconds: x.offsetSeconds + delta } : x)) }); }} aria-label={`Level ${l.level} delay in seconds`} />s</label>
            </div>
          ))}
        </div>
        <aside className="panel timing">
          <h2>Timing</h2>
          <label>Time between levels<div className="unit"><input type="number" min={1} value={interval}
            onChange={(e) => { const v = Math.max(1, Number(e.target.value)); setDraft({ ...draft, levels: draft.levels.map((l, i) => ({ ...l, offsetSeconds: i * v })) }); }} /><span>seconds</span></div></label>
          <label>After the last level, repeat every<div className="unit"><input type="number" min={1} value={Math.round(draft.repeatEverySeconds / 60)}
            onChange={(e) => setDraft({ ...draft, repeatEverySeconds: Math.max(1, Number(e.target.value)) * 60 })} /><span>minutes</span></div></label>
          <Toggle label="Acknowledge by SMS reply" hint="Only from registered numbers" on={draft.acknowledgeBySms} set={(v) => setDraft({ ...draft, acknowledgeBySms: v })} />
          <Toggle label="Each new level adds recipients" hint="Earlier recipients keep being reminded" on={draft.widenRecipients} set={(v) => setDraft({ ...draft, widenRecipients: v })} />
          <Toggle label="Cap messages per recipient" hint="Max 6 per referral" on={draft.capPerRecipient !== null} set={(v) => setDraft({ ...draft, capPerRecipient: v ? 6 : null })} />
          {type !== "MENTAL_HEALTH" && <div className="banner-amber small">Mental health alerts need a different interval. Set it on that tab. The 15 s default suits emergencies only.</div>}
        </aside>
      </div>
    </section>
  );
}

function Toggle({ label, hint, on, set }: { label: string; hint: string; on: boolean; set: (v: boolean) => void }) {
  return (
    <div className="toggle-row"><span><strong>{label}</strong><small>{hint}</small></span>
      <button role="switch" aria-checked={on} className={`switch ${on ? "on" : ""}`} onClick={() => set(!on)}><i /></button></div>
  );
}

function AuditPage() {
  const q = useQuery({ queryKey: ["admin", "audit"], queryFn: () => api.adminAudit(), refetchInterval: 3000 });
  const [search, setSearch] = useState("");
  const rows = (q.data ?? []).filter((a) => `${a.user} ${a.action} ${a.record}`.toLowerCase().includes(search.toLowerCase()));
  return (
    <section>
      <header className="admin-head"><div><h1>Audit log</h1><p className="muted">Who saw or changed what. Entries cannot be edited or deleted.</p></div></header>
      <div className="filters"><input placeholder="Search user, record or action" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search audit log" /></div>
      <table className="grid">
        <thead><tr><th>Time</th><th>User</th><th>Action</th><th>Record</th><th>Device</th><th>Result</th></tr></thead>
        <tbody>{rows.map((a) => (
          <tr key={a.id}><td>{new Date(a.at).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", second: "2-digit" })}</td>
            <td>{a.user}</td><td>{a.action}</td><td>{a.record}</td><td>{a.device}</td><td>{a.result}</td></tr>
        ))}</tbody>
      </table>
      {rows.length === 0 && <p className="muted">No entries yet.</p>}
    </section>
  );
}
