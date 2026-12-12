import type { ReferralPayloadWire } from '@mama-care/shared';
import type { Tx } from './types';
import { ageYears, latestResults, motherInclude, toMotherWire } from './mother-view';

/**
 * Assembles the typed obstetric payload from the mother's record at the moment of referral
 * (REF-2, REF-10). Lives on the maternal side so the referral engine stays domain-agnostic
 * (CLAUDE.md rule 4): the engine only stores and encrypts what this returns.
 */
export async function buildObstetricPayload(
  tx: Tx,
  motherId: string,
  summary: string,
  sentBy: string,
  sentAt: Date,
): Promise<{ episodeId: string; facilityId: string; payload: ReferralPayloadWire }> {
  const m = await tx.mother.findUniqueOrThrow({ where: { id: motherId }, include: motherInclude });
  const ep = m.episodes[0];
  if (!ep) throw new Error('Mother has no pregnancy episode');
  const wire = toMotherWire(m, sentAt);
  const lmp = ep.edd.getTime() - 280 * 864e5;
  const gestationalWeeks = ep.status === 'ACTIVE' ? Math.round(((sentAt.getTime() - lmp) / (7 * 864e5)) * 10) / 10 : null;
  return {
    episodeId: ep.id,
    facilityId: m.facilityId,
    payload: {
      schemaVersion: 1,
      payloadType: 'obstetric',
      mother: { code: m.code, name: m.name, ageYears: ageYears(m, sentAt), careId: m.careId },
      gestationalWeeks,
      bloodGroup: m.bloodGroup,
      latestBp: wire.latestBp,
      latestHb: wire.latestHb,
      flags: wire.flags,
      // Sensitive results included: the payload is encrypted and only the receiving clinician reads it.
      results: latestResults(ep, true),
      summary,
      sentBy,
      sentAt: sentAt.toISOString(),
    },
  };
}
