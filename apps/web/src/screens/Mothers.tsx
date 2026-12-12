import { useEffect, useMemo, useRef, useState } from "react";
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


const PAGE = 30;
const norm = (t: string) => t.toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "");
const digits = (t: string) => t.replace(/\D/g, "");

/**
 * Every word typed must match somewhere in the mother's name, ID, village, next of kin or phone
 * (phones match on digits, so "0700 000 013" and "+256 700 000 013" both find her).
 */
export function matchesSearch(m: Pick<MotherDto, "name" | "code" | "village" | "kin" | "phone">, query: string): boolean {
  const words = norm(query).split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const hay = norm(`${m.name} ${m.code} ${m.village} ${m.kin}`);
  const phone = digits(m.phone);
  return words.every((w) => hay.includes(w) || (digits(w).length >= 3 && phone.includes(digits(w).replace(/^0/, ""))));
}

/** Mothers list with filter chips and search (Figma E2). */
export function MothersList({ mothers, unsentMotherIds, initial = "all", initialQuery = "", onOpen, onRegister }: {
  mothers: MotherDto[]; unsentMotherIds: Set<string>; initial?: MotherFilter; initialQuery?: string; onOpen: (id: string) => void; onRegister: () => void;
}) {
  const [filter, setFilter] = useState<MotherFilter>(initial);
  const [q, setQ] = useState(initialQuery);
  const [limit, setLimit] = useState(PAGE);
  const searchRef = useRef<HTMLInputElement>(null);
  useEffect(() => setLimit(PAGE), [q, filter]);
  // Press "/" anywhere on the list to jump to the search box.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "/" && !(e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement)) { e.preventDefault(); searchRef.current?.focus(); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  const inFilter = (r: { m: MotherDto; s: ReturnType<typeof status> }, f: MotherFilter) =>
    f === "all" || r.s.filters.includes(f) || (f === "flagged" && r.m.flags.length > 0) || (f === "due" && r.m.dueStatus === "DUE") || (f === "overdue" && r.m.dueStatus === "OVERDUE");
  const rows = useMemo(() => mothers.map((m) => ({ m, s: status(m, unsentMotherIds.has(m.id)) })), [mothers, unsentMotherIds]);
  const searched = useMemo(() => rows.filter((r) => matchesSearch(r.m, q)), [rows, q]);
  const count = (f: MotherFilter) => searched.filter((r) => inFilter(r, f)).length;
  const matches = searched.filter((r) => inFilter(r, filter));
  const shown = matches.slice(0, limit);
  const chips: [MotherFilter, string][] = [["all", "All"], ["due", "Due"], ["overdue", "Overdue"], ["flagged", "Flagged"], ["unsent", "Unsent"]];
  return (
    <section>
      <div className="search-bar" role="search">
        <span className="search-ico" aria-hidden="true">⌕</span>
        <input ref={searchRef} type="search" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search mothers"
          placeholder="Search name, ID, village or phone" autoComplete="off" />
        {q && <button type="button" className="search-clear" onClick={() => { setQ(""); searchRef.current?.focus(); }} aria-label="Clear search">×</button>}
      </div>
      <p className="search-count" aria-live="polite">
        {q || filter !== "all" ? `${matches.length} of ${mothers.length} mothers` : `${mothers.length} mothers`}
        {q && matches.length === 0 && " · try fewer words or part of a phone number"}
      </p>
      <div className="chips" role="tablist" aria-label="Filter mothers">
        {chips.map(([f, label]) => (
          <button key={f} role="tab" aria-selected={filter === f} className={filter === f ? "on" : ""} onClick={() => setFilter(f)}>{label} {count(f)}</button>
        ))}
      </div>
      <div className="card list-card">
        {matches.length === 0 && <p className="empty">No mothers match.</p>}
        {shown.map(({ m, s }) => (
          <button className="mother-row" key={m.id} onClick={() => onOpen(m.id)}>
            <span className="avatar">{m.name.split(" ").map((n) => n[0]).join("")}</span>
            <span className="mother-main"><strong>{m.name}</strong><small>{m.age} y · G{m.gravida} · EDD {m.edd}</small><small>{m.village} · {m.code}</small></span>
            <span className={`tag ${s.cls}`}>{s.text}</span><span className="chevron">›</span>
          </button>
        ))}
      </div>
      {matches.length > shown.length && (
        <button type="button" className="button button--outline show-more" onClick={() => setLimit((n) => n + PAGE)}>
          Show {Math.min(PAGE, matches.length - shown.length)} more ({matches.length - shown.length} not shown)
        </button>
      )}
      <button className="fab" onClick={onRegister} aria-label="Register mother">+ Register</button>
    </section>
  );
}
