import { describe, expect, it } from 'vitest';
import { InvalidTransitionError, isTerminal, transition } from './referral-state';

describe('referral state machine', () => {
  it('follows the happy path', () => {
    let s = transition('CREATED', 'DISPATCHED');
    s = transition(s, 'DELIVERED');
    s = transition(s, 'ACKNOWLEDGED');
    s = transition(s, 'ARRIVED');
    s = transition(s, 'CLOSED');
    expect(isTerminal(s)).toBe(true);
  });

  it('queues offline and dispatches on reconnect', () => {
    expect(transition('CREATED', 'QUEUED')).toBe('QUEUED');
    expect(transition('QUEUED', 'DISPATCHED')).toBe('DISPATCHED');
  });

  it('escalates repeatedly until acknowledged or closed', () => {
    expect(transition('ESCALATING', 'ESCALATING')).toBe('ESCALATING');
    expect(transition('ESCALATING', 'ACKNOWLEDGED')).toBe('ACKNOWLEDGED');
    expect(transition('ESCALATING', 'CLOSED_UNACKNOWLEDGED')).toBe('CLOSED_UNACKNOWLEDGED');
    expect(transition('DISPATCHED', 'CLOSED_UNACKNOWLEDGED')).toBe('CLOSED_UNACKNOWLEDGED');
    expect(transition('DELIVERED', 'CLOSED_UNACKNOWLEDGED')).toBe('CLOSED_UNACKNOWLEDGED');
  });

  it('treats a duplicate event as a no-op', () => {
    expect(transition('ACKNOWLEDGED', 'ACKNOWLEDGED')).toBe('ACKNOWLEDGED');
  });

  it('rejects forged transitions', () => {
    expect(() => transition('CREATED', 'ARRIVED')).toThrow(InvalidTransitionError);
    expect(() => transition('CLOSED', 'ACKNOWLEDGED')).toThrow(InvalidTransitionError);
  });
});
