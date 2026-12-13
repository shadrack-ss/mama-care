import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  InvalidTransitionError,
  dueAt,
  needsEscalation,
  transition,
  type ChainWire,
  type CancelReferralRequest,
  type AmendReferralRequest,
  type CloseRequest,
  isTerminal,
  type ReferralDetailWire,
  type ReferralPayloadWire,
  type ReferralState,
  type ReferralWire,
} from '@mama-care/shared';
import type { createReferralRequest, ReferralStreamEvent } from '@mama-care/shared';

import { randomInt } from 'node:crypto';
import { Observable } from 'rxjs';
import { uuidv7 } from 'uuidv7';
import { AuditService } from '../audit/audit.service';
import { CARE_ROLES, facilitiesWith, hasRole, requireRole, type AuthUser } from '../auth/current-user';
import { decryptField, encryptField } from '../common/field-crypto';
import { ageYears } from '../mothers/mother-view';
import { buildObstetricPayload } from '../mothers/obstetric-payload';
import type { Tx } from '../mothers/types';
import { NotificationService, TEMPLATES } from '../notifications/notification.service';
import { PrismaService } from '../prisma/prisma.service';
import { ChainsService } from './chains.service';

export type CreateReferralRequest = ReturnType<typeof createReferralRequest.parse>;

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no look-alikes
const newReferenceCode = () =>
  Array.from({ length: 6 }, () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]).join('');

const referralInclude = {
  episode: { select: { motherId: true, mother: { select: { name: true, dateOfBirth: true, estimatedAge: true } } } },
  escalationSteps: true,
} as const;

type ReferralRow = Awaited<ReturnType<PrismaService['referral']['findUniqueOrThrow']>> & {
  episode: { motherId: string; mother: { name: string; dateOfBirth: Date | null; estimatedAge: number | null } };
  escalationSteps: { level: number; cycle: number; dueAt: Date; firedAt: Date | null; cancelledAt: Date | null }[];
};

