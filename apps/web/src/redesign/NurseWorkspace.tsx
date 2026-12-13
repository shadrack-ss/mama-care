import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { uuidv7 } from "uuidv7";
import { formatPhone, type HomeSummaryWire, type ResultWire } from "@mama-care/shared";
import { api, facilities, type MotherDto, type ReferralDto } from "../api";
import type { Membership, Session } from "../api/types";
import { isOpen, stateLabel, urgencyLabel, useNow } from "../lib/labels";
import { useApp } from "../state/app";
import { discardPendingReferral, updatePendingReferral, type useSync } from "../state/sync";
import { Icon, type IconName } from "./Icon";
import { DeskDashboard, IncomingAlarm, IncomingReferral } from "./HospitalDesk";
import { DeliveryForm, FlagReview, ReferralsList, SyncCentre } from "./NurseScreens";
import { ReferForm } from "./ReferForm";
import { Community } from "../community/Community";
import { EditMother } from "./EditMother";
import { TextAllMothers } from "./TextAllMothers";
import { MessageComposer } from "./MessageComposer";
import { OtherFacility, SharedRecordView } from "./OtherFacility";
import { ReferralStatus } from "./ReferralStatus";
import { RegisterForm } from "./RegisterForm";
import { VisitForm } from "./VisitForm";

type Sync = ReturnType<typeof useSync>;
type Page =
  | { name: "dashboard" }
  | { name: "desk" }
  | { name: "mothers"; query?: string; status?: StatusFilter }
  | { name: "mother"; id: string; tab?: Tab }
  | { name: "visit"; id: string }
  | { name: "refer"; id: string }
  | { name: "delivery"; id: string }
  | { name: "flag"; id: string; flagId: string }
  | { name: "register" }
  | { name: "referrals" }
  | { name: "tracker"; referralId: string }
  | { name: "incoming"; referralId: string }
  | { name: "sync" }
  | { name: "other" }
  | { name: "community" }
  | { name: "shared"; id: string };
type StatusFilter = "all" | "due" | "overdue" | "flagged" | "high";
type Tab = "overview" | "visits" | "referrals" | "messages";

/** Message log: how each delivery status is shown. A real SMS waits as Sending until the worker has handed it to the gateway. */
const MSG_CHIP: Record<string, [label: string, cls: string]> = {
  QUEUED: ["Sending", "rd-chip--amber"], SENT: ["Sent", "rd-chip--green"], DELIVERED: ["Delivered", "rd-chip--green"],
  FAILED: ["Failed", "rd-chip--red"], FAILED_RETRIED: ["Retrying", "rd-chip--amber"], HELD_QUIET_HOURS: ["Held (quiet hours)", "rd-chip--grey"], SUPPRESSED: ["Not sent", "rd-chip--grey"],
};

const DAY = 86_400_000;
const PAGE_SIZE = 12;

const initials = (name: string) => name.split(/\s+/).map((p) => p[0]).slice(0, 2).join("").toUpperCase();
const facilityName = (id: string) => facilities.find((f) => f.id === id)?.name ?? "Facility";
const motherId = (m: MotherDto) => m.careId ?? m.code;
/** "10.899999 g/dL" -> "10.9 g/dL": results are shown to one decimal place. */
const tidy = (s: string) => s.replace(/(\d+\.\d)\d+/g, "$1");
/** The schedule gives a date; say "Today" or a short date instead of 2026-12-12. */
const dayLabel = (d: string) => {
  const t = Date.parse(d.length === 10 ? `${d}T00:00:00` : d);
  if (Number.isNaN(t)) return d;
  return new Date(t).toDateString() === new Date().toDateString() ? "Today" : new Date(t).toLocaleDateString("en-GB", { day: "numeric", month: "short" });
};

/** Gestational age in whole weeks from the due date (LMP = EDD - 280 days); null once delivered or out of range. */
function weeksOf(m: MotherDto, now = Date.now()): number | null {
  if (m.delivered || !m.eddIso) return null;
  const w = Math.floor((now - (Date.parse(`${m.eddIso}T00:00:00Z`) - 280 * DAY)) / (7 * DAY));
  return w >= 1 && w <= 44 ? w : null;
}

/** Risk is always icon plus word, never colour alone. */
function riskChip(risk: MotherDto["risk"]) {
  if (risk === "high") return <span className="rd-chip rd-chip--red rd-chip--risk"><Icon name="alert" size={12} />High</span>;
  if (risk === "medium") return <span className="rd-chip rd-chip--amber rd-chip--risk"><Icon name="clock" size={12} />Moderate</span>;
  return <span className="rd-chip rd-chip--green rd-chip--risk"><Icon name="check" size={12} />Low</span>;
}

function dueChip(m: MotherDto) {
  if (m.delivered) return <span className="rd-chip rd-chip--grey">Delivered</span>;
  if (m.dueStatus === "OVERDUE") return <span className="rd-chip rd-chip--red">Overdue</span>;
  if (m.dueStatus === "DUE") return <span className="rd-chip rd-chip--amber">Due today</span>;
  return <span className="rd-chip rd-chip--grey">On track</span>;
}

/** Short, plain names for flags ("Hb not done") so the nurse sees the reason at a glance. */
function flagLabel(f: MotherDto["flags"][number]): string {
  if (f.ruleCode === "MISSING_HB") return "Hb not done";
  return f.message.length > 28 ? `${f.message.slice(0, 26)}…` : f.message;
}

