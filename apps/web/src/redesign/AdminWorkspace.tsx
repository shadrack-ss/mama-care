import { Community } from "../community/Community";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import { api, facilities, type ChainWire } from "../api";
import { useNow } from "../lib/labels";
import { useApp } from "../state/app";
import { Icon, type IconName } from "./Icon";

type Page = "dashboard" | "users" | "chain" | "audit" | "community" | "messages" | "hmis";
const NAV: [Page, string, IconName][] = [
  ["dashboard", "Dashboard", "grid"], ["users", "Users and roles", "users"], ["chain", "Escalation chain", "alert"],
  ["audit", "Audit log", "shield"], ["community", "Community", "heart"], ["messages", "Messages", "bell"], ["hmis", "HMIS export", "chart"],
];
const LATER: Partial<Record<Page, string>> = {
  messages: "Message templates per language, with the check that keeps patient detail out of SMS and push, come after the pitch.",
  hmis: "The monthly district export (HMIS 105) comes after the pitch.",
};
const TITLES: Record<Page, string> = { dashboard: "District dashboard", users: "Users and roles", chain: "Escalation chain", audit: "Audit log", community: "Community", messages: "Messages", hmis: "HMIS export" };
const TYPES: [ChainWire["type"], string][] = [["URGENT", "Urgent referral"], ["ROUTINE", "Routine referral"], ["MENTAL_HEALTH", "Mental health alert"]];

const initials = (n: string) => n.split(/\s+/).map((p) => p[0]).slice(0, 2).join("").toUpperCase();
const ago = (iso: string | null) => {
  if (!iso) return "Never";
  const s = Math.max(0, (Date.now() - Date.parse(iso)) / 1000);
  if (s < 90) return "Just now";
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86400)} days ago`;
};
const mmss = (ms: number) => { const s = Math.max(0, Math.round(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`; };

