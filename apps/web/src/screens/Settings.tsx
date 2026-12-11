import { useQuery } from "@tanstack/react-query";
import { notificationsSupported } from "../components/Alerts";
import { Button } from "../components/ui";
import { META, db } from "../lib/storage/db";
import { storageEstimate } from "../lib/storage/persist";
import { useApp } from "../state/app";
import { loadOutbox } from "../state/sync";
import { useState } from "react";

/** Sync centre (Figma D5): what is waiting to send, and the state of this phone. Demo controls sit below. */
export function Settings({ language, setLanguage, pendingCount, onSyncNow, onInbox, inboxCount, onSignOut, nameOf }: {
  language: string; setLanguage: (s: string) => void; pendingCount: number; onSyncNow: () => void;
  onInbox: () => void; inboxCount: number; onSignOut: () => void; nameOf: (motherId: string) => string;
}) {
  const { key, offline, simulatedOffline, setSimulatedOffline, membership, session, setFacility } = useApp();
  const [perm, setPerm] = useState(notificationsSupported() ? Notification.permission : "denied");
  const outbox = useQuery({ queryKey: ["outbox", pendingCount], queryFn: () => loadOutbox(key!, nameOf), enabled: !!key, refetchInterval: 3000 });
  const phone = useQuery({
    queryKey: ["phone"], refetchInterval: 10_000,
    queryFn: async () => ({
      est: await storageEstimate(), persistent: (await db.meta.get(META.persistentStorage))?.value as boolean | undefined,
      last: (await db.meta.get("lastSyncedAt"))?.value as number | undefined,
    }),
  });
  const est = phone.data?.est;
  const used = est && est.quota ? Math.max(1, Math.round((est.usage / est.quota) * 100)) : 0;
  const last = phone.data?.last ? new Date(phone.data.last).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" }) : "not yet";
  const items = outbox.data ?? [];

  return (
    <section>
      <div className={`sync-banner ${pendingCount || offline ? "amber" : "green"}`}>
        <strong>{pendingCount ? `${offline ? "Offline · " : ""}${pendingCount} item${pendingCount === 1 ? "" : "s"} not yet sent` : offline ? "Offline" : "Everything is synced"}</strong>
        <p>Last synced {last}. Urgent referrals send first when you reconnect.</p>
      </div>
      <h3 className="home-h2">Outbox</h3>
      <div className="outbox-card">
        {items.length === 0 && <p className="muted" style={{ margin: 0 }}>Nothing waiting.</p>}
        {items.map((i) => (
          <div className="ob" key={i.id}><div><strong>{i.label}</strong><small>{i.sub}</small></div>
            <span className={`ob-tag ${i.sent ? "sent" : ""}`}>{i.sent ? "Sent" : "Not yet sent"}</span></div>
        ))}
      </div>
      <h3 className="home-h2">This phone</h3>
      <div className="phone-card"><dl>
        <div><dt>Device</dt><dd>{session?.device?.status === "PENDING" ? "Awaiting approval" : "Approved"}</dd></div>
        <div><dt>Local storage</dt><dd>Protected · {used}% used</dd></div>
        <div><dt>Data locks after</dt><dd>5 min idle</dd></div>
        <div><dt>Notifications</dt><dd>{perm === "granted" ? "Allowed" : perm === "denied" ? "Blocked" : "Not enabled"}</dd></div>
      </dl></div>
      {phone.data?.persistent === false && <p className="note note--amber">The browser did not grant persistent storage: offline data may be lost, so sync more often.</p>}
      <div className="sticky-cta"><Button variant="outline" disabled={offline} onClick={onSyncNow}>Sync now</Button></div>

      <details className="more"><summary>Demo controls</summary>
        <div className="card settings-card">
          {session && session.memberships.length > 1 && (
            <label>Facility
              <select value={membership?.facilityId} onChange={(e) => setFacility(e.target.value)}>
                {session.memberships.map((m) => <option key={m.facilityId} value={m.facilityId}>{m.facilityName} ({m.role.toLowerCase()})</option>)}
              </select>
            </label>
          )}
          <label>SMS language<select value={language} onChange={(e) => setLanguage(e.target.value)}><option>English</option><option>Luganda</option><option>Runyankole</option></select></label>
          <label className="setting-toggle"><span><strong>Simulate offline</strong><small>Behave as if the phone has no connection.</small></span>
            <input type="checkbox" checked={simulatedOffline} onChange={(e) => setSimulatedOffline(e.target.checked)} /></label>
          {perm === "default" && <Button variant="outline" onClick={() => void Notification.requestPermission().then(setPerm)}>Enable referral alerts</Button>}
        </div>
        <div className="action-grid" style={{ gridTemplateColumns: "1fr", marginTop: 12 }}>
          <Button variant="soft" onClick={onInbox}>Follow-up inbox{inboxCount ? ` (${inboxCount})` : ""}</Button>
          <Button variant="outline" onClick={onSignOut}>Sign out</Button>
        </div>
      </details>
    </section>
  );
}