function attentionReasons(m: MotherDto) {
  const out: { label: string; tone: "red" | "amber" }[] = m.flags.map((f) => ({ label: flagLabel(f), tone: f.severity === "HIGH" ? "red" : "amber" }));
  if (m.dueStatus === "OVERDUE") out.push({ label: "Missed visit", tone: "red" });
  else if (m.dueStatus === "DUE") out.push({ label: "Visit due today", tone: "amber" });
  return out;
}

function attentionScore(m: MotherDto) {
  return m.flags.reduce((s, f) => s + (f.severity === "HIGH" ? 4 : 2), 0) + (m.dueStatus === "OVERDUE" ? 3 : m.dueStatus === "DUE" ? 1 : 0) + (m.risk === "high" ? 1 : 0);
}

export function NurseWorkspace({ session, membership, mothers, referrals, pending, summary, offline, sync, onSignOut }: {
  session: Session;
  membership: Membership;
  mothers: MotherDto[];
  referrals: ReferralDto[];
  pending: ReferralDto[];
  summary?: HomeSummaryWire;
  offline: boolean;
  sync: Sync;
  onSignOut: () => void;
}) {
  const qc = useQueryClient();
  const { key } = useApp();
  const [page, setPage] = useState<Page>({ name: "dashboard" });
  const facilityId = membership.facilityId;
  const outgoing = referrals.filter((r) => r.fromFacilityId === facilityId);
  const activeRefs = outgoing.filter((r) => isOpen(r) || r.notYetSent);
  const mother = "id" in page ? mothers.find((m) => m.id === page.id) : undefined;
  // Doctors and nurses work the same app: both can register, refer, and receive referrals (Incoming).
  const desk = membership.role === "CLINICAL";
  const waitingHere = referrals.filter((r) => r.toFacilityId === facilityId && isOpen(r)).length;
  const openReferral = (r: ReferralDto) => go(r.toFacilityId === facilityId ? { name: "incoming", referralId: r.id } : { name: "tracker", referralId: r.id });

  const go = (p: Page) => { setPage(p); window.scrollTo({ top: 0 }); };
  const openMother = (id: string, tab?: Tab) => go({ name: "mother", id, tab });

  const nav: { label: string; icon: IconName; page: Page; active: boolean; count?: number }[] = [
    { label: "Dashboard", icon: "grid", page: { name: "dashboard" }, active: page.name === "dashboard" },
    { label: "Incoming", icon: "hospital", page: { name: "desk" }, active: page.name === "desk" || page.name === "incoming", count: waitingHere || undefined },
    { label: "Mothers", icon: "users", page: { name: "mothers" }, active: ["mothers", "mother", "visit", "refer", "delivery", "flag"].includes(page.name) },
    { label: "Register mother", icon: "plus", page: { name: "register" }, active: page.name === "register" },
    { label: "Referrals", icon: "arrows", page: { name: "referrals" }, active: page.name === "referrals" || page.name === "tracker", count: activeRefs.length || undefined },
    { label: "Community", icon: "users", page: { name: "community" }, active: page.name === "community" },
    { label: "Other facility", icon: "search", page: { name: "other" }, active: page.name === "other" || page.name === "shared" },
    { label: "Sync centre", icon: "sync", page: { name: "sync" }, active: page.name === "sync", count: pending.length || undefined },
  ];

  const title = ({
    dashboard: "Dashboard", desk: "Incoming referrals", incoming: "Incoming referral", mothers: "Mothers", mother: mother?.name ?? "Mother", visit: "Record ANC visit", refer: "Refer to hospital",
    delivery: "Delivery record", flag: "Flag", register: "Register a mother", referrals: "Referrals", tracker: "Referral status", sync: "Sync centre", other: "Records from another facility", shared: "Shared record", community: "Community",
  } as const)[page.name];
  const hour = new Date().getHours();
  const greeting = `${hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening"}, ${session.user.name.replace(/^(Dr|Sr)\.\s*/, desk ? "Dr. " : "").split(" ").slice(0, desk ? 2 : 1).join(" ")}`;

  return (
    <div className="rd rd-shell">
      <aside className="rd-side">
        <div className="rd-brand">
          <span className="rd-brand__mark"><img src="/logo-mark.svg" alt="" /></span>
          <div><strong>MamaCare</strong><small>{membership.facilityName}</small></div>
        </div>
        <nav className="rd-nav" aria-label="Main">
          {nav.map((n) => (
            <button key={n.label} type="button" aria-current={n.active ? "page" : undefined} onClick={() => go(n.page)}>
              <Icon name={n.icon} />{n.label}{n.count ? <span className="rd-nav__count">{n.count}</span> : null}
            </button>
          ))}
        </nav>
        <div className="rd-side__foot">
          <div className="rd-facility"><strong>{membership.facilityName}</strong>{desk ? "Maternity" : "Antenatal and referral desk"}</div>
          <div className="rd-user">
            <span className="rd-avatar">{initials(session.user.name)}</span>
            <div><strong>{session.user.name}</strong><small>{desk ? "Clinician" : "Nurse"}</small></div>
            <button type="button" className="rd-btn rd-btn--ghost rd-btn--sm" onClick={onSignOut} title="Sign out" aria-label="Sign out"><Icon name="logout" /></button>
          </div>
        </div>
      </aside>

      <div className="rd-main">
        <header className="rd-top">
          <div>
            <h1>{title}</h1>
            {page.name === "dashboard" && <div className="rd-top__sub">{greeting} · {new Date().toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "short", year: "numeric" })}</div>}
          </div>
          <div className="rd-top__right">
            {offline && <span className="rd-offline">Offline</span>}
            <form className="rd-search" role="search" onSubmit={(e) => { e.preventDefault(); const q = String(new FormData(e.currentTarget).get("q") ?? ""); go({ name: "mothers", query: q }); }}>
              <Icon name="search" size={16} />
              <input name="q" placeholder="Search name, phone or MC- ID" aria-label="Search mothers" />
            </form>
          </div>
        </header>

        <main className="rd-content">
          {page.name === "dashboard" && <IncomingAlarm referrals={referrals} facilityId={facilityId} onOpen={(id) => go({ name: "incoming", referralId: id })} />}
          {page.name === "desk" && (
            <DeskDashboard referrals={referrals} facilityId={facilityId} facility={membership.facilityName}
              onOpen={(id) => go({ name: "incoming", referralId: id })} onArrive={async (id) => { await sync.arrive(id); await qc.invalidateQueries(); }}
              onAll={() => go({ name: "referrals" })} />
          )}
          {page.name === "incoming" && (
            <IncomingReferral key={page.referralId} id={page.referralId} offline={offline} onBack={() => go({ name: "desk" })}
              onAcknowledge={async () => { await sync.acknowledge(page.referralId); await qc.invalidateQueries(); }}
              onArrive={async () => { await sync.arrive(page.referralId); await qc.invalidateQueries(); }}
              onClose={async (outcome, result) => { await sync.close(page.referralId, { outcome, result }); await qc.invalidateQueries(); }} />
          )}
          {page.name === "dashboard" && (
            <Dashboard mothers={mothers} summary={summary} activeRefs={activeRefs} onOpenMother={openMother} onRecordVisit={(id) => go({ name: "visit", id })}
              onMothers={(status) => go({ name: "mothers", status })} onRegister={() => go({ name: "register" })}
              onReferrals={() => go({ name: "referrals" })} onTrack={(id) => go({ name: "tracker", referralId: id })} onSync={() => go({ name: "sync" })} />
          )}
          {page.name === "mothers" && (
            <MothersTable facilityId={facilityId} key={`${page.query ?? ""}|${page.status ?? "all"}`} mothers={mothers} initialQuery={page.query ?? ""} initialStatus={page.status ?? "all"}
              onOpen={openMother} onRegister={() => go({ name: "register" })} />
          )}
          {page.name === "mother" && mother && (
            <MotherProfile mother={mother} tab={page.tab ?? "overview"} referrals={referrals.filter((r) => r.motherId === mother.id)}
              onTab={(tab) => setPage({ name: "mother", id: mother.id, tab })} onBack={() => go({ name: "mothers" })}
              onVisit={() => go({ name: "visit", id: mother.id })} onRefer={() => go({ name: "refer", id: mother.id })}
              onDelivery={() => go({ name: "delivery", id: mother.id })} onFlag={(flagId) => go({ name: "flag", id: mother.id, flagId })}
              onTrack={(id) => go({ name: "tracker", referralId: id })} />
          )}
          {page.name === "visit" && mother && (
            <VisitForm key={mother.id} mother={mother} offline={offline} onBack={() => openMother(mother.id)} onRefer={() => go({ name: "refer", id: mother.id })}
              onSave={(observations) => sync.saveVisit(mother.id, observations)} />
          )}
          {page.name === "refer" && mother && (
            <ReferForm key={mother.id} mother={mother} fromFacilityId={facilityId} offline={offline} onCancel={() => openMother(mother.id)}
              onSend={async (form) => {
                const id = await sync.createReferral({ motherId: mother.id, fromFacilityId: facilityId, toFacilityId: form.toFacilityId, reason: form.reason, urgency: form.urgency, reportBy: form.reportBy });
                go({ name: "tracker", referralId: id });
              }} />
          )}
          {page.name === "delivery" && mother && (
            <DeliveryForm key={mother.id} mother={mother} defaultPlace={membership.facilityName} offline={offline} onBack={() => openMother(mother.id)} onSave={(req) => sync.recordDelivery(mother.id, req)} />
          )}
          {page.name === "flag" && mother && (
            <FlagPage flagId={page.flagId} offline={offline} onBack={() => openMother(mother.id)}
              onAcknowledge={async (id) => { await sync.acknowledgeFlag(id); await qc.invalidateQueries(); }}
              onRecordHb={async (value) => {
                await sync.recordObservation(mother.id, { id: uuidv7(), idemKey: uuidv7(), code: "HB", value, unit: "g/dL", clientTime: new Date().toISOString() });
                await qc.invalidateQueries();
                openMother(mother.id);
              }}
              onRefer={() => go({ name: "refer", id: mother.id })} />
          )}
          {page.name === "register" && (
            <RegisterForm mothers={mothers} offline={offline} onCancel={() => go({ name: "mothers" })} onSubmit={(req) => sync.registerMother(req)}
              onOpen={(id) => openMother(id)} onRecordVisit={(id) => go({ name: "visit", id })} />
          )}
          {page.name === "referrals" && (
            <ReferralsList referrals={referrals} facilityId={facilityId} preferIncoming={desk} onOpen={(id) => { const r = referrals.find((x) => x.id === id); if (r) openReferral(r); }}
              onArrive={async (id) => { await sync.arrive(id); }} onClose={async (id, result) => { await sync.close(id, { outcome: "CLOSED", result }); }} />
          )}
          {page.name === "tracker" && (() => {
            const r = referrals.find((x) => x.id === page.referralId);
            return (
              r ? <ReferralStatus referral={r} offline={offline} onRetry={() => void sync.syncNow()} fromHere={r.fromFacilityId === facilityId} facilityName={membership.facilityName}
                    canManage={r.fromFacilityId === facilityId}
                    onCancel={async (reason) => {
                      if (r.notYetSent) { await discardPendingReferral(r.id); void qc.invalidateQueries(); go({ name: "referrals" }); }
                      else await sync.cancelReferral(r.id, reason);
                    }}
                    onEdit={async (patch) => {
                      if (r.notYetSent) { if (!key) throw new Error("Phone is locked"); await updatePendingReferral(key, r.id, patch); void qc.invalidateQueries(); await sync.syncNow(); }
                      else await sync.amendReferral(r.id, patch.reason);
                    }}
                    onCameBack={async () => {
                      // Nobody answered yet: close as unacknowledged. Answered: close as did not arrive. Either way the record stays.
                      const acked = r.state === "ACKNOWLEDGED";
                      await sync.close(r.id, { outcome: acked ? "CLOSED_NOT_ARRIVED" : "CLOSED_UNACKNOWLEDGED", result: `Returned to ${membership.facilityName}` });
                      await qc.invalidateQueries();
                    }} onBack={() => go({ name: "referrals" })} onOpenMother={() => openMother(r.motherId)} />
                : <Legacy onBack={() => go({ name: "referrals" })} backLabel="Referrals"><p className="rd-muted">Referral not found.</p></Legacy>
            );
          })()}
          {page.name === "community" && <Community staff />}
          {page.name === "other" && <OtherFacility facilityId={facilityId} onOpen={(id) => go({ name: "shared", id })} />}
          {page.name === "shared" && <SharedRecordView motherId={page.id} onBack={() => go({ name: "other" })} />}
          {page.name === "sync" && (
            <SyncCentre pendingCount={pending.length} onSyncNow={() => void sync.syncNow()} onSignOut={onSignOut}
              nameOf={(id) => mothers.find((m) => m.id === id)?.name ?? "Mother"} />
          )}
        </main>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ dashboard */

