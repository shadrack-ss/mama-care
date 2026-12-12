import { useState } from "react";
import type { MotherDto } from "../api";

export type MotherFilter = "all" | "due" | "overdue" | "flagged" | "unsent";

function status(m: MotherDto, unsent: boolean): { text: string; cls: string; filters: MotherFilter[] } {
  const hb = m.flags.find((f) => f.kind === "UNRESOLVED");
  if (unsent) return { text: "Not yet sent", cls: "tag--high", filters: ["unsent"] };
  if (hb) return { text: "Hb unresolved", cls: "tag--medium", filters: ["flagged"] };
  if (m.flags.length) return { text: "Flagged", cls: "tag--medium", filters: ["flagged"] };
  if (m.dueStatus === "OVERDUE") return { text: "Overdue visit", cls: "tag--high", filters: ["overdue"] };
  if (m.dueStatus === "DUE") return { text: "Due this week", cls: "tag--low", filters: ["due"] };
  return { text: "On track", cls: "tag--ok", filters: [] };
}

/** Mothers list with filter chips and search (Figma E2). */
export function MothersList({ mothers, unsentMotherIds, initial = "all", onOpen, onRegister }: {
  mothers: MotherDto[]; unsentMotherIds: Set<string>; initial?: MotherFilter; onOpen: (id: string) => void; onRegister: () => void;
}) {
  const [filter, setFilter] = useState<MotherFilter>(initial);
  const [q, setQ] = useState("");
  const rows = mothers.map((m) => ({ m, s: status(m, unsentMotherIds.has(m.id)) }));
  const count = (f: MotherFilter) => (f === "all" ? rows.length : rows.filter((r) => r.s.filters.includes(f) || (f === "flagged" && r.m.flags.length > 0) || (f === "due" && r.m.dueStatus === "DUE") || (f === "overdue" && r.m.dueStatus === "OVERDUE")).length);
  const shown = rows.filter((r) => {
    const inFilter = filter === "all" || r.s.filters.includes(filter) || (filter === "flagged" && r.m.flags.length > 0) || (filter === "due" && r.m.dueStatus === "DUE") || (filter === "overdue" && r.m.dueStatus === "OVERDUE");
    return inFilter && `${r.m.name} ${r.m.code} ${r.m.village}`.toLowerCase().includes(q.toLowerCase());
  });
  const chips: [MotherFilter, string][] = [["all", "All"], ["due", "Due"], ["overdue", "Overdue"], ["flagged", "Flagged"], ["unsent", "Unsent"]];
  return (
    <section>
      <div className="page-heading"><p className="eyebrow">Care registry</p><h1>Mothers</h1><p className="muted">{mothers.length} mothers in active care</p></div>
      <label className="search-label">Search mothers
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name, ID or village" />
      </label>
      <div className="chips" role="tablist" aria-label="Filter mothers">
        {chips.map(([f, label]) => (
          <button key={f} role="tab" aria-selected={filter === f} className={filter === f ? "on" : ""} onClick={() => setFilter(f)}>{label} {count(f)}</button>
        ))}
      </div>
      <div className="card list-card">
        {shown.length === 0 && <p className="empty">No mothers match.</p>}
        {shown.map(({ m, s }) => (
          <button className="mother-row" key={m.id} onClick={() => onOpen(m.id)}>
            <span className="avatar">{m.name.split(" ").map((n) => n[0]).join("")}</span>
            <span className="mother-main"><strong>{m.name}</strong><small>{m.age} y · G{m.gravida} · EDD {m.edd}</small></span>
            <span className={`tag ${s.cls}`}>{s.text}</span><span className="chevron">›</span>
          </button>
        ))}
      </div>
      <button className="fab" onClick={onRegister} aria-label="Register mother">+ Register</button>
    </section>
  );
}
