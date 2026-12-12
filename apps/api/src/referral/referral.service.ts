import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import {
  DEFAULT_ESCALATION_CHAIN,
  InvalidTransitionError,
  dueAt,
  transition,
  type ReferralState,
} from '@mama-care/shared';
import { randomInt } from 'node:crypto';
import { uuidv7 } from 'uuidv7';
import { AuditService } from '../audit/audit.service';
import { encryptField } from '../common/field-crypto';
import { PrismaService } from '../prisma/prisma.service';

export interface CreateReferralInput {
  /** Client-generated UUIDv7 (REG-11). */
  id: string;
  idemKey: string;
  episodeId: string;
  fromFacilityId: string;
  toFacilityId: string;
  urgency: 'ROUTINE' | 'URGENT' | 'EMERGENCY';
  createdAt: string;
  payloadType: string;
  schemaVersion: number;
  /** Opaque to this service: it never reads maternal fields (SRS C4). */
  payload: unknown;
  actorId: string;
  deviceId?: string;
}

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no look-alikes
const newReferenceCode = () =>
  Array.from({ length: 6 }, () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]).join('');

@Injectable()
export class ReferralService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  /**
   * Accept a referral. T0 is now (server time, SDD 7.1). The referral, its payload and
   * every level-1 escalation step are written in ONE transaction so a crash cannot
   * leave a referral without timers.
   */
  async create(input: CreateReferralInput) {
    const existing = await this.prisma.referral.findUnique({ where: { idemKey: input.idemKey } });
    if (existing) return existing; // retried push returns the earlier answer (SDD 5.2)

    const t0 = new Date();
    return this.prisma.$transaction(async (tx) => {
      const referral = await tx.referral.create({
        data: {
          id: input.id,
          idemKey: input.idemKey,
          episodeId: input.episodeId,
          fromFacilityId: input.fromFacilityId,
          toFacilityId: input.toFacilityId,
          urgency: input.urgency,
          state: 'DISPATCHED',
          referenceCode: newReferenceCode(),
          createdAt: new Date(input.createdAt),
          dispatchedAt: t0,
        },
      });
      await tx.referralPayload.create({
        data: {
          id: uuidv7(),
          referralId: referral.id,
          facilityId: input.toFacilityId,
          payloadType: input.payloadType,
          schemaVersion: input.schemaVersion,
          bodyEnc: encryptField(input.payload),
        },
      });
      await tx.escalationStep.createMany({
        data: DEFAULT_ESCALATION_CHAIN.map((l) => ({
          id: uuidv7(),
          referralId: referral.id,
          level: l.level,
          cycle: 1,
          dueAt: dueAt(t0, l.offsetSeconds),
        })),
      });
      await this.audit.append(tx, {
        actorId: input.actorId,
        deviceId: input.deviceId,
        facilityId: input.fromFacilityId,
        action: 'referral.create',
        entity: 'referral',
        entityId: referral.id,
        detail: { toFacilityId: input.toFacilityId, urgency: input.urgency },
      });
      return referral;
    });
  }

  /** Anyone in the chain may acknowledge; the first acknowledgement cancels every pending step (REF-7). */
  async acknowledge(referralId: string, actorId: string, via: 'APP' | 'SMS', deviceId?: string) {
    return this.moveTo(referralId, 'ACKNOWLEDGED', actorId, deviceId, async (tx) => {
      await tx.referral.update({
        where: { id: referralId },
        data: { acknowledgedAt: new Date(), acknowledgedBy: actorId },
      });
      await tx.escalationStep.updateMany({
        where: { referralId, firedAt: null, cancelledAt: null },
        data: { cancelledAt: new Date() },
      });
    }, { via });
  }

  /** Closing is human: who and why are recorded (SDD 7.1, REF-11). */
  async close(
    referralId: string,
    outcome: 'CLOSED' | 'CLOSED_NOT_ARRIVED' | 'CLOSED_UNACKNOWLEDGED',
    actorId: string,
    reason: string,
    deviceId?: string,
  ) {
    if (!reason.trim()) throw new BadRequestException('A reason is required to close a referral');
    return this.moveTo(referralId, outcome, actorId, deviceId, async (tx) => {
      await tx.referral.update({
        where: { id: referralId },
        data: { closedAt: new Date(), closedBy: actorId, closureReason: reason },
      });
      await tx.escalationStep.updateMany({
        where: { referralId, firedAt: null, cancelledAt: null },
        data: { cancelledAt: new Date() },
      });
    });
  }

  private async moveTo(
    referralId: string,
    to: ReferralState,
    actorId: string,
    deviceId: string | undefined,
    sideEffects: (tx: Parameters<Parameters<PrismaService['$transaction']>[0]>[0]) => Promise<void>,
    detail: Record<string, string> = {},
  ) {
    return this.prisma.$transaction(async (tx) => {
      // Lock the row so concurrent acknowledgements/closures serialise.
      const rows = await tx.$queryRaw<{ state: ReferralState; from_facility_id: string }[]>`
        SELECT state, from_facility_id FROM referral WHERE id = ${referralId}::uuid FOR UPDATE`;
      const row = rows[0];
      if (!row) throw new NotFoundException('Referral not found');
      let next: ReferralState;
      try {
        next = transition(row.state, to);
      } catch (e) {
        if (e instanceof InvalidTransitionError) throw new ConflictException(e.message);
        throw e;
      }
      if (next === row.state) return tx.referral.findUniqueOrThrow({ where: { id: referralId } }); // duplicate: no-op
      await tx.referral.update({ where: { id: referralId }, data: { state: next } });
      await sideEffects(tx);
      await this.audit.append(tx, {
        actorId,
        deviceId,
        facilityId: row.from_facility_id,
        action: `referral.${next.toLowerCase()}`,
        entity: 'referral',
        entityId: referralId,
        detail,
      });
      return tx.referral.findUniqueOrThrow({ where: { id: referralId } });
    });
  }
}