@Injectable()
export class ReferralService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly chains: ChainsService,
    private readonly notify: NotificationService,
  ) {}

  // ---------- wire mapping ----------

  private async names(ids: (string | null)[]): Promise<Map<string, string>> {
    const wanted = [...new Set(ids.filter((x): x is string => !!x))];
    if (!wanted.length) return new Map();
    const rows = await this.prisma.user.findMany({ where: { id: { in: wanted } }, select: { id: true, name: true } });
    return new Map(rows.map((r) => [r.id, r.name]));
  }

  /** Escalation position from server state: the highest level fired in the latest cycle. */
  private toWire(r: ReferralRow, names: Map<string, string>): ReferralWire {
    const running = needsEscalation(r.state as ReferralState);
    const fired = r.escalationSteps.filter((s) => s.firedAt).sort((a, b) => b.cycle - a.cycle || b.level - a.level)[0];
    const pending = r.escalationSteps
      .filter((s) => !s.firedAt && !s.cancelledAt)
      .sort((a, b) => a.dueAt.getTime() - b.dueAt.getTime())[0];
    return {
      id: r.id,
      motherId: r.episode.motherId,
      motherName: r.episode.mother.name,
      motherAge: ageYears(r.episode.mother),
      fromFacilityId: r.fromFacilityId,
      toFacilityId: r.toFacilityId,
      reason: r.reason,
      urgency: r.urgency,
      state: r.state as ReferralState,
      referenceCode: r.referenceCode,
      dispatchedAt: (r.dispatchedAt ?? r.serverReceivedAt).toISOString(),
      ...(r.acknowledgedAt ? { acknowledgedAt: r.acknowledgedAt.toISOString() } : {}),
      ...(r.acknowledgedBy ? { acknowledgedBy: names.get(r.acknowledgedBy) ?? 'Unknown user' } : {}),
      ...(r.closureReason ? { closedReason: r.closureReason } : {}),
      ...(r.reportBy ? { reportBy: r.reportBy.toISOString().slice(0, 10) } : {}),
      level: running ? fired?.level ?? 1 : null,
      cycle: fired?.cycle ?? (running ? 1 : 0),
      nextDueAt: running && pending ? pending.dueAt.toISOString() : null,
    };
  }

  private async one(id: string): Promise<ReferralRow> {
    const r = await this.prisma.referral.findUnique({ where: { id }, include: referralInclude });
    if (!r) throw new NotFoundException('Referral not found');
    return r as ReferralRow;
  }

  async wire(id: string): Promise<ReferralWire> {
    const r = await this.one(id);
    return this.toWire(r, await this.names([r.acknowledgedBy]));
  }

  /** Sending or receiving facility, any care role. */
  private requireParty(user: AuthUser, r: { fromFacilityId: string; toFacilityId: string }) {
    if (!hasRole(user, r.fromFacilityId, CARE_ROLES) && !hasRole(user, r.toFacilityId, CARE_ROLES)) {
      throw new ForbiddenException('Only the sending or receiving facility can see this referral');
    }
  }

  // ---------- live stream ----------

  /**
   * Emits a `referral` event for each visible referral on connect, then again whenever its state,
   * level, cycle, next due time or acknowledger changes. Polls the database every second (the
   * worker's own resolution) so the stream needs no extra infrastructure; the escalation state
   * itself stays in the database (CLAUDE.md rule 6).
   */
  stream(user: AuthUser, everyMs = Number(process.env.STREAM_POLL_MS ?? 1000)): Observable<{ type: string; data: ReferralStreamEvent }> {
    return new Observable((sub) => {
      const last = new Map<string, string>();
      let busy = false;
      let stopped = false;
      const tick = async () => {
        if (busy || stopped) return;
        busy = true;
        try {
          for (const r of await this.list(user)) {
            const event: ReferralStreamEvent = {
              id: r.id,
              state: r.state,
              level: r.level,
              cycle: r.cycle,
              nextDueAt: r.nextDueAt,
              ...(r.acknowledgedBy ? { acknowledgedBy: r.acknowledgedBy } : {}),
            };
            const key = JSON.stringify(event);
            if (last.get(r.id) !== key) {
              last.set(r.id, key);
              sub.next({ type: 'referral', data: event });
            }
          }
        } catch (e) {
          sub.error(e);
        } finally {
          busy = false;
        }
      };
      void tick();
      const timer = setInterval(() => void tick(), everyMs);
      return () => {
        stopped = true;
        clearInterval(timer);
      };
    });
  }

  // ---------- reads ----------

  async list(user: AuthUser, direction?: string): Promise<ReferralWire[]> {
    const facilities = facilitiesWith(user, CARE_ROLES);
    if (!facilities.length) throw new ForbiddenException('Requires NURSING or CLINICAL at a facility');
    const where =
      direction === 'in'
        ? { toFacilityId: { in: facilities } }
        : direction === 'out'
          ? { fromFacilityId: { in: facilities } }
          : { OR: [{ toFacilityId: { in: facilities } }, { fromFacilityId: { in: facilities } }] };
    const rows = (await this.prisma.referral.findMany({ where, include: referralInclude, orderBy: { serverReceivedAt: 'desc' } })) as ReferralRow[];
    const names = await this.names(rows.map((r) => r.acknowledgedBy));
    return rows.map((r) => this.toWire(r, names));
  }

  /** Detail with the decrypted payload, for the sending and receiving facility only. Audited (REF-10). */
  async detail(user: AuthUser, id: string): Promise<ReferralDetailWire> {
    const r = await this.one(id);
    this.requireParty(user, r);
    const p = await this.prisma.referralPayload.findUnique({ where: { referralId: id } });
    if (!p) throw new NotFoundException('Referral payload not found');
    const payload = decryptField<ReferralPayloadWire>(p.bodyEnc);
    await this.prisma.$transaction((tx) =>
      this.audit.append(tx, { actorId: user.id, facilityId: r.toFacilityId, action: 'referral.view_payload', entity: 'referral', entityId: id }),
    );
    return { ...this.toWire(r, await this.names([r.acknowledgedBy])), payload };
  }

  // ---------- create ----------

  /**
   * Accept a referral. T0 is now (server time, SDD 7.1). The referral, its encrypted payload, the
   * chain snapshot and every first-cycle escalation step are written in ONE transaction, so a crash
   * cannot leave a referral without timers. Next of kin with consent get a no-detail SMS (MSG-13).
   */
  async create(user: AuthUser, req: CreateReferralRequest): Promise<ReferralWire> {
    requireRole(user, req.fromFacilityId, CARE_ROLES);
    const again = await this.prisma.referral.findFirst({ where: { OR: [{ idemKey: req.idemKey }, { id: req.id }] } });
    if (again) return this.wire(again.id); // a replayed outbox entry returns the earlier answer
    if (req.fromFacilityId === req.toFacilityId) throw new UnprocessableEntityException('Refer to a different facility');

    const mother = await this.prisma.mother.findUnique({ where: { id: req.motherId }, select: { facilityId: true } });
    if (!mother) throw new NotFoundException('Mother not found');
    if (mother.facilityId !== req.fromFacilityId) throw new ForbiddenException('The mother is not registered at the sending facility');
    const [from, to] = await Promise.all([
      this.prisma.facility.findUnique({ where: { id: req.fromFacilityId } }),
      this.prisma.facility.findUnique({ where: { id: req.toFacilityId } }),
    ]);
    if (!from || !to) throw new NotFoundException('Facility not found');

    const t0 = new Date();
    await this.prisma.$transaction(async (tx) => {
      const { episodeId, payload } = await buildObstetricPayload(tx, req.motherId, req.reason, user.name, t0);
      const chain = await this.chains.forReferral(tx, req.toFacilityId, req.urgency);
      const referenceCode = await this.uniqueCode(tx);

      await tx.referral.create({
        data: {
          id: req.id,
          idemKey: req.idemKey,
          episodeId,
          fromFacilityId: req.fromFacilityId,
          toFacilityId: req.toFacilityId,
          urgency: req.urgency,
          reason: req.reason,
          reportBy: req.reportBy ? new Date(`${req.reportBy}T00:00:00Z`) : null,
          createdBy: user.id,
          chain: chain as unknown as object,
          state: 'DISPATCHED',
          referenceCode,
          createdAt: new Date(req.createdAt),
          dispatchedAt: t0,
        },
      });
      await tx.referralPayload.create({
        data: {
          id: uuidv7(),
          referralId: req.id,
          facilityId: req.toFacilityId,
          payloadType: payload.payloadType,
          schemaVersion: payload.schemaVersion,
          bodyEnc: encryptField(payload),
        },
      });
      await tx.escalationStep.createMany({
        data: chain.levels.map((l) => ({
          id: uuidv7(), referralId: req.id, level: l.level, cycle: 1, dueAt: dueAt(t0, l.offsetSeconds),
        })),
      });
      await this.notifyKin(tx, req.motherId, req.fromFacilityId, req.id, to.name, referenceCode);
      await this.audit.append(tx, {
        actorId: user.id,
        facilityId: req.fromFacilityId,
        action: 'referral.create',
        entity: 'referral',
        entityId: req.id,
        detail: { toFacilityId: req.toFacilityId, urgency: req.urgency, referenceCode },
      });
    });
    return this.wire(req.id);
  }

  private async uniqueCode(tx: Tx): Promise<string> {
    for (let i = 0; i < 10; i++) {
      const code = newReferenceCode();
      if (!(await tx.referral.findUnique({ where: { referenceCode: code } }))) return code;
    }
    throw new Error('Could not allocate a referral reference code');
  }

  /** The mother can stop referral updates to her next of kin in her app ("Stop sharing"). Missing row = shared. */
  private async kinSharingStopped(tx: Tx, motherId: string): Promise<boolean> {
    const s = await tx.familySharing.findUnique({ where: { motherId } });
    return !!s && !s.referral;
  }

  /** Next of kin hear that she was referred and where, never why (MSG-13). Consent is re-read now (MSG-10). */
  private async notifyKin(tx: Tx, motherId: string, facilityId: string, referralId: string, toName: string, code: string) {
    const kin = await tx.nextOfKin.findMany({ where: { motherId }, include: { consents: { where: { purpose: 'SMS_KIN' }, orderBy: { grantedAt: 'desc' } } } });
    const stopped = await this.kinSharingStopped(tx, motherId);
    for (const k of kin) {
      const c = k.consents[0];
      const consented = !!c && c.granted && !c.revokedAt;
      await this.notify.send(tx, {
        facilityId,
        referralId,
        motherId,
        channel: 'SMS',
        recipient: k.phone,
        recipientLabel: 'Next of kin',
        templateCode: 'KIN_REFERRED',
        body: TEMPLATES.kinReferred(toName, code),
        idemKey: `${referralId}:kin:${k.id}`,
        ...(stopped ? { suppressedReason: 'The mother chose not to share referral updates' } : consented ? {} : { suppressedReason: 'No SMS consent recorded for this next of kin' }),
      });
    }
  }

  // ---------- events ----------

  /** Anyone in the chain, or a clinician at the receiving facility, may acknowledge (REF-7). */
  async acknowledge(user: AuthUser, id: string, via: 'APP' | 'SMS' = 'APP'): Promise<ReferralWire> {
    const r = await this.one(id);
    const chain = r.chain as unknown as ChainWire;
    const inChain = (chain.levels ?? []).some((l) => l.userIds.includes(user.id));
    if (!inChain && !hasRole(user, r.toFacilityId, ['CLINICAL'])) {
      throw new ForbiddenException('Only the receiving facility or the escalation chain can acknowledge');
    }
    await this.moveTo(id, 'ACKNOWLEDGED', user.id, async (tx) => {
      await tx.referral.update({ where: { id }, data: { acknowledgedAt: new Date(), acknowledgedBy: user.id } });
      await this.cancelPending(tx, id);
    }, { via });
    return this.wire(id);
  }

  async arrive(user: AuthUser, id: string): Promise<ReferralWire> {
    const r = await this.one(id);
    requireRole(user, r.toFacilityId, CARE_ROLES);
    await this.moveTo(id, 'ARRIVED', user.id, async (tx) => {
      // Next of kin hear that she has arrived (facility and code only), if she agreed to share referral updates.
      const to = await tx.facility.findUniqueOrThrow({ where: { id: r.toFacilityId }, select: { name: true } });
      await this.notifyKinWith(tx, r.episode.motherId, r.toFacilityId, id, 'KIN_ARRIVED', TEMPLATES.kinArrived(to.name, r.referenceCode));
    });
    return this.wire(id);
  }

  /** Closing is human: who and why are recorded (SDD 7.1, REF-11). */
  async close(user: AuthUser, id: string, req: CloseRequest): Promise<ReferralWire> {
    const r = await this.one(id);
    const receiver = hasRole(user, r.toFacilityId, CARE_ROLES);
    const sender = hasRole(user, r.fromFacilityId, CARE_ROLES);
    // The sender may close a referral nobody acknowledged, or one she never arrived for (for example
    // she came back to the sending clinic instead). Arrival and outcome are the receiving facility's call.
    if (!receiver && !(sender && (req.outcome === 'CLOSED_UNACKNOWLEDGED' || req.outcome === 'CLOSED_NOT_ARRIVED'))) {
      throw new ForbiddenException('Only the receiving facility can close this referral');
    }
    const reason = [req.result, req.note].filter(Boolean).join(' · ') || req.outcome;
    await this.moveTo(id, req.outcome, user.id, async (tx) => {
      await tx.referral.update({ where: { id }, data: { closedAt: new Date(), closedBy: user.id, closureReason: reason } });
      await this.cancelPending(tx, id);
    }, { outcome: req.outcome });
    return this.wire(id);
  }

  /**
   * The sending facility withdraws a referral that has not arrived (REF-22). Pending escalation steps are stopped,
   * everyone who was alerted is told to stand down, and next of kin who were told are told. Facility and code only.
   */
  async cancel(user: AuthUser, id: string, req: CancelReferralRequest): Promise<ReferralWire> {
    const r = await this.one(id);
    requireRole(user, r.fromFacilityId, CARE_ROLES);
    if (r.state === 'ARRIVED') throw new ConflictException('She has arrived: the receiving facility closes this referral');
    const reason = req.reason?.trim();
    await this.moveTo(id, 'CANCELLED', user.id, async (tx) => {
      await tx.referral.update({ where: { id }, data: { closedAt: new Date(), closedBy: user.id, closureReason: reason ? `Cancelled by the sending facility: ${reason}` : 'Cancelled by the sending facility' } });
      await this.cancelPending(tx, id);
      const from = await tx.facility.findUniqueOrThrow({ where: { id: r.fromFacilityId }, select: { name: true } });
      const to = await tx.facility.findUniqueOrThrow({ where: { id: r.toFacilityId }, select: { name: true } });
      await this.tellAlerted(tx, id, r, 'REFERRAL_CANCELLED', TEMPLATES.referralCancelled(from.name, r.referenceCode), 'cancel');
      await this.notifyKinWith(tx, r.episode.motherId, r.toFacilityId, id, 'KIN_CANCELLED', TEMPLATES.kinCancelled(to.name, r.referenceCode));
    });
    return this.wire(id);
  }

  /** Correct the reason while the referral is open. The encrypted payload the receiving clinician reads is updated too. */
  async amend(user: AuthUser, id: string, req: AmendReferralRequest): Promise<ReferralWire> {
    const r = await this.one(id);
    requireRole(user, r.fromFacilityId, CARE_ROLES);
    await this.prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<{ state: ReferralState }[]>`SELECT state FROM referral WHERE id = ${id}::uuid FOR UPDATE`;
      const state = rows[0]?.state;
      if (!state) throw new NotFoundException('Referral not found');
      if (isTerminal(state) || state === 'ARRIVED') throw new ConflictException('This referral can no longer be edited');
      const p = await tx.referralPayload.findUniqueOrThrow({ where: { referralId: id } });
      const payload = decryptField<ReferralPayloadWire>(p.bodyEnc);
      await tx.referralPayload.update({ where: { referralId: id }, data: { bodyEnc: encryptField({ ...payload, summary: req.reason }) } });
      await tx.referral.update({ where: { id }, data: { reason: req.reason } });
      const from = await tx.facility.findUniqueOrThrow({ where: { id: r.fromFacilityId }, select: { name: true } });
      await this.tellAlerted(tx, id, r, 'REFERRAL_UPDATED', TEMPLATES.referralUpdated(from.name, r.referenceCode), `amend:${uuidv7()}`);
      // The new text is not written to the audit detail, only that it changed.
      await this.audit.append(tx, { actorId: user.id, facilityId: r.toFacilityId, action: 'referral.amend', entity: 'referral', entityId: id, detail: { field: 'reason' } });
    });
    return this.wire(id);
  }

  /** Tells the people the ladder has already reached (or, if no level has fired yet, level 1). Same channels as the alert. */
  private async tellAlerted(tx: Tx, referralId: string, r: ReferralRow, templateCode: string, body: string, key: string) {
    const chain = r.chain as unknown as ChainWire;
    const fired = await tx.escalationStep.findMany({ where: { referralId, firedAt: { not: null } }, select: { level: true } });
    const levels = new Set(fired.map((s) => s.level));
    if (!levels.size) levels.add(chain.levels?.[0]?.level ?? 1);
    for (const level of (chain.levels ?? []).filter((l) => levels.has(l.level))) {
      const users = level.userIds.length ? await tx.user.findMany({ where: { id: { in: level.userIds } }, select: { id: true, phone: true } }) : [];
      for (const u of users) {
        for (const channel of level.channels) {
          if (channel === 'CALL') continue;
          await this.notify.send(tx, {
            facilityId: r.toFacilityId, referralId, channel, recipient: channel === 'SMS' ? u.phone ?? '' : u.id, recipientLabel: 'Receiving desk',
            templateCode, body, idemKey: `${referralId}:${key}:${u.id}:${channel}`,
            ...(channel === 'SMS' && !u.phone ? { suppressedReason: 'No phone number registered for this user' } : {}),
          });
        }
      }
    }
  }

  private async notifyKinWith(tx: Tx, motherId: string, facilityId: string, referralId: string, templateCode: string, body: string) {
    const kin = await tx.nextOfKin.findMany({ where: { motherId }, include: { consents: { where: { purpose: 'SMS_KIN' }, orderBy: { grantedAt: 'desc' } } } });
    const stopped = await this.kinSharingStopped(tx, motherId);
    for (const k of kin) {
      const c = k.consents[0];
      const consented = !!c && c.granted && !c.revokedAt;
      await this.notify.send(tx, {
        facilityId, referralId, motherId, channel: 'SMS', recipient: k.phone, recipientLabel: 'Next of kin', templateCode, body,
        idemKey: `${referralId}:${templateCode}:${k.id}`,
        ...(stopped ? { suppressedReason: 'The mother chose not to share referral updates' } : consented ? {} : { suppressedReason: 'No SMS consent recorded for this next of kin' }),
      });
    }
  }

  private cancelPending(tx: Tx, referralId: string) {
    return tx.escalationStep.updateMany({ where: { referralId, firedAt: null, cancelledAt: null }, data: { cancelledAt: new Date() } });
  }

  /** Row-locked state change through the shared state machine; a repeat of the current state is a no-op. */
  private async moveTo(
    referralId: string,
    to: ReferralState,
    actorId: string,
    sideEffects: (tx: Tx) => Promise<unknown>,
    detail: Record<string, string> = {},
  ) {
    await this.prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<{ state: ReferralState; to_facility_id: string }[]>`
        SELECT state, to_facility_id FROM referral WHERE id = ${referralId}::uuid FOR UPDATE`;
      const row = rows[0];
      if (!row) throw new NotFoundException('Referral not found');
      let next: ReferralState;
      try {
        next = transition(row.state, to);
      } catch (e) {
        if (e instanceof InvalidTransitionError) throw new ConflictException(e.message);
        throw e;
      }
      if (next === row.state) return; // duplicate: no-op
      await tx.referral.update({ where: { id: referralId }, data: { state: next } });
      await sideEffects(tx);
      await this.audit.append(tx, {
        actorId,
        facilityId: row.to_facility_id,
        action: `referral.${next.toLowerCase()}`,
        entity: 'referral',
        entityId: referralId,
        detail,
      });
    });
  }
}
