import { describe, expect, it } from 'vitest';
import { evaluate } from './evaluate';
import type { EpisodeSnapshot } from './types';

const now = new Date('2026-12-12T00:00:00Z');
// EDD 20 weeks out => ~20 weeks gestation (past the 14-week Hb due point)
const edd = new Date(now.getTime() + 20 * 7 * 24 * 3600 * 1000).toISOString();

const base = (over: Partial<EpisodeSnapshot> = {}): EpisodeSnapshot => ({
  edd,
  motherEstimatedAge: 25,
  observations: [],
  ...over,
});

describe('risk engine', () => {
  it('flags a missing haemoglobin as UNRESOLVED, not as no risk (RISK-4)', () => {
    const r = evaluate(base(), now);
    const f = r.flags.find((x) => x.ruleCode === 'MISSING_HB');
    expect(f?.kind).toBe('UNRESOLVED');
    expect(r.riskLevel).toBe('ELEVATED');
  });

  it('treats NOT_PERFORMED the same as missing', () => {
    const r = evaluate(
      base({ observations: [{ code: 'HB', resultStatus: 'NOT_PERFORMED', recordedAt: now.toISOString() }] }),
      now,
    );
    expect(r.flags.some((x) => x.ruleCode === 'MISSING_HB')).toBe(true);
  });

  it('is quiet when Hb is recorded and normal', () => {
    const r = evaluate(
      base({ observations: [{ code: 'HB', value: 12.5, resultStatus: 'RECORDED', recordedAt: now.toISOString() }] }),
      now,
    );
    expect(r.flags).toHaveLength(0);
    expect(r.riskLevel).toBe('NONE');
  });

  it('raises HIGH for severe hypertension', () => {
    const t = now.toISOString();
    const r = evaluate(
      base({
        observations: [
          { code: 'HB', value: 12, resultStatus: 'RECORDED', recordedAt: t },
          { code: 'BP_SYSTOLIC', value: 165, resultStatus: 'RECORDED', recordedAt: t },
          { code: 'BP_DIASTOLIC', value: 105, resultStatus: 'RECORDED', recordedAt: t },
        ],
      }),
      now,
    );
    expect(r.riskLevel).toBe('HIGH');
    expect(r.flags[0]?.ruleVersion).toBe(r.ruleSetVersion);
  });

  it('does not demand Hb before it is due', () => {
    const early = new Date(now.getTime() + 34 * 7 * 24 * 3600 * 1000).toISOString(); // ~6 weeks
    expect(evaluate(base({ edd: early }), now).flags).toHaveLength(0);
  });
});
