import { describe, expect, it } from 'vitest';
import { assertContract } from './contract';

const u = (n: number) => `01900000-0000-7000-8000-${String(n).padStart(12, '0')}`;

describe('wire contract', () => {
  const referral = {
    id: u(1), motherId: u(2), fromFacilityId: u(3), toFacilityId: u(4), reason: 'Raised BP', urgency: 'URGENT',
    state: 'ESCALATING', referenceCode: 'K7M2QX', dispatchedAt: '2026-12-12T09:14:02.000Z', level: 2, cycle: 1,
    nextDueAt: '2026-12-12T09:14:32.000Z',
  };

  it('accepts a valid referral response', () => {
    expect(() => assertContract('GET /referrals', 'response', [referral])).not.toThrow();
  });

  it('rejects a response that drifts from the contract', () => {
    expect(() => assertContract('GET /referrals', 'response', [{ ...referral, urgency: 'Urgent' }])).toThrow(/Contract violation/);
    expect(() => assertContract('GET /referrals', 'response', [{ ...referral, level: undefined }])).toThrow();
    expect(() => assertContract('GET /referrals', 'response', [{ ...referral, dispatchedAt: 1765530842000 }])).toThrow();
  });

  it('validates request bodies', () => {
    expect(() => assertContract('POST /referrals/:id/close', 'request', { reason: '' })).toThrow();
    expect(() => assertContract('POST /referrals/:id/close', 'request', { reason: 'Treated and discharged' })).not.toThrow();
  });
});
