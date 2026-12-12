import { facilities, type ReferralDto } from "../api";
import { Button, SectionTitle, Stat } from "../components/ui";
import { formatDuration } from "../lib/labels";

const CHAIN = [
  ["Level 1", "T0", "Dr. Okello (on duty)"],
  ["Level 2", "T0 + 15 s", "Sr. Namatovu"],
  ["Level 3", "T0 + 30 s", "Dr. Byarugaba (in-charge)"],
  ["Level 4", "T0 + 45 s", "District fallback contact"],
  ["Repeat", "every 2 min", "Whole chain again"],
];

/** Minimum admin console for the demo (M6): time to acknowledge, chain, reset. Editing arrives with the API. */
export function Admin({ referrals, onReset }: { referrals: ReferralDto[]; onReset: () => Promise<void> }) {
  const acked = referrals.filter((r) => r.acknowledgedAt);
  const times = acked.map((r) => r.acknowledgedAt! - r.dispatchedAt);
  const avg = times.length ? times.reduce((a, b) => a + b, 0) / times.length : 0;
  const open = referrals.filter((r) => r.nextDueAt !== null).length;
  return (
    <section>
      <div className="page-heading"><p className="eyebrow">Admin console</p><h1>Dashboard</h1><p className="muted">Synthetic demo data.</p></div>
      <section className="stats">
        <Stat value={referrals.length} label="Referrals" hint="all facilities" />
        <Stat value={open} label="Awaiting acknowledgement" hint="right now" urgent={open > 0} />
        <Stat value={acked.length} label="Acknowledged" hint="so far" />
        <article className="stat-card"><strong>{times.length ? formatDuration(avg) : "n/a"}</strong><span>Average time to acknowledge</span><small>dispatch to first acknowledgement</small></article>
      </section>
      <SectionTitle title="Escalation chain: Nakasero HC IV" />
      <div className="card contacts">{CHAIN.map(([l, t, who], i) => <div key={l}><span>{i + 1}</span><p><strong>{l} · {t}</strong><small>{who}</small></p></div>)}</div>
      <SectionTitle title="Facilities" />
      <div className="card contacts">{facilities.map((f) => <div key={f.id}><span>{f.id}</span><p><strong>{f.name}</strong><small>{f.level} · {f.location}</small></p></div>)}</div>
      <SectionTitle title="Demo" />
      <Button variant="outline" onClick={() => { if (window.confirm("Restore the demo data to its starting state?")) void onReset(); }}>Reset demo data</Button>
    </section>
  );
}
