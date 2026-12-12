import type { ReferralDto } from "../api";
import { formatDuration, isOpen, useNow } from "../lib/labels";

/**
 * Pinned on every screen while any referral is still on this phone (REF-6, REF-15): a closed
 * web app cannot run a timer, so the warning is shown whenever the app is open.
 */
export function NotYetSentBanner({ pending }: { pending: ReferralDto[] }) {
  const now = useNow(1000);
  if (!pending.length) return null;
  const oldest = Math.min(...pending.map((p) => p.dispatchedAt));
  return (
    <div role="alert" className="sticky top-0 z-20 bg-[#b0245a] px-4 py-3 text-sm font-bold text-white">
      Referral NOT YET SENT: waiting for a connection ({formatDuration(now - oldest)}). Call the receiving facility now.
    </div>
  );
}

/** Server-derived escalation position: "Level 2 of 4, next level in 9 s". */
export function LadderBadge({ referral }: { referral: ReferralDto }) {
  const now = useNow(250);
  if (!isOpen(referral) || referral.level === null) return null;
  const waiting = formatDuration(now - referral.dispatchedAt);
  const next = referral.nextDueAt ? Math.max(0, Math.ceil((referral.nextDueAt - now) / 1000)) : 0;
  return (
    <div className="ladder" aria-live="polite">
      <div className="ladder-steps" aria-hidden="true">
        {[1, 2, 3, 4].map((l) => <span key={l} className={l <= referral.level! ? "on" : ""}>L{l}</span>)}
      </div>
      <p>
        <strong>Unacknowledged for {waiting}</strong>
        <small>
          {referral.cycle > 1 ? `Repeat cycle ${referral.cycle}, ` : ""}escalated to level {referral.level}; next level in {next} s
        </small>
      </p>
    </div>
  );
}
