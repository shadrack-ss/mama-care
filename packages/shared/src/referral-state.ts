/**
 * Referral lifecycle (System Diagrams, state machine; SDD 7.1).
 * The server is the only authority on state; clients send events.
 * This module knows nothing about obstetrics (SRS C4 / REF-13).
 */
export const REFERRAL_STATES = [
  'CREATED',
  'QUEUED',
  'DISPATCHED',
  'DELIVERED',
  'ESCALATING',
  'ACKNOWLEDGED',
  'ARRIVED',
  'CLOSED',
  'CLOSED_NOT_ARRIVED',
  'CLOSED_UNACKNOWLEDGED',
  /** Withdrawn by the sending facility before the mother arrived (for example she improved, or it was made in error). */
  'CANCELLED',
] as const;

export type ReferralState = (typeof REFERRAL_STATES)[number];

const T: Record<ReferralState, readonly ReferralState[]> = {
  CREATED: ['QUEUED', 'DISPATCHED', 'CANCELLED'],
  QUEUED: ['DISPATCHED', 'CANCELLED'],
  // A delivery receipt can lag behind an acknowledgement or the first timer
  // (SDD 7.1: the clock counts from dispatch, not delivery), so DISPATCHED
  // may also move straight to ESCALATING or ACKNOWLEDGED.
  // An unanswered referral may be closed in its first seconds too (for example, she came back). The sender can also cancel before arrival.
  DISPATCHED: ['DELIVERED', 'ESCALATING', 'ACKNOWLEDGED', 'CLOSED_UNACKNOWLEDGED', 'CANCELLED'],
  DELIVERED: ['ACKNOWLEDGED', 'ESCALATING', 'CLOSED_UNACKNOWLEDGED', 'CANCELLED'],
  ESCALATING: ['ESCALATING', 'ACKNOWLEDGED', 'CLOSED_UNACKNOWLEDGED', 'CANCELLED'],
  ACKNOWLEDGED: ['ARRIVED', 'CLOSED_NOT_ARRIVED', 'CANCELLED'],
  ARRIVED: ['CLOSED'],
  CLOSED: [],
  CLOSED_NOT_ARRIVED: [],
  CLOSED_UNACKNOWLEDGED: [],
  CANCELLED: [],
};

export function canTransition(from: ReferralState, to: ReferralState): boolean {
  return T[from].includes(to);
}

export function isTerminal(state: ReferralState): boolean {
  return T[state].length === 0;
}

/** States in which the escalation ladder must keep running. */
export function needsEscalation(state: ReferralState): boolean {
  return state === 'DISPATCHED' || state === 'DELIVERED' || state === 'ESCALATING';
}

export class InvalidTransitionError extends Error {
  constructor(
    public readonly from: ReferralState,
    public readonly to: ReferralState,
  ) {
    super(`Invalid referral transition ${from} -> ${to}`);
  }
}

/**
 * Apply a transition. A repeat of the current state is a no-op (idempotent
 * replay, SDD 5.4); anything else not in the table throws.
 */
export function transition(from: ReferralState, to: ReferralState): ReferralState {
  if (from === to && from !== 'ESCALATING') return from;
  if (!canTransition(from, to)) throw new InvalidTransitionError(from, to);
  return to;
}
