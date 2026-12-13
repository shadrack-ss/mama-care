import type { ConsenterWire, MotherSummaryWire } from '@mama-care/shared';
import { ageYears, latestResults, toMotherWire, type MotherRow } from './mother-view';

const hint = (phone: string) => `ends ${phone.replace(/\D/g, '').slice(-3)}`;

/** Who could say yes to sharing her record, with masked phones. The mother only if she has a phone on record. */
export function consentersOf(m: MotherRow): ConsenterWire[] {
  const out: ConsenterWire[] = [];
  if (m.phone) out.push({ role: 'MOTHER', label: 'Mother', phoneHint: hint(m.phone) });
  for (const k of m.nextOfKin) out.push({ role: 'KIN', kinId: k.id, label: k.relationship, phoneHint: hint(k.phone) });
  return out;
}

/**
 * The short summary for another facility (lookup, and the top of the shared record). `includeSensitive` is true only
 * for the shared record when the mother herself agreed to HIV and syphilis being included (CLAUDE.md rule 9).
 */
export function buildSummary(
  m: MotherRow,
  facilityName: string,
  now: Date,
  opts: { includeSensitive: boolean; access: { id: string; expiresAt: string } | null },
): MotherSummaryWire {
  const ep = m.episodes[0];
  const wire = toMotherWire(m, now);
  const lmp = ep ? ep.edd.getTime() - 280 * 864e5 : 0;
  return {
    motherId: m.id,
    careId: m.careId,
    code: m.code,
    name: m.name,
    ageYears: ageYears(m, now),
    village: m.village,
    facilityId: m.facilityId,
    facilityName,
    gestationalWeeks: ep?.status === 'ACTIVE' ? Math.round(((now.getTime() - lmp) / (7 * 864e5)) * 10) / 10 : null,
    edd: ep ? wire.edd : null,
    bloodGroup: m.bloodGroup,
    latestBp: wire.latestBp,
    latestHb: wire.latestHb,
    results: latestResults(ep, opts.includeSensitive),
    flags: wire.flags,
    lastContactAt: wire.lastContactAt,
    consenters: consentersOf(m),
    access: opts.access,
  };
}
