import type { HomeSummaryWire } from "@mama-care/shared";
import { Button } from "../components/ui";

/** Home with due, overdue, flagged and unsent (Figma E8). Counts come from the server; "unsent" is this phone's outbox. */
export function Home({ summary, unsent, name, facility, role, offline, onRegister, onOpenMother, onOpenReferral, onFilter }: {
  summary?: HomeSummaryWire; unsent: number; name: string; facility: string; role: string; offline: boolean;
  onRegister: () => void; onOpenMother: (id: string) => void; onOpenReferral: () => void; onFilter: (f: "due" | "overdue" | "flagged" | "unsent") => void;
}) {
  const hour = new Date().getHours();
  const greeting = hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening";
  const c = summary?.counts;
  const tiles: [string, number | string, "due" | "overdue" | "flagged" | "unsent", string][] = [
    ["Due today", c?.dueToday ?? "…", "due", ""],
    ["Overdue", c?.overdue ?? "…", "overdue", "tile-warn"],
    ["Flagged", c?.flagged ?? "…", "flagged", "tile-flag"],
    ["Unsent", unsent, "unsent", unsent ? "tile-urgent" : ""],
  ];
  return (
    <section>
      <div className="page-heading"><p className="eyebrow">{facility} · {role}</p><h1>{greeting}, {name}</h1>
        {offline && <p className="muted">Offline: counts are from the last sync.</p>}</div>
      <div className="home-tiles" aria-label="Overview">
        {tiles.map(([label, v, f, cls]) => (
          <button key={label} className={`home-tile ${cls}`} onClick={() => onFilter(f)}><strong>{v}</strong><span>{label}</span></button>
        ))}
      </div>
      {summary?.referralInProgress && (
        <button className="card progress-card" onClick={onOpenReferral}>
          <span className="eyebrow">Referral in progress</span>
          <strong>{summary.referralInProgress.motherName} → {summary.referralInProgress.toFacility}</strong>
          <small>{summary.referralInProgress.acknowledged ? "Acknowledged" : `Level ${summary.referralInProgress.level} alert · not acknowledged`}</small>
        </button>
      )}
      <h2 className="home-h2">Today</h2>
      <div className="card list-card">
        {(summary?.today ?? []).length === 0 && <p className="empty">Nothing scheduled.</p>}
        {(summary?.today ?? []).map((t) => (
          <button key={t.motherId} className="mother-row" onClick={() => onOpenMother(t.motherId)}>
            <span className="avatar">{t.name.split(" ").map((n) => n[0]).join("")}</span>
            <span className="mother-main"><strong>{t.name}</strong><small>{t.label} · {t.time}</small></span><span className="chevron">›</span>
          </button>
        ))}
      </div>
      <Button className="register-cta" onClick={onRegister}>Register mother</Button>
    </section>
  );
}