function Dashboard({ mothers, summary, activeRefs, onOpenMother, onRecordVisit, onMothers, onRegister, onReferrals, onTrack, onSync }: {
  mothers: MotherDto[]; summary?: HomeSummaryWire; activeRefs: ReferralDto[];
  onOpenMother: (id: string, tab?: Tab) => void; onRecordVisit: (id: string) => void; onMothers: (s: StatusFilter) => void; onRegister: () => void;
  onReferrals: () => void; onTrack: (id: string) => void; onSync: () => void;
}) {
  const due = summary?.counts.dueToday ?? mothers.filter((m) => m.dueStatus === "DUE").length;
  const overdue = summary?.counts.overdue ?? mothers.filter((m) => m.dueStatus === "OVERDUE").length;
  const flagged = summary?.counts.flagged ?? mothers.filter((m) => m.flags.length > 0).length;
  const attention = useMemo(
    () => mothers.filter((m) => !m.delivered && attentionScore(m) > 0).sort((a, b) => attentionScore(b) - attentionScore(a)).slice(0, 8),
    [mothers],
  );

  return (
    <>
      {activeRefs.length > 0 && <ActiveStrip refs={activeRefs} onTrack={onTrack} />}
      <div className="rd-stats">
        <StatCard icon="calendar" label="Due today" value={due} hint="Antenatal visits scheduled today" onClick={() => onMothers("due")} />
        <StatCard icon="clock" label="Overdue" value={overdue} hint="Missed their last visit" tone={overdue ? "red" : undefined} onClick={() => onMothers("overdue")} />
        <StatCard icon="alert" label="Need follow-up" value={flagged} hint="Mothers with open flags" tone={flagged ? "amber" : undefined} onClick={() => onMothers("flagged")} />
        <StatCard icon="arrows" label="Referrals in progress" value={activeRefs.length} hint="Waiting for the hospital" onClick={onReferrals} />
      </div>

      <div className="rd-grid-2">
        <section className="rd-card">
          <div className="rd-card__head">
            <div><h2>Needs attention today</h2><p>Flags, missed visits and visits due, most urgent first.</p></div>
            <button type="button" className="rd-btn rd-btn--outline rd-btn--sm" onClick={() => onMothers("all")}>All mothers</button>
          </div>
          {attention.length === 0 ? <div className="rd-empty">Nothing needs attention right now.</div> : (
            <div className="rd-table-wrap">
              <table className="rd-table">
                <thead><tr><th>Mother</th><th>Weeks</th><th>Why</th><th>Last BP</th><th className="rd-right">Action</th></tr></thead>
                <tbody>
                  {attention.map((m) => (
                    <tr key={m.id} onClick={() => onOpenMother(m.id)}>
                      <td><div className="rd-person"><strong>{m.name}</strong><small className="rd-mono">{motherId(m)} · {m.village}</small></div></td>
                      <td>{weeksOf(m) ?? "—"}</td>
                      <td><div className="rd-chips">{attentionReasons(m).map((r) => <span key={r.label} className={`rd-chip rd-chip--${r.tone}`}>{r.label}</span>)}</div></td>
                      <td className="rd-mono">{m.latestBp === "n/a" ? "—" : m.latestBp}</td>
                      <td className="rd-right"><button type="button" className="rd-btn rd-btn--outline rd-btn--sm" onClick={(e) => { e.stopPropagation(); onOpenMother(m.id); }}>Open</button></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <div className="rd-stack">
          <section className="rd-card">
            <div className="rd-card__head"><h2>Quick actions</h2></div>
            <div className="rd-card__body rd-actions">
              <button type="button" className="rd-btn rd-btn--primary" onClick={onRegister}><Icon name="plus" />Register mother</button>
              <button type="button" className="rd-btn rd-btn--outline" onClick={() => onMothers("due")}><Icon name="calendar" />Today's visits</button>
              <button type="button" className="rd-btn rd-btn--outline" onClick={onReferrals}><Icon name="arrows" />Referrals</button>
              <button type="button" className="rd-btn rd-btn--outline" onClick={onSync}><Icon name="sync" />Sync centre</button>
            </div>
          </section>

          <section className="rd-card">
            <div className="rd-card__head"><div><h2>Referrals you sent</h2><p>Live from the server.</p></div></div>
            {activeRefs.length === 0 ? <div className="rd-empty">No referral sent from here is open.</div> : (
              <div className="rd-list">{activeRefs.slice(0, 4).map((r) => <LiveReferral key={r.id} r={r} onClick={() => onTrack(r.id)} />)}</div>
            )}
          </section>

          {summary && summary.today.length > 0 && (
            <section className="rd-card">
              <div className="rd-card__head"><h2>Today's schedule</h2></div>
              <div className="rd-list">
                {summary.today.slice(0, 5).map((t) => (
                  <div className="rd-list__row" key={t.motherId + t.label}>
                    <button type="button" className="rd-list__item" onClick={() => onOpenMother(t.motherId)} title={dayLabel(t.time)}>
                      <span className="rd-avatar">{initials(t.name)}</span>
                      <div className="rd-person"><strong>{t.name}</strong><small>{t.label} · {dayLabel(t.time)}</small></div>
                    </button>
                    <button type="button" className="rd-btn rd-btn--outline rd-btn--sm" onClick={() => onRecordVisit(t.motherId)}>Record visit</button>
                  </div>
                ))}
              </div>
            </section>
          )}
        </div>
      </div>
    </>
  );
}

function StatCard({ icon, label, value, hint, tone, onClick }: { icon: IconName; label: string; value: number; hint: string; tone?: "red" | "amber"; onClick: () => void }) {
  return (
    <button type="button" className={`rd-stat ${tone ? `rd-stat--${tone}` : ""}`} onClick={onClick}>
      <span className="rd-stat__label"><span className="rd-stat__icon"><Icon name={icon} size={16} /></span>{label}</span>
      <span className="rd-stat__value">{value}</span>
      <span className="rd-stat__hint">{hint}</span>
    </button>
  );
}

/** One live referral: where it is in the escalation chain, with a countdown from the server's next due time. */
/** Urgent things first: every referral still waiting, with a live clock, above everything else. */
function ActiveStrip({ refs, onTrack }: { refs: ReferralDto[]; onTrack: (id: string) => void }) {
  const now = useNow(500);
  const clock = (ms: number) => { const t = Math.max(0, Math.floor(ms / 1000)); return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, "0")}`; };
  return (
    <section className="rd-active" aria-label="Active referrals">
      <div className="rd-active__label"><span className="rd-esc__pulse" aria-hidden="true" />Active referrals</div>
      <div className="rd-active__list">
        {refs.map((r) => {
          const tone = r.notYetSent ? "grey" : (r.level ?? 1) >= 3 ? "red" : (r.level ?? 1) >= 2 ? "amber" : "red";
          return (
            <button type="button" key={r.id} className={`rd-active__item rd-active__item--${tone}`} onClick={() => onTrack(r.id)}>
              <span><strong>{r.motherName}</strong><small>{r.notYetSent ? "Saved · sends when connected" : `To ${facilityName(r.toFacilityId)} · level ${r.level ?? 1}`}</small></span>
              <time>{r.notYetSent ? "—" : clock(now - r.dispatchedAt)}</time>
            </button>
          );
        })}
      </div>
    </section>
  );
}

function LiveReferral({ r, onClick }: { r: ReferralDto; onClick: () => void }) {
  const now = useNow(500);
  const acked = !!r.acknowledgedAt;
  const level = r.level ?? 1;
  const secs = r.nextDueAt ? Math.max(0, Math.ceil((r.nextDueAt - now) / 1000)) : null;
  return (
    <button type="button" className="rd-list__item" onClick={onClick} style={{ display: "block" }}>
      <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
        <div className="rd-person"><strong>{r.motherName ?? "Mother"}</strong><small>To {facilityName(r.toFacilityId)} · {urgencyLabel(r.urgency)}</small></div>
        <span className={`rd-chip ${acked ? "rd-chip--green" : r.notYetSent ? "rd-chip--grey" : "rd-chip--amber"}`}>{stateLabel(r)}</span>
      </div>
      {!r.notYetSent && (
        <>
          <div className={`rd-ladder ${acked ? "rd-ladder--done" : ""}`}>{[1, 2, 3, 4].map((l) => <span key={l} className={l <= level ? "on" : ""} />)}</div>
          <small className="rd-muted">{acked ? "The hospital has acknowledged." : `Level ${level} of 4${secs !== null ? ` · next alert in ${secs}s` : ""}`}</small>
        </>
      )}
    </button>
  );
}

/* ------------------------------------------------------------------ mothers table */

function MothersTable({ mothers, facilityId, initialQuery, initialStatus, onOpen, onRegister }: {
  facilityId: string;
  mothers: MotherDto[]; initialQuery: string; initialStatus: StatusFilter; onOpen: (id: string) => void; onRegister: () => void;
}) {
  const [query, setQuery] = useState(initialQuery);
  const [status, setStatus] = useState<StatusFilter>(initialStatus);
  const [pageNo, setPageNo] = useState(0);

  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    const digits = q.replace(/\D/g, "");
    return mothers
      .filter((m) => status === "all" || (status === "due" && m.dueStatus === "DUE") || (status === "overdue" && m.dueStatus === "OVERDUE")
        || (status === "flagged" && m.flags.length > 0) || (status === "high" && m.risk === "high"))
      .filter((m) => !q || m.name.toLowerCase().includes(q) || m.village.toLowerCase().includes(q) || m.code.toLowerCase().includes(q)
        || (m.careId ?? "").toLowerCase().includes(q) || (digits.length >= 3 && m.phone.replace(/\D/g, "").includes(digits)))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [mothers, query, status]);
  const [texting, setTexting] = useState(false);
  const pages = Math.max(1, Math.ceil(rows.length / PAGE_SIZE));
  const current = Math.min(pageNo, pages - 1);
  const shown = rows.slice(current * PAGE_SIZE, current * PAGE_SIZE + PAGE_SIZE);

  return (
    <>
      <div className="rd-toolbar">
        <div className="rd-search">
          <Icon name="search" size={16} />
          <input value={query} onChange={(e) => { setQuery(e.target.value); setPageNo(0); }} placeholder="Name, phone, village or MC- ID" aria-label="Filter mothers" autoFocus={!!initialQuery} />
        </div>
        <select value={status} onChange={(e) => { setStatus(e.target.value as StatusFilter); setPageNo(0); }} aria-label="Filter by status">
          <option value="all">All mothers</option>
          <option value="due">Due today</option>
          <option value="overdue">Overdue</option>
          <option value="flagged">With open flags</option>
          <option value="high">High risk</option>
        </select>
        <button type="button" className="rd-btn rd-btn--outline" onClick={() => setTexting(true)}><Icon name="bell" />Text all mothers</button>
        <button type="button" className="rd-btn rd-btn--primary" onClick={onRegister}><Icon name="plus" />Register mother</button>
      </div>
      {texting && <TextAllMothers facilityId={facilityId} onClose={() => setTexting(false)} />}

      <section className="rd-card">
        <div className="rd-table-wrap">
          <table className="rd-table">
            <thead>
              <tr><th>MamaCare ID</th><th>Name</th><th>Age</th><th>Weeks</th><th>Next visit</th><th>Last BP</th><th>Hb</th><th>Risk</th><th className="rd-right">Action</th></tr>
            </thead>
            <tbody>
              {shown.map((m) => (
                <tr key={m.id} onClick={() => onOpen(m.id)}>
                  <td className="rd-mono rd-muted rd-nowrap">{motherId(m)}</td>
                  <td><div className="rd-person"><strong>{m.name}</strong><small>{m.village}{m.flags.length ? ` · ${m.flags.length} flag${m.flags.length > 1 ? "s" : ""}` : ""}</small></div></td>
                  <td>{m.age}</td>
                  <td>{weeksOf(m) ?? "—"}</td>
                  <td>{dueChip(m)}</td>
                  <td className="rd-mono">{m.latestBp === "n/a" ? "—" : m.latestBp}</td>
                  <td className="rd-nowrap">{m.latestHb.endsWith("g/dL") ? <span className="rd-mono">{tidy(m.latestHb)}</span> : <span className="rd-chip rd-chip--amber">{m.latestHb}</span>}</td>
                  <td>{riskChip(m.risk)}</td>
                  <td className="rd-right"><button type="button" className="rd-btn rd-btn--outline rd-btn--sm" onClick={(e) => { e.stopPropagation(); onOpen(m.id); }}>View</button></td>
                </tr>
              ))}
            </tbody>
          </table>
          {shown.length === 0 && <div className="rd-empty">No mothers match. Try another name or ID, or register a new mother.</div>}
        </div>
      </section>

      <div className="rd-pager">
        <span>{rows.length === 0 ? "No mothers" : `Showing ${current * PAGE_SIZE + 1}–${current * PAGE_SIZE + shown.length} of ${rows.length} mothers`}</span>
        <div className="rd-pager__btns">
          <button type="button" className="rd-btn rd-btn--outline rd-btn--sm" disabled={current === 0} onClick={() => setPageNo(current - 1)}><Icon name="back" size={14} />Previous</button>
          <button type="button" className="rd-btn rd-btn--outline rd-btn--sm" disabled={current >= pages - 1} onClick={() => setPageNo(current + 1)}>Next<Icon name="chevron" size={14} /></button>
        </div>
      </div>
    </>
  );
}

/* ------------------------------------------------------------------ mother profile */

const RESULT_NAMES: Record<string, string> = {
  BP_SYSTOLIC: "BP systolic", BP_DIASTOLIC: "BP diastolic", HB: "Haemoglobin", WEIGHT_KG: "Weight", HIV: "HIV test", SYPHILIS: "Syphilis test",
  URINE_PROTEIN: "Urine protein", BLOOD_GLUCOSE: "Blood sugar", IPTP_DOSE: "Malaria prevention (IPTp)", TETANUS_DOSE: "Tetanus vaccine",
  FETAL_HEART_RATE: "Baby's heart rate", FUNDAL_HEIGHT_CM: "Fundal height",
};
const QUAL: Record<string, string> = { NEGATIVE: "Negative", POSITIVE: "Positive", TRACE: "Trace", PLUS_1: "+1", PLUS_2: "+2", PLUS_3: "+3" };

function resultText(r: ResultWire): string {
  if (r.status === "PENDING") return "Result pending";
  if (r.status === "NOT_PERFORMED") return "Not done";
  if (r.qualitative) return QUAL[r.qualitative] ?? r.qualitative;
  if (r.code === "IPTP_DOSE" || r.code === "TETANUS_DOSE") return `Dose ${r.value}`;
  return tidy(`${r.value ?? "—"}${r.unit ? ` ${r.unit}` : ""}`);
}

function MotherProfile({ mother: m, tab, referrals, onTab, onBack, onVisit, onRefer, onDelivery, onFlag, onTrack }: {
  mother: MotherDto; tab: Tab; referrals: ReferralDto[]; onTab: (t: Tab) => void; onBack: () => void; onVisit: () => void; onRefer: () => void;
  onDelivery: () => void; onFlag: (flagId: string) => void; onTrack: (referralId: string) => void;
}) {
  const weeks = weeksOf(m);
  const pct = weeks ? Math.min(100, (weeks / 40) * 100) : m.delivered ? 100 : 0;
  const results = (m.latestResults ?? []).filter((r) => r.code !== "BP_SYSTOLIC" && r.code !== "BP_DIASTOLIC");
  const timelineQ = useQuery({ queryKey: ["timeline", m.id], queryFn: () => api.timeline(m.id), enabled: tab === "visits" || tab === "overview" });
  const msgQ = useQuery({ queryKey: ["messages", m.id], queryFn: () => api.listMessages(m.id), enabled: tab === "messages" });
  const active = referrals.find((r) => isOpen(r) || r.notYetSent);
  const [editing, setEditing] = useState(false);

  return (
    <>
      <button type="button" className="rd-back" onClick={onBack}><Icon name="back" size={16} />Mothers</button>

      {editing && <EditMother motherId={m.id} onClose={() => setEditing(false)} />}
      <section className="rd-card">
        <div className="rd-profile">
          <span className="rd-avatar">{initials(m.name)}</span>
          <div>
            <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 10 }}>
              <h2 style={{ fontSize: 20 }}>{m.name}</h2>{riskChip(m.risk)}{dueChip(m)}
            </div>
            <div className="rd-profile__meta">
              <span className="rd-mono">{motherId(m)}</span><span>{m.age} years</span><span>G{m.gravida}</span><span>{m.village}</span><span>{m.phone ? formatPhone(m.phone) : "No phone"}</span>
            </div>
          </div>
          <div className="rd-profile__actions">
            <button type="button" className="rd-btn rd-btn--outline" onClick={() => setEditing(true)}><Icon name="edit" />Edit</button>
            {!m.delivered && <button type="button" className="rd-btn rd-btn--outline" onClick={onDelivery}>Record delivery</button>}
            <button type="button" className="rd-btn rd-btn--outline" onClick={onRefer}><Icon name="arrows" />Refer</button>
            <button type="button" className="rd-btn rd-btn--primary" onClick={onVisit}><Icon name="plus" />Record visit</button>
          </div>
        </div>
        <div className="rd-progress">
          <div className="rd-progress__row">
            <span>{m.delivered ? <strong>Delivered</strong> : weeks ? <><strong>Week {weeks}</strong> of 40</> : "Pregnancy week unknown"}</span>
            <span>Due date <strong>{m.edd}</strong></span>
          </div>
          <div className="rd-progress__bar"><i style={{ width: `${pct}%` }} /></div>
          <div className="rd-progress__ticks"><span>1st trimester</span><span>2nd trimester</span><span>3rd trimester</span></div>
        </div>
        <div className="rd-facts">
          <div><small>ANC visits done</small><strong>{m.anc} of 8</strong></div>
          <div><small>Blood group</small><strong>{m.bloodGroup}</strong></div>
          <div><small>Last BP</small><strong className="rd-mono">{m.latestBp === "n/a" ? "Not recorded" : `${m.latestBp} mmHg`}</strong></div>
          <div><small>Next of kin</small><strong>{m.kin}</strong></div>
        </div>
      </section>

      {m.flags.map((f) => (
        <div key={f.id ?? f.ruleCode} className={`rd-alert ${f.severity === "HIGH" ? "rd-alert--red" : "rd-alert--amber"}`} role="status">
          <Icon name="alert" />
          <div>
            <strong>{f.kind === "UNRESOLVED" ? "A required result is missing" : f.message}</strong>
            <span style={{ fontSize: 13 }}>{f.kind === "UNRESOLVED" ? `${f.message}. ` : ""}Flags inform; you decide what to do.</span>
          </div>
          {f.id && <button type="button" className="rd-btn rd-btn--outline rd-btn--sm" onClick={() => onFlag(f.id!)}>Review</button>}
        </div>
      ))}

      {active && (
        <div className="rd-alert rd-alert--blue" role="status">
          <Icon name="arrows" />
          <div><strong>Referral to {facilityName(active.toFacilityId)}: {stateLabel(active)}</strong><span style={{ fontSize: 13 }}>{urgencyLabel(active.urgency)} · {active.reason}</span></div>
          <button type="button" className="rd-btn rd-btn--outline rd-btn--sm" onClick={() => onTrack(active.id)}>Track</button>
        </div>
      )}

      <section className="rd-card">
        <div className="rd-tabs" role="tablist">
          {([["overview", "Overview"], ["visits", "Visits and history"], ["referrals", `Referrals (${referrals.length})`], ["messages", "Messages"]] as const).map(([k, label]) => (
            <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => onTab(k)}>{label}</button>
          ))}
        </div>

        {tab === "overview" && (
          <div className="rd-card__body rd-stack">
            <div>
              <h3 style={{ marginBottom: 10 }}>Latest results</h3>
              {results.length === 0 ? <p className="rd-muted">No results recorded yet. Record a visit to add them.</p> : (
                <div className="rd-results">
                  {results.map((r) => (
                    <div key={r.code} className={`rd-result ${r.status !== "RECORDED" ? "rd-result--missing" : ""} ${r.code === "HIV" || r.code === "SYPHILIS" ? "rd-result--sensitive" : ""}`}>
                      <small>{RESULT_NAMES[r.code] ?? r.code}</small>
                      <strong>{resultText(r)}</strong>
                      <span>{new Date(r.at).toLocaleDateString("en-GB", { day: "numeric", month: "short" })}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
            <div>
              <h3 style={{ marginBottom: 6 }}>Recent activity</h3>
              <Timeline entries={(timelineQ.data ?? []).slice(0, 5)} loading={timelineQ.isPending} />
            </div>
          </div>
        )}

        {tab === "visits" && <div className="rd-card__body"><Timeline entries={timelineQ.data ?? []} loading={timelineQ.isPending} /></div>}

        {tab === "referrals" && (referrals.length === 0 ? <div className="rd-empty">No referrals for this mother.</div> : (
          <div className="rd-table-wrap">
            <table className="rd-table">
              <thead><tr><th>Sent</th><th>To</th><th>Urgency</th><th>Reason</th><th>Status</th></tr></thead>
              <tbody>
                {referrals.map((r) => (
                  <tr key={r.id} onClick={() => onTrack(r.id)}>
                    <td>{new Date(r.dispatchedAt).toLocaleDateString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}</td>
                    <td>{facilityName(r.toFacilityId)}</td>
                    <td>{urgencyLabel(r.urgency)}</td>
                    <td>{r.reason}</td>
                    <td><span className={`rd-chip ${r.acknowledgedAt ? "rd-chip--green" : isOpen(r) ? "rd-chip--amber" : "rd-chip--grey"}`}>{stateLabel(r)}</span></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ))}

        {tab === "messages" && <div className="rd-card__body"><MessageComposer motherId={m.id} firstName={m.name.split(" ")[0]!} /></div>}
        {tab === "messages" && (
          msgQ.isPending ? <div className="rd-empty">Loading…</div> : (msgQ.data ?? []).length === 0 ? <div className="rd-empty">No messages sent for this mother yet.</div> : (
            <div className="rd-table-wrap">
              <table className="rd-table">
                <thead><tr><th>When</th><th>To</th><th>Channel</th><th>Message</th><th>Status</th></tr></thead>
                <tbody>
                  {(msgQ.data ?? []).map((msg) => (
                    <tr key={msg.id} style={{ cursor: "default" }}>
                      <td>{new Date(msg.at).toLocaleDateString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}</td>
                      <td>{msg.to}</td>
                      <td>{msg.channel}</td>
                      <td>{msg.text}{msg.reason && <div className="rd-faint" style={{ fontSize: 12 }}>{msg.status === "FAILED" ? "Failed" : "Not sent"}: {msg.reason}</div>}</td>
                      <td><span className={`rd-chip ${MSG_CHIP[msg.status]?.[1] ?? "rd-chip--green"}`}>{MSG_CHIP[msg.status]?.[0] ?? "Sent"}</span></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        )}
      </section>
    </>
  );
}

const SHORT: Record<string, string> = {
  BP_SYSTOLIC: "BP (top)", BP_DIASTOLIC: "BP (bottom)", WEIGHT_KG: "weight", HB: "Hb", HIV: "HIV", SYPHILIS: "syphilis", URINE_PROTEIN: "urine protein",
  BLOOD_GLUCOSE: "blood sugar", IPTP_DOSE: "IPTp", TETANUS_DOSE: "tetanus", FETAL_HEART_RATE: "baby's heart rate", FUNDAL_HEIGHT_CM: "fundal height",
};
/** "BP_SYSTOLIC 104 mmHg, HIV NEGATIVE" -> "BP (top) 104 mmHg, HIV negative". */
function plainDetail(detail: string): string {
  return tidy(detail)
    .replace(/\b[A-Z][A-Z_]+[A-Z]\b/g, (code) => SHORT[code] ?? (QUAL[code] ? QUAL[code]!.toLowerCase() : code === "ELEVATED" ? "Watch" : code === "HIGH" ? "High" : code));
}

function Timeline({ entries, loading }: { entries: { at: string; title: string; detail: string }[]; loading: boolean }) {
  if (loading) return <p className="rd-muted">Loading…</p>;
  if (entries.length === 0) return <p className="rd-muted">Nothing recorded yet.</p>;
  return (
    <div className="rd-timeline">
      {entries.map((t, i) => (
        <div className="rd-timeline__item" key={i}>
          <time>{new Date(t.at).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })}</time>
          <i aria-hidden="true" />
          <div><strong>{t.title}</strong><small>{plainDetail(t.detail)}</small></div>
        </div>
      ))}
    </div>
  );
}

/* ------------------------------------------------------------------ wrappers for existing forms */

function FlagPage({ flagId, offline, onBack, onAcknowledge, onRecordHb, onRefer }: {
  flagId: string; offline: boolean; onBack: () => void; onAcknowledge: (id: string) => Promise<void>; onRecordHb: (v: number) => Promise<void>; onRefer: () => void;
}) {
  const flagQ = useQuery({ queryKey: ["flag", flagId], queryFn: () => api.getFlag(flagId) });
  return (
    flagQ.data ? <FlagReview flag={flagQ.data} offline={offline} onBack={onBack} onAcknowledge={() => onAcknowledge(flagId)} onRecordHb={onRecordHb} onRefer={onRefer} />
      : <Legacy onBack={onBack} backLabel="Back to mother"><p className="rd-muted">Loading…</p></Legacy>
  );
}

/** Existing forms (visit, referral, registration...) inside the new layout until each is redesigned. */
function Legacy({ children, onBack, backLabel }: { children: React.ReactNode; onBack?: () => void; backLabel?: string }) {
  return (
    <>
      {onBack && <button type="button" className="rd-back" onClick={onBack}><Icon name="back" size={16} />{backLabel ?? "Back"}</button>}
      <section className="rd-card rd-legacy legacy-host">{children}</section>
    </>
  );
}