/** Admin console in the same shell as the nurse and hospital workspaces. Every action is checked on the server. */
export function AdminWorkspace() {
  const { session, signOut } = useApp();
  const [page, setPage] = useState<Page>("dashboard");
  const name = session?.user.name ?? "Administrator";
  return (
    <div className="rd rd-shell">
      <aside className="rd-side">
        <div className="rd-brand"><span className="rd-brand__mark"><img src="/logo-mark.svg" alt="" /></span><div><strong>Mama Care</strong><small>Administration</small></div></div>
        <nav className="rd-nav" aria-label="Admin">
          {NAV.map(([k, label, icon]) => (
            <button key={k} type="button" aria-current={page === k ? "page" : undefined} onClick={() => { setPage(k); window.scrollTo({ top: 0 }); }}>
              <Icon name={icon} />{label}{LATER[k] ? <span className="rd-nav__later">Soon</span> : null}
            </button>
          ))}
        </nav>
        <div className="rd-side__foot">
          <div className="rd-facility"><strong>{session?.memberships.length ?? 1} facilities</strong>District administration</div>
          <div className="rd-user">
            <span className="rd-avatar">{initials(name)}</span>
            <div><strong>{name}</strong><small>Administrator</small></div>
            <button type="button" className="rd-btn rd-btn--ghost rd-btn--sm" onClick={signOut} title="Sign out" aria-label="Sign out"><Icon name="logout" /></button>
          </div>
        </div>
      </aside>
      <div className="rd-main">
        <header className="rd-top"><div><h1>{TITLES[page]}</h1>{page === "dashboard" && <div className="rd-top__sub">Live across every facility · synthetic data</div>}</div></header>
        <main className="rd-content">
          {page === "dashboard" && <DashboardPage onUsers={() => setPage("users")} />}
          {page === "users" && <UsersPage />}
          {page === "chain" && <ChainPage />}
          {page === "audit" && <AuditPage />}
          {page === "community" && <Community staff />}
          {LATER[page] && <div className="rd-card"><div className="rd-empty"><Icon name="clock" size={22} /><p>{LATER[page]}</p></div></div>}
        </main>
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ dashboard

function DashboardPage({ onUsers }: { onUsers: () => void }) {
  const q = useQuery({ queryKey: ["admin", "dashboard"], queryFn: () => api.adminDashboard(), refetchInterval: 1000 });
  const now = useNow(250);
  const d = q.data;
  if (!d) return <div className="rd-card rd-pad-lg"><p className="rd-muted">{q.isError ? "Could not load the dashboard." : "Loading…"}</p></div>;
  const max = Math.max(1, ...d.facilityActivity.map((f) => f.referrals));
  return (
    <div className="rd-page">
      <div className="rd-stats rd-stats--5">
        <Stat icon="arrows" label="Referrals sent" value={d.referralsSent.total} hint={`${d.referralsSent.today} today`} />
        <Stat icon="check" label="Answered fast" value={`${d.ackUnder60s.pct}%`} hint={`${d.ackUnder60s.count} within 60 seconds`} tone="green" />
        <Stat icon="alert" label="Escalating now" value={d.openEscalating} hint="Level 2 or higher" tone={d.openEscalating ? "red" : undefined} />
        <Stat icon="clipboard" label="Unresolved Hb" value={d.unresolvedHbFlags.flags} hint={`${d.unresolvedHbFlags.mothers} mothers`} tone={d.unresolvedHbFlags.flags ? "amber" : undefined} />
        <Stat icon="sync" label="Unsent offline" value={d.unsentOfflineItems.items} hint={`on ${d.unsentOfflineItems.devices} devices`} />
      </div>
      <div className="rd-grid-2">
        <section className="rd-card">
          <div className="rd-card__head"><h3>Escalating now</h3><span className="rd-faint rd-small">Timers run on the server</span></div>
          {d.escalatingNow.length === 0 ? <div className="rd-empty"><Icon name="check" size={22} /><p>No referral is waiting for an answer.</p></div> : (
            <div className="rd-desk-list">
              {d.escalatingNow.map((e) => (
                <div className="rd-desk-row rd-desk-row--hot" key={e.referralId}>
                  <div className="rd-desk-row__who"><strong>{e.mother}</strong><small>{e.from} → {e.to}</small></div>
                  <span className={`rd-chip ${e.level >= 3 ? "rd-chip--red" : "rd-chip--amber"}`}>L{e.level} · {e.levelLabel}</span>
                  <div className="rd-desk-row__timer"><strong>{mmss(Date.parse(e.nextDueAt) - now)}</strong><small>to next level</small></div>
                </div>
              ))}
            </div>
          )}
        </section>
        <div className="rd-side-stack">
          <section className="rd-card">
            <div className="rd-card__head"><h3>Referrals by facility</h3></div>
            <div className="rd-card__body rd-bars">
              {d.facilityActivity.length === 0 && <p className="rd-muted rd-small">No referrals yet.</p>}
              {d.facilityActivity.map((f) => (
                <div className="rd-bar" key={f.facilityId}>
                  <div className="rd-bar__label"><span>{f.name}</span><b>{f.referrals}</b></div>
                  <div className="rd-bar__track" role="img" aria-label={`${f.name}: ${f.referrals} referrals`}><i style={{ width: `${(f.referrals / max) * 100}%` }} /></div>
                </div>
              ))}
            </div>
          </section>
          <section className="rd-card">
            <div className="rd-card__head"><h3>Needs attention</h3></div>
            <div className="rd-card__body rd-attn">
              {d.needsAttention.length === 0 && <p className="rd-muted rd-small">Nothing needs attention.</p>}
              {d.needsAttention.map((n) => (
                <button type="button" key={n.label} className={`rd-attn__row ${n.type === "INVITED_NOT_SIGNED_IN" ? "" : "rd-attn__row--amber"}`} onClick={n.type === "INVITED_NOT_SIGNED_IN" ? onUsers : undefined}>
                  <Icon name={n.type === "INVITED_NOT_SIGNED_IN" ? "users" : "alert"} size={15} />{n.label}
                </button>
              ))}
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}

function Stat({ icon, label, value, hint, tone }: { icon: IconName; label: string; value: number | string; hint: string; tone?: "red" | "amber" | "green" }) {
  return (
    <div className={`rd-stat ${tone ? `rd-stat--${tone}` : ""}`}>
      <span className="rd-stat__label"><span className="rd-stat__icon"><Icon name={icon} size={16} /></span>{label}</span>
      <span className="rd-stat__value">{value}</span><span className="rd-stat__hint">{hint}</span>
    </div>
  );
}

// ------------------------------------------------------------------ users

function UsersPage() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["admin", "users"], queryFn: () => api.adminUsers() });
  const [search, setSearch] = useState(""); const [fac, setFac] = useState(""); const [status, setStatus] = useState("");
  const [inviting, setInviting] = useState(false);
  const [form, setForm] = useState({ name: "", phone: "", facilityId: facilities[0]!.id, role: "NURSING" as "NURSING" | "CLINICAL" | "ADMIN" });
  // The temporary passphrase is shown once, here, to hand over in person. It is never stored in readable form.
  const [handover, setHandover] = useState<{ name: string; staffId: string; temporaryPassphrase: string; reset: boolean } | null>(null);
  const [copied, setCopied] = useState(false);
  const invite = useMutation({
    mutationFn: () => api.inviteUser(form),
    onSuccess: (u) => { setInviting(false); setForm({ ...form, name: "", phone: "" }); setCopied(false); setHandover({ name: u.name, staffId: u.staffId, temporaryPassphrase: u.temporaryPassphrase, reset: false }); void qc.invalidateQueries({ queryKey: ["admin"] }); },
  });
  const reset = useMutation({
    mutationFn: (u: { id: string; name: string; staffId: string }) => api.resetPassphrase(u.id).then((r) => ({ u, r })),
    onSuccess: ({ u, r }) => { setCopied(false); setHandover({ name: u.name, staffId: u.staffId, temporaryPassphrase: r.temporaryPassphrase, reset: true }); void qc.invalidateQueries({ queryKey: ["admin"] }); },
  });
  const all = q.data ?? [];
  const rows = all.filter((u) => (!fac || u.facilityId === fac) && (!status || u.status === status) && `${u.name} ${u.staffId}`.toLowerCase().includes(search.toLowerCase()));
  const invited = all.filter((u) => u.status !== "ACTIVE").length;

  return (
    <div className="rd-page">
      <div className="rd-admin-bar">
        <p className="rd-muted">Roles are given here. Staff never choose their own role or facility, and the server checks the role on every request.</p>
        <button type="button" className="rd-btn rd-btn--primary" onClick={() => setInviting(!inviting)}><Icon name="plus" />Invite staff</button>
      </div>

      {handover && (
        <section className="rd-card rd-handover-pass" role="status">
          <div className="rd-card__head"><h3><Icon name="shield" />{handover.reset ? "New temporary passphrase" : "Invite saved"} for {handover.name}</h3></div>
          <div className="rd-card__body">
            <p className="rd-muted">Give {handover.name.split(" ")[0]} these two things in person or by phone. They sign in once with them, then choose their own passphrase. <strong>This is shown only once.</strong></p>
            <dl className="rd-pass-grid">
              <div><dt>Staff ID</dt><dd>{handover.staffId}</dd></div>
              <div><dt>Temporary passphrase</dt><dd className="rd-pass">{handover.temporaryPassphrase}</dd></div>
            </dl>
            <div className="rd-actions-bar rd-actions-bar--left">
              <button type="button" className="rd-btn rd-btn--primary" onClick={() => { void navigator.clipboard?.writeText(`Staff ID: ${handover.staffId}\nTemporary passphrase: ${handover.temporaryPassphrase}`); setCopied(true); }}>{copied ? "Copied" : "Copy both"}</button>
              <button type="button" className="rd-btn rd-btn--outline" onClick={() => setHandover(null)}>I have passed it on</button>
            </div>
          </div>
        </section>
      )}
      {(invite.isError || reset.isError) && <p role="alert" className="rd-field-error">{((invite.error ?? reset.error) as Error).message}</p>}

      {inviting && (
        <section className="rd-card">
          <div className="rd-card__head"><h3>Invite a staff member</h3></div>
          <form className="rd-card__body rd-form" onSubmit={(e) => { e.preventDefault(); invite.mutate(); }}>
            <div className="rd-form__grid">
              <label className="rd-field"><span className="rd-label">Full name</span><input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required /></label>
              <label className="rd-field"><span className="rd-label">Phone</span><input value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} minLength={7} required placeholder="+2567…" /></label>
              <label className="rd-field"><span className="rd-label">Facility</span><select value={form.facilityId} onChange={(e) => setForm({ ...form, facilityId: e.target.value })}>{facilities.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}</select></label>
              <div className="rd-field"><span className="rd-label">Role</span>
                <div className="rd-seg" role="radiogroup" aria-label="Role">
                  {([["NURSING", "Nurse"], ["CLINICAL", "Hospital clinician"], ["ADMIN", "Admin"]] as const).map(([v, l]) => (
                    <button key={v} type="button" aria-pressed={form.role === v} onClick={() => setForm({ ...form, role: v })}>{l}</button>
                  ))}
                </div>
              </div>
            </div>
            <div className="rd-actions-bar">
              <button type="button" className="rd-btn rd-btn--ghost" onClick={() => setInviting(false)}>Cancel</button>
              <button type="submit" className="rd-btn rd-btn--primary" disabled={invite.isPending}>{invite.isPending ? "Saving…" : "Create invite"}</button>
            </div>
          </form>
        </section>
      )}

      <section className="rd-card">
        <div className="rd-card__head rd-filters">
          <div className="rd-search rd-search--inline"><Icon name="search" size={16} /><input placeholder="Search name or staff ID" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search staff" /></div>
          <select value={fac} onChange={(e) => setFac(e.target.value)} aria-label="Facility"><option value="">All facilities</option>{facilities.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}</select>
          <select value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Status"><option value="">Any status</option><option value="ACTIVE">Active</option><option value="INVITED">Invited ({invited})</option></select>
        </div>
        <div className="rd-table-wrap">
          <table className="rd-table">
            <thead><tr><th>Name</th><th>Staff ID</th><th>Facility</th><th>Role</th><th>Status</th><th>Last active</th><th className="rd-right" /></tr></thead>
            <tbody>
              {rows.map((u) => (
                <tr key={u.id}>
                  <td><div className="rd-person rd-person--row"><span className="rd-avatar">{initials(u.name)}</span><strong>{u.name}</strong></div></td>
                  <td className="rd-mono">{u.staffId}</td><td>{u.facilityName}</td><td>{u.roleLabel}</td>
                  <td><span className={`rd-chip ${u.status === "ACTIVE" ? "rd-chip--green" : "rd-chip--amber"}`}>{u.status === "ACTIVE" ? "Active" : "Invited"}</span></td>
                  <td className="rd-muted">{ago(u.lastActiveAt)}</td>
                  <td className="rd-right"><button type="button" className="rd-btn rd-btn--outline rd-btn--sm" disabled={reset.isPending}
                    onClick={() => { if (window.confirm(`Give ${u.name} a new temporary passphrase? Their current one stops working.`)) reset.mutate({ id: u.id, name: u.name, staffId: u.staffId }); }}>Reset passphrase</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {rows.length === 0 && <div className="rd-empty rd-empty--sm"><p>{q.isPending ? "Loading…" : "No staff match."}</p></div>}
      </section>
    </div>
  );
}

// ------------------------------------------------------------------ escalation chain

function ChainPage() {
  const qc = useQueryClient();
  const [facilityId, setFacilityId] = useState(facilities[1]!.id);
  const [type, setType] = useState<ChainWire["type"]>("URGENT");
  const q = useQuery({ queryKey: ["admin", "chain", facilityId, type], queryFn: () => api.getChain(facilityId, type) });
  const usersQ = useQuery({ queryKey: ["admin", "users"], queryFn: () => api.adminUsers() });
  const [draft, setDraft] = useState<ChainWire | null>(null);
  const [saved, setSaved] = useState(false);
  useEffect(() => { if (q.data) setDraft(q.data); }, [q.data]);
  useEffect(() => { setSaved(false); }, [facilityId, type]);
  const save = useMutation({ mutationFn: (c: ChainWire) => api.saveChain(c), onSuccess: () => { setSaved(true); void qc.invalidateQueries({ queryKey: ["admin"] }); } });
  const dirty = useMemo(() => JSON.stringify(draft) !== JSON.stringify(q.data), [draft, q.data]);
  const top = (
    <div className="rd-admin-bar">
      <div className="rd-chips-pick" role="radiogroup" aria-label="Alert type">
        {TYPES.map(([t, label]) => <button key={t} type="button" aria-pressed={type === t} onClick={() => setType(t)}>{label}</button>)}
      </div>
      <select className="rd-select" value={facilityId} onChange={(e) => setFacilityId(e.target.value)} aria-label="Facility">{facilities.map((f) => <option key={f.id} value={f.id}>For {f.name}</option>)}</select>
    </div>
  );
  if (!draft) return <div className="rd-page">{top}<div className="rd-card rd-pad-lg"><p className="rd-muted">Loading…</p></div></div>;
  const interval = draft.levels.length > 1 ? draft.levels[1]!.offsetSeconds - draft.levels[0]!.offsetSeconds : 15;
  const upd = (i: number, patch: Partial<ChainWire["levels"][number]>) => setDraft({ ...draft, levels: draft.levels.map((l, j) => (j === i ? { ...l, ...patch } : l)) });
  const toggleCh = (i: number, ch: "PUSH" | "SMS" | "CALL") => {
    const cur = draft.levels[i]!.channels;
    const next = cur.includes(ch) ? cur.filter((c) => c !== ch) : [...cur, ch];
    if (next.length) upd(i, { channels: next });
  };
  return (
    <div className="rd-page">
      {top}
      {saved && !dirty && <div className="rd-alert rd-alert--blue" role="status">Chain saved. Running referrals keep the chain they started with; new referrals use this one.</div>}
      {save.isError && <p role="alert" className="rd-field-error">{(save.error as Error).message}</p>}
      <div className="rd-grid-2">
        <section className="rd-card">
          <div className="rd-card__head"><h3>Who is alerted, in order</h3><span className="rd-faint rd-small">Until someone acknowledges</span></div>
          <ol className="rd-chain">
            {draft.levels.map((l, i) => (
              <li key={l.level}>
                <span className="rd-chain__no">L{l.level}</span>
                <div className="rd-chain__main">
                  <input value={l.label} onChange={(e) => upd(i, { label: e.target.value })} aria-label={`Level ${l.level} label`} />
                  <select value={l.userIds[0] ?? ""} onChange={(e) => upd(i, { userIds: e.target.value ? [e.target.value] : [] })} aria-label={`Level ${l.level} recipient`}>
                    <option value="">No one set: alerts nobody</option>
                    {(usersQ.data ?? []).map((u) => <option key={u.id} value={u.id}>{u.name} · {u.facilityName}</option>)}
                  </select>
                  <div className="rd-chain__ch" role="group" aria-label={`Level ${l.level} channels`}>
                    {(["PUSH", "SMS", "CALL"] as const).map((c) => (
                      <button key={c} type="button" aria-pressed={l.channels.includes(c)} onClick={() => toggleCh(i, c)}>{c === "CALL" ? "Call" : c === "PUSH" ? "Push" : "SMS"}</button>
                    ))}
                  </div>
                </div>
                <span className="rd-chain__at">{i === 0 ? "at once" : `+${l.offsetSeconds}s`}</span>
              </li>
            ))}
          </ol>
        </section>
        <section className="rd-card">
          <div className="rd-card__head"><h3>Timing</h3></div>
          <div className="rd-card__body rd-form">
            <label className="rd-field"><span className="rd-label">Time between levels</span>
              <span className="rd-unit"><input type="number" min={1} value={interval} onChange={(e) => { const v = Math.max(1, Number(e.target.value)); setDraft({ ...draft, levels: draft.levels.map((l, i) => ({ ...l, offsetSeconds: i * v })) }); }} /><i>seconds</i></span>
            </label>
            <label className="rd-field"><span className="rd-label">After the last level, repeat every</span>
              <span className="rd-unit"><input type="number" min={1} value={Math.round(draft.repeatEverySeconds / 60)} onChange={(e) => setDraft({ ...draft, repeatEverySeconds: Math.max(1, Number(e.target.value)) * 60 })} /><i>minutes</i></span>
            </label>
            <Switch label="Acknowledge by SMS reply" hint="Only from registered numbers" on={draft.acknowledgeBySms} set={(v) => setDraft({ ...draft, acknowledgeBySms: v })} />
            <Switch label="Each level adds people" hint="Earlier people keep being reminded" on={draft.widenRecipients} set={(v) => setDraft({ ...draft, widenRecipients: v })} />
            <Switch label="Cap messages per person" hint="At most 6 per referral" on={draft.capPerRecipient !== null} set={(v) => setDraft({ ...draft, capPerRecipient: v ? 6 : null })} />
            <div className="rd-actions-bar">
              <button type="button" className="rd-btn rd-btn--ghost" disabled={!dirty} onClick={() => q.data && setDraft(q.data)}>Discard</button>
              <button type="button" className="rd-btn rd-btn--primary" disabled={!dirty || save.isPending} onClick={() => save.mutate(draft)}>{save.isPending ? "Saving…" : "Save chain"}</button>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}

function Switch({ label, hint, on, set }: { label: string; hint: string; on: boolean; set: (v: boolean) => void }) {
  return (
    <button type="button" role="switch" aria-checked={on} className="rd-switch" onClick={() => set(!on)}>
      <span><strong>{label}</strong><small>{hint}</small></span><i aria-hidden="true" />
    </button>
  );
}

// ------------------------------------------------------------------ audit

function AuditPage() {
  const q = useQuery({ queryKey: ["admin", "audit"], queryFn: () => api.adminAudit(), refetchInterval: 3000 });
  const [search, setSearch] = useState("");
  const rows = (q.data ?? []).filter((a) => `${a.user} ${a.action} ${a.record}`.toLowerCase().includes(search.toLowerCase()));
  return (
    <div className="rd-page">
      <p className="rd-muted">Who saw or changed what. Entries can't be edited or deleted. Sensitive results never appear here.</p>
      <section className="rd-card">
        <div className="rd-card__head rd-filters">
          <div className="rd-search rd-search--inline"><Icon name="search" size={16} /><input placeholder="Search user, record or action" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search audit log" /></div>
          <span className="rd-faint rd-small">{rows.length} entries · updates live</span>
        </div>
        <div className="rd-table-wrap">
          <table className="rd-table">
            <thead><tr><th>Time</th><th>User</th><th>Action</th><th>Record</th><th>Device</th><th>Result</th></tr></thead>
            <tbody>{rows.map((a) => (
              <tr key={a.id}>
                <td className="rd-nowrap rd-muted">{new Date(a.at).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", second: "2-digit" })}</td>
                <td>{a.user}</td><td><strong>{a.action}</strong></td><td className="rd-mono">{a.record}</td><td className="rd-muted">{a.device}</td>
                <td><span className={`rd-chip ${/denied|fail|refused/i.test(a.result) ? "rd-chip--red" : "rd-chip--grey"}`}>{a.result}</span></td>
              </tr>
            ))}</tbody>
          </table>
        </div>
        {rows.length === 0 && <div className="rd-empty rd-empty--sm"><p>{q.isPending ? "Loading…" : "No entries yet."}</p></div>}
      </section>
    </div>
  );
}
