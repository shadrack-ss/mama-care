import { describe, expect, it } from 'vitest';
import { assertContract, observationInput, SENSITIVE_CODES } from './contract';

const u = (n: number) => `01900000-0000-7000-8000-${String(n).padStart(12, '0')}`;

describe('wire contract', () => {
  const referral = {
    id: u(1), motherId: u(2), motherName: 'Nakato Harriet', motherAge: 26, fromFacilityId: u(3), toFacilityId: u(4), reason: 'Raised BP', urgency: 'URGENT',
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
    expect(() => assertContract('POST /referrals/:id/close', 'request', { reason: 'Admitted' })).toThrow();
    expect(() => assertContract('POST /referrals/:id/close', 'request', { outcome: 'CLOSED' })).toThrow();
    expect(() => assertContract('POST /referrals/:id/close', 'request', { outcome: 'CLOSED', result: 'Admitted' })).not.toThrow();
    expect(() => assertContract('POST /referrals/:id/close', 'request', { outcome: 'CLOSED_NOT_ARRIVED' })).not.toThrow();
  });

  it('the server, not the client, says who is acting', () => {
    expect(() => assertContract('POST /referrals/:id/acknowledge', 'request', { actorName: 'Dr. Okello' })).toThrow();
    expect(() => assertContract('POST /referrals/:id/acknowledge', 'request', {})).not.toThrow();
  });
});

describe('v2.3 observations', () => {
  const ok = (o: Record<string, unknown>) => observationInput.safeParse(o).success;
  it('takes qualitative answers for HIV, syphilis and urine protein, numbers for the rest', () => {
    expect(ok({ code: 'HIV', qualitative: 'NEGATIVE', resultStatus: 'RECORDED' })).toBe(true);
    expect(ok({ code: 'URINE_PROTEIN', qualitative: 'PLUS_2', resultStatus: 'RECORDED' })).toBe(true);
    expect(ok({ code: 'FETAL_HEART_RATE', value: 140, resultStatus: 'RECORDED' })).toBe(true);
    expect(ok({ code: 'SYPHILIS', resultStatus: 'NOT_PERFORMED' })).toBe(true);
  });
  it('rejects the wrong kind of result and blank recorded results', () => {
    expect(ok({ code: 'HIV', value: 1, resultStatus: 'RECORDED' })).toBe(false);
    expect(ok({ code: 'HIV', qualitative: 'TRACE', resultStatus: 'RECORDED' })).toBe(false);
    expect(ok({ code: 'HB', qualitative: 'NEGATIVE', resultStatus: 'RECORDED' })).toBe(false);
    expect(ok({ code: 'HB', resultStatus: 'RECORDED' })).toBe(false);
    expect(ok({ code: 'HB', value: 10, resultStatus: 'PENDING' })).toBe(false);
  });
  it('marks HIV and syphilis as sensitive', () => {
    expect([...SENSITIVE_CODES].sort()).toEqual(['HIV', 'SYPHILIS']);
  });
});
