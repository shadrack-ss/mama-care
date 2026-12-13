import { useEffect, useState } from "react";
import type { ReferralDto } from "../api";

export const STATE_LABEL: Record<ReferralDto["state"], string> = {
  CREATED: "Created", QUEUED: "Not yet sent", DISPATCHED: "Dispatched", DELIVERED: "Delivered",
  ESCALATING: "Escalating", ACKNOWLEDGED: "Acknowledged", ARRIVED: "Arrived", CLOSED: "Closed",
  CLOSED_NOT_ARRIVED: "Closed, not arrived", CLOSED_UNACKNOWLEDGED: "Closed, unacknowledged", CANCELLED: "Cancelled",
};
export const stateLabel = (r: ReferralDto) => (r.notYetSent ? "Not yet sent" : STATE_LABEL[r.state]);
export const isUrgent = (u: ReferralDto["urgency"]) => u !== "ROUTINE";
export const urgencyLabel = (u: ReferralDto["urgency"]) => (u === "EMERGENCY" ? "Emergency" : u === "URGENT" ? "Urgent" : "Routine");
export const isOpen = (r: ReferralDto) => !r.notYetSent && r.nextDueAt !== null;
/** Today in Kampala as YYYY-MM-DD. */
export const kampalaToday = () => new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Kampala" });
/** Her report-by date has passed and the receiving facility has not recorded her arrival. */
export const didNotArrive = (r: ReferralDto) =>
  !!r.reportBy && r.reportBy < kampalaToday() && !r.notYetSent && !["ARRIVED", "CLOSED", "CLOSED_NOT_ARRIVED", "CLOSED_UNACKNOWLEDGED"].includes(r.state);
export const dayLabel = (ymd: string) => new Date(`${ymd}T12:00:00`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" });

export function formatDuration(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  if (s < 60) return `${s} s`;
  const m = Math.floor(s / 60);
  return `${m} min ${s % 60} s`;
}

/** Re-render every `ms` so on-screen timers tick. Timers are derived from server timestamps. */
export function useNow(ms = 250): number {
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), ms); return () => clearInterval(t); }, [ms]);
  return now;
}
