/** Default escalation ladder (SDD 7.1). Intervals are configurable per facility step. */
export interface EscalationLevel {
  level: number;
  /** Seconds after T0 (server acceptance of the referral). */
  offsetSeconds: number;
  audience: 'ON_DUTY' | 'NEXT_CONTACTS' | 'IN_CHARGE' | 'FALLBACK';
}

export const DEFAULT_ESCALATION_CHAIN: readonly EscalationLevel[] = [
  { level: 1, offsetSeconds: 0, audience: 'ON_DUTY' },
  { level: 2, offsetSeconds: 15, audience: 'NEXT_CONTACTS' },
  { level: 3, offsetSeconds: 30, audience: 'IN_CHARGE' },
  { level: 4, offsetSeconds: 45, audience: 'FALLBACK' },
];

/** Proposed starting repeat interval, to be set with the pilot facility (SDD 7.1). */
export const DEFAULT_REPEAT_INTERVAL_SECONDS = 120;

export function dueAt(t0: Date, offsetSeconds: number): Date {
  return new Date(t0.getTime() + offsetSeconds * 1000);
}
