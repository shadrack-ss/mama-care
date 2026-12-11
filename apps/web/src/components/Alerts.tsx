import { useEffect, useRef, useState } from "react";
import { facilities, type ReferralDto } from "../api";
import { isOpen, urgencyLabel } from "../lib/labels";

interface AlertItem { key: string; text: string }

/** Lock-screen safe: facility, urgency and reference code only, never a name or diagnosis (MSG-11). */
export function alertText(r: ReferralDto): string {
  const from = facilities.find((f) => f.id === r.fromFacilityId)?.name ?? "a facility";
  return `${urgencyLabel(r.urgency)} referral ${r.referenceCode} from ${from}`;
}

export function notificationsSupported() { return typeof Notification !== "undefined"; }

async function show(text: string) {
  if (!notificationsSupported() || Notification.permission !== "granted") return;
  const reg = await navigator.serviceWorker?.getRegistration();
  if (reg) await reg.showNotification("Mama Care", { body: text, tag: "mama-care-referral", requireInteraction: true });
  else new Notification("Mama Care", { body: text, tag: "mama-care-referral" });
}

/**
 * In-app alert for the receiving desk when a referral arrives or its escalation level rises.
 * This is the fallback the plan names for when Web Push does not fire on a demo phone; the
 * server will send the real push (VAPID) with the same no-detail text.
 */
export function useReferralAlerts(referrals: ReferralDto[], facilityId: string, enabled: boolean) {
  const seen = useRef(new Map<string, number>());
  const first = useRef(true);
  const [alerts, setAlerts] = useState<AlertItem[]>([]);

  useEffect(() => {
    if (!enabled) return;
    const fresh: AlertItem[] = [];
    for (const r of referrals) {
      if (r.toFacilityId !== facilityId || !isOpen(r) || r.level === null) { seen.current.delete(r.id); continue; }
      const rank = r.cycle * 10 + r.level;
      const prev = seen.current.get(r.id);
      if (prev === undefined || rank > prev) {
        seen.current.set(r.id, rank);
        if (!first.current) fresh.push({ key: `${r.id}-${rank}`, text: `${alertText(r)} (level ${r.level})` });
      }
    }
    first.current = false;
    if (fresh.length) {
      setAlerts((a) => [...fresh, ...a].slice(0, 3));
      fresh.forEach((f) => void show(f.text));
    }
    // Clear alerts for referrals that are no longer open.
    setAlerts((a) => {
      const next = a.filter((x) => referrals.some((r) => x.key.startsWith(r.id) && isOpen(r)));
      return next.length === a.length ? a : next; // same state, no re-render loop
    });
  }, [referrals, facilityId, enabled]);

  return alerts;
}

export function AlertBar({ alerts, onOpen }: { alerts: AlertItem[]; onOpen: () => void }) {
  if (!alerts.length) return null;
  return (
    <button onClick={onOpen} role="alert" className="w-full bg-[#14213d] px-4 py-3 text-left text-sm font-bold text-white">
      {alerts[0]!.text}. Tap to open the receiving desk.
    </button>
  );
}
