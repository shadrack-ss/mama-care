import { useEffect, useState } from "react";
import { storageEstimate } from "../lib/storage/persist";
import { META, db } from "../lib/storage/db";
import { notificationsSupported } from "../components/Alerts";
import { useApp } from "../state/app";

export function Settings({ language, setLanguage, pendingCount, onSyncNow }: {
  language: string; setLanguage: (s: string) => void; pendingCount: number; onSyncNow: () => void;
}) {
  const { offline, simulatedOffline, setSimulatedOffline, membership, session, setFacility } = useApp();
  const [storage, setStorage] = useState<{ usage: number; quota: number; persistent?: boolean }>({ usage: 0, quota: 0 });
  useEffect(() => {
    void (async () => {
      const e = await storageEstimate();
      const p = (await db.meta.get(META.persistentStorage))?.value as boolean | undefined;
      setStorage({ ...e, persistent: p });
    })();
  }, [pendingCount]);
  const [perm, setPerm] = useState(notificationsSupported() ? Notification.permission : "denied");
  const mb = (n: number) => `${(n / 1048576).toFixed(1)} MB`;

  return (
    <section>
      <div className="page-heading"><p className="eyebrow">Preferences</p><h1>Settings</h1><p className="muted">Sync centre and demo controls.</p></div>
      <div className="sync-card"><span>{offline ? "Offline" : "Online"}</span><div>
        <strong>{pendingCount} item{pendingCount === 1 ? "" : "s"} not yet sent</strong>
        <small>{pendingCount ? (offline ? "Will send when you reconnect" : "Sending…") : "Everything is synced"}</small></div>
        <button className="button button--outline" disabled={offline} onClick={onSyncNow}>Sync now</button></div>
      <div className="card settings-card">
        {session && session.memberships.length > 1 && (
          <label>Facility
            <select value={membership?.facilityId} onChange={(e) => setFacility(Number(e.target.value))}>
              {session.memberships.map((m) => <option key={m.facilityId} value={m.facilityId}>{m.facilityName} ({m.role.toLowerCase()})</option>)}
            </select>
          </label>
        )}
        <label>SMS language<select value={language} onChange={(e) => setLanguage(e.target.value)}><option>English</option><option>Luganda</option><option>Runyankole</option></select></label>
        <label className="setting-toggle"><span><strong>Simulate offline</strong><small>Demo switch: behave as if the phone has no connection.</small></span>
          <input type="checkbox" checked={simulatedOffline} onChange={(e) => setSimulatedOffline(e.target.checked)} /></label>
        <div className="setting-toggle"><span><strong>Referral alerts</strong><small>Lock-screen text shows facility, urgency and a code only. {perm === "granted" ? "Enabled." : perm === "denied" ? "Blocked in this browser." : "Not enabled yet."}</small></span>
          {perm === "default" && <button className="button button--outline" onClick={() => void Notification.requestPermission().then(setPerm)}>Enable</button>}</div>
        <p className="muted">
          Storage {mb(storage.usage)} of {mb(storage.quota)}.{" "}
          {storage.persistent === false ? "The browser did not grant persistent storage: offline data may be lost, so sync more often." : "Persistent storage granted."}
        </p>
      </div>
    </section>
  );
}
