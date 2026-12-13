import { ConflictException, ForbiddenException, HttpException, Injectable, NotFoundException, UnauthorizedException } from '@nestjs/common';
import { SENSITIVE_CODES } from '@mama-care/shared';
import type {
  AccessEmergencyRequest, AccessGrantRequest, AccessListItemWire, AccessRequestRequest, AccessRequestResponse, AccessWire,
  FamilyAccessResponse, SharedRecordWire,
} from '@mama-care/shared';
import { createHmac, randomInt, timingSafeEqual } from 'node:crypto';
import { uuidv7 } from 'uuidv7';
import { AuditService } from '../audit/audit.service';
import { CARE_ROLES, facilitiesWith, requireRole, type AuthUser, type FamilyViewer } from '../auth/current-user';
import { NotificationService, TEMPLATES } from '../notifications/notification.service';
import { PrismaService } from '../prisma/prisma.service';
import { toFlagWire, toResultWire, motherInclude } from './mother-view';
import { buildSummary } from './summary';
import type { Tx } from './types';

const DAY = 864e5;
/** How long a grant lasts. Her own yes: 90 days. A next of kin answering for her: 14 days. An emergency: 24 hours. */
const LIFETIME_MS = { MOTHER: 90 * DAY, KIN: 14 * DAY, EMERGENCY: DAY } as const;
const CODE_TTL_MS = 10 * 60_000;
const MAX_TRIES = 5;
/** Texts to one mother about records access per hour: a clinician cannot be used to pester her. */
const MAX_REQUESTS_PER_HOUR = 5;

function hash(challengeId: string, code: string): string {
  const secret = process.env.JWT_SECRET;
  if (!secret) throw new Error('JWT_SECRET must be set');
  return createHmac('sha256', secret).update(`access-code:${challengeId}:${code}`).digest('hex');
}
const same = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
const hint = (phone: string) => `ends ${phone.replace(/\D/g, '').slice(-3)}`;
const RISK_LABEL: Record<string, string> = {
  previousCaesarean: 'Previous caesarean', sickleCellDisease: 'Sickle cell disease', multiples: 'Multiple pregnancy', chronicHypertension: 'Chronic hypertension', other: 'Other risk factor',
};

/**
 * A mother who moves to another facility without a referral. The new facility finds her by exact Mama Care ID or
 * national ID (lookup), then asks for her consent: a one-time code to her phone, or, only when she cannot answer, to a
 * next of kin. With the code the facility reads her full history, read-only, for a limited time. She can see who has
 * access and end it. HIV and syphilis come only with her own specific yes. In an emergency a clinician can open it for
 * 24 hours with a reason; the facility's in-charge is alerted. Every step is audited; records are never merged.
 */
@Injectable()
export class AccessService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly notify: NotificationService,
  ) {}

  private async names(ids: string[]): Promise<Map<string, string>> {
    const rows = await this.prisma.facility.findMany({ where: { id: { in: [...new Set(ids)] } }, select: { id: true, name: true } });
    return new Map(rows.map((f) => [f.id, f.name]));
  }

  private wire(a: { id: string; motherId: string; facilityId: string; createdAt: Date; expiresAt: Date; consentBy: string; includeSensitive: boolean; revokedAt: Date | null }, facilityName: string): AccessWire {
    return {
      id: a.id, motherId: a.motherId, facilityId: a.facilityId, facilityName, grantedAt: a.createdAt.toISOString(), expiresAt: a.expiresAt.toISOString(),
      consentBy: a.consentBy as AccessWire['consentBy'], includeSensitive: a.includeSensitive, revokedAt: a.revokedAt?.toISOString() ?? null,
    };
  }

  /** A mother at ANOTHER facility, found and not merged away. */
  private async elsewhere(motherId: string, facilityId: string) {
    const m = await this.prisma.mother.findFirst({ where: { id: motherId, duplicateOfId: null }, include: { nextOfKin: { orderBy: { clientTime: 'asc' } } } });
    if (!m) throw new NotFoundException('Mother not found');
    if (m.facilityId === facilityId) throw new ConflictException('She is registered at your facility: open her record directly');
    return m;
  }

  // ---------- step 1: ask ----------

  async request(user: AuthUser, motherId: string, req: AccessRequestRequest): Promise<AccessRequestResponse> {
    requireRole(user, req.facilityId, CARE_ROLES);
    const m = await this.elsewhere(motherId, req.facilityId);
    const recent = await this.prisma.accessChallenge.count({ where: { motherId, createdAt: { gt: new Date(Date.now() - 3600_000) } } });
    if (recent >= MAX_REQUESTS_PER_HOUR) throw new HttpException('Too many requests for this mother. Try again later', 429);

    let phone: string | null;
    let who: string;
    if (req.via === 'MOTHER') {
      phone = m.phone;
      who = 'Mother';
      if (!phone) throw new ConflictException('She has no phone number on record. Ask a next of kin, or use emergency access');
    } else {
      const kin = m.nextOfKin.find((k) => k.id === req.kinId);
      if (!kin) throw new NotFoundException('Next of kin not found');
      phone = kin.phone;
      who = kin.relationship;
    }
    const [facility] = await this.prisma.facility.findMany({ where: { id: req.facilityId }, select: { name: true } });
    const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
    const challengeId = uuidv7();
    const idemKey = `access-code:${challengeId}`;
    const body = req.via === 'MOTHER' ? TEMPLATES.accessCode(facility!.name, code) : TEMPLATES.accessCodeKin(facility!.name, code);
    await this.prisma.$transaction(async (tx) => {
      await tx.accessChallenge.create({
        data: {
          id: challengeId, motherId, facilityId: req.facilityId, requestedBy: user.id, via: req.via, kinId: req.via === 'KIN' ? req.kinId! : null,
          includeSensitive: req.via === 'MOTHER' && !!req.includeSensitive, reason: req.reason ?? null, codeHash: hash(challengeId, code),
          expiresAt: new Date(Date.now() + CODE_TTL_MS),
        },
      });
      await this.notify.send(tx, {
        facilityId: m.facilityId, motherId, channel: 'SMS', recipient: phone!, recipientLabel: req.via === 'MOTHER' ? 'Mother' : 'Next of kin',
        templateCode: 'ACCESS_CODE', body, loggedBody: body.replace(code, '******'), idemKey,
      });
      await this.audit.append(tx, { actorId: user.id, facilityId: req.facilityId, action: 'mother.access_requested', entity: 'mother', entityId: motherId, detail: { via: req.via, includeSensitive: req.via === 'MOTHER' && !!req.includeSensitive } });
    });
    await this.notify.deliverNow(idemKey, phone, body); // out only after the commit; the code is never stored
    return {
      ok: true, challengeId, sentTo: `${who} (${hint(phone)})`, expiresInSeconds: CODE_TTL_MS / 1000,
      ...(process.env.FAMILY_DEMO_CODES === 'true' ? { demoCode: code } : {}),
    };
  }

  // ---------- step 2: the code ----------

  async grant(user: AuthUser, motherId: string, req: AccessGrantRequest): Promise<AccessWire> {
    const ch = await this.prisma.accessChallenge.findUnique({ where: { id: req.challengeId } });
    // Only the person who asked can complete it, and only for that mother.
    if (!ch || ch.motherId !== motherId || ch.requestedBy !== user.id) throw new NotFoundException('Request not found');
    requireRole(user, ch.facilityId, CARE_ROLES);
    if (ch.consumedAt || ch.expiresAt.getTime() < Date.now() || ch.attempts >= MAX_TRIES) throw new UnauthorizedException('That code has expired. Ask for a new one');
    if (!same(hash(ch.id, req.code), ch.codeHash)) {
      await this.prisma.accessChallenge.update({ where: { id: ch.id }, data: { attempts: { increment: 1 } } });
      throw new UnauthorizedException('The code is not correct');
    }
    const m = await this.prisma.mother.findUniqueOrThrow({ where: { id: motherId }, select: { id: true, facilityId: true, phone: true } });
    const by = ch.via === 'KIN' ? 'KIN' : 'MOTHER';
    const access = await this.prisma.$transaction(async (tx) => {
      await tx.accessChallenge.update({ where: { id: ch.id }, data: { consumedAt: new Date() } });
      const a = await tx.recordAccess.create({
        data: {
          id: uuidv7(), motherId, facilityId: ch.facilityId, grantedBy: user.id, consentBy: by, consentKinId: ch.kinId,
          includeSensitive: by === 'MOTHER' && ch.includeSensitive, reason: ch.reason, expiresAt: new Date(Date.now() + LIFETIME_MS[by]),
        },
      });
      await this.audit.append(tx, { actorId: user.id, facilityId: ch.facilityId, action: 'mother.access_granted', entity: 'mother', entityId: motherId, detail: { consentBy: by, includeSensitive: a.includeSensitive, accessId: a.id } });
      if (by === 'KIN') await this.tellMother(tx, m, ch.facilityId, 'kin', a.id);
      return a;
    });
    const [name] = [(await this.names([ch.facilityId])).get(ch.facilityId) ?? ''];
    return this.wire(access, name);
  }

  // ---------- emergency ----------

  async emergency(user: AuthUser, motherId: string, req: AccessEmergencyRequest): Promise<AccessWire> {
    requireRole(user, req.facilityId, CARE_ROLES);
    const m = await this.elsewhere(motherId, req.facilityId);
    const facilityName = (await this.names([req.facilityId])).get(req.facilityId) ?? '';
    const access = await this.prisma.$transaction(async (tx) => {
      const a = await tx.recordAccess.create({
        data: { id: uuidv7(), motherId, facilityId: req.facilityId, grantedBy: user.id, consentBy: 'EMERGENCY', includeSensitive: false, reason: req.reason, expiresAt: new Date(Date.now() + LIFETIME_MS.EMERGENCY) },
      });
      await this.audit.append(tx, { actorId: user.id, facilityId: req.facilityId, action: 'mother.access_emergency', entity: 'mother', entityId: motherId, detail: { accessId: a.id } });
      // The in-charge hears at once and reviews it. Facility and a reference only.
      const ref = a.id.slice(-6).toUpperCase();
      const charges = await tx.userFacilityRole.findMany({ where: { facilityId: req.facilityId, role: 'ADMIN' }, include: { user: { select: { id: true, phone: true } } } });
      for (const c of charges) {
        for (const channel of ['PUSH', 'SMS'] as const) {
          await this.notify.send(tx, {
            facilityId: req.facilityId, channel, recipient: channel === 'SMS' ? c.user.phone ?? '' : c.user.id, recipientLabel: 'Receiving desk',
            templateCode: 'ACCESS_EMERGENCY', body: TEMPLATES.accessEmergency(facilityName, ref), idemKey: `access-emergency:${a.id}:${c.user.id}:${channel}`,
            ...(channel === 'SMS' && !c.user.phone ? { suppressedReason: 'No phone number registered for this user' } : {}),
          });
        }
      }
      await this.tellMother(tx, m, req.facilityId, 'emergency', a.id);
      return a;
    });
    return this.wire(access, facilityName);
  }

  /** She is told when someone else consented for her, or in an emergency (transparency; never clinical). */
  private async tellMother(tx: Tx, m: { id: string; facilityId: string; phone: string | null }, facilityId: string, how: 'kin' | 'emergency', accessId: string) {
    const name = (await tx.facility.findUniqueOrThrow({ where: { id: facilityId }, select: { name: true } })).name;
    const consent = await tx.consent.findFirst({ where: { motherId: m.id, purpose: 'SMS_MOTHER', nextOfKinId: null }, orderBy: { grantedAt: 'desc' } });
    const ok = !!m.phone && !!consent && consent.granted && !consent.revokedAt;
    await this.notify.send(tx, {
      facilityId: m.facilityId, motherId: m.id, channel: 'SMS', recipient: m.phone ?? '', recipientLabel: 'Mother', templateCode: 'ACCESS_NOTICE',
      body: TEMPLATES.accessNotice(name, how), idemKey: `access-notice:${accessId}`,
      ...(ok ? {} : { suppressedReason: m.phone ? 'No SMS consent recorded for this mother' : 'No phone number on record' }),
    });
  }

  // ---------- reading ----------

  async shared(user: AuthUser, motherId: string): Promise<SharedRecordWire> {
    const facilities = facilitiesWith(user, CARE_ROLES);
    if (!facilities.length) throw new ForbiddenException('Requires NURSING or CLINICAL at a facility');
    const now = new Date();
    const grant = await this.prisma.recordAccess.findFirst({
      where: { motherId, facilityId: { in: facilities }, revokedAt: null, expiresAt: { gt: now } },
      orderBy: { createdAt: 'desc' },
    });
    if (!grant) throw new ForbiddenException('Her record has not been shared with your facility. Ask for her consent first');

    const m = await this.prisma.mother.findUniqueOrThrow({ where: { id: motherId }, include: motherInclude });
    const eps = await this.prisma.pregnancyEpisode.findMany({
      where: { motherId },
      orderBy: { serverReceivedAt: 'desc' },
      include: {
        contacts: { orderBy: { scheduledAt: 'asc' }, include: { observations: { where: { supersededBy: null } } } },
        riskFlags: { where: { status: { in: ['OPEN', 'ACKNOWLEDGED'] } }, orderBy: { raisedAt: 'asc' } },
        delivery: true,
        referrals: { orderBy: { createdAt: 'asc' } },
      },
    });
    const names = await this.names([m.facilityId, grant.facilityId, ...eps.flatMap((e) => [e.facilityId, ...e.referrals.flatMap((r) => [r.fromFacilityId, r.toFacilityId]), ...e.contacts.map((c) => c.facilityId)])]);
    const nm = (id: string) => names.get(id) ?? '';
    const keep = (code: string) => grant.includeSensitive || !SENSITIVE_CODES.includes(code as (typeof SENSITIVE_CODES)[number]);

    await this.prisma.$transaction(async (tx) => {
      await tx.recordAccess.update({ where: { id: grant.id }, data: { viewCount: { increment: 1 }, lastViewedAt: now } });
      await this.audit.append(tx, { actorId: user.id, facilityId: grant.facilityId, action: 'mother.shared_view', entity: 'mother', entityId: motherId, detail: { accessId: grant.id } });
    });

    return {
      access: this.wire(grant, nm(grant.facilityId)),
      summary: buildSummary(m, nm(m.facilityId), now, { includeSensitive: grant.includeSensitive, access: { id: grant.id, expiresAt: grant.expiresAt.toISOString() } }),
      episodes: eps.map((e) => {
        const h = (e.obstetricHistory ?? {}) as Record<string, unknown>;
        return {
          id: e.id, status: e.status, edd: e.edd.toISOString().slice(0, 10), gravida: e.gravida, para: e.para, facilityName: nm(e.facilityId),
          riskFactors: Object.entries(RISK_LABEL).filter(([k]) => h[k] === true).map(([, label]) => label),
          visits: e.contacts
            .filter((c) => c.observations.length > 0)
            .map((c) => ({
              at: (c.completedAt ?? c.scheduledAt).toISOString(), type: c.type, facilityName: nm(c.facilityId),
              results: c.observations.filter((o) => keep(o.code)).map((o) => toResultWire(o)),
            })),
          flags: e.riskFlags.map(toFlagWire),
          delivery: e.delivery ? { at: e.delivery.deliveredAt.toISOString(), mode: e.delivery.mode } : null,
          referrals: e.referrals.map((r) => ({ at: (r.dispatchedAt ?? r.createdAt).toISOString(), fromFacilityName: nm(r.fromFacilityId), toFacilityName: nm(r.toFacilityId), urgency: r.urgency, state: r.state })),
        };
      }),
    };
  }

  /** Active grants at the caller's facilities. The in-charge (ADMIN) sees them too, to review emergency use. */
  async list(user: AuthUser): Promise<AccessListItemWire[]> {
    const facilities = facilitiesWith(user, [...CARE_ROLES, 'ADMIN']);
    if (!facilities.length) throw new ForbiddenException('Requires a role at a facility');
    const rows = await this.prisma.recordAccess.findMany({ where: { facilityId: { in: facilities }, revokedAt: null, expiresAt: { gt: new Date() } }, orderBy: { createdAt: 'desc' }, take: 100 });
    const mothers = new Map((await this.prisma.mother.findMany({ where: { id: { in: rows.map((r) => r.motherId) } }, select: { id: true, name: true, careId: true, facilityId: true } })).map((x) => [x.id, x]));
    const users = new Map((await this.prisma.user.findMany({ where: { id: { in: rows.map((r) => r.grantedBy) } }, select: { id: true, name: true } })).map((u) => [u.id, u.name]));
    const names = await this.names([...rows.map((r) => r.facilityId), ...[...mothers.values()].map((x) => x.facilityId)]);
    return rows.flatMap((r) => {
      const m = mothers.get(r.motherId);
      if (!m) return [];
      return [{ ...this.wire(r, names.get(r.facilityId) ?? ''), motherName: m.name, careId: m.careId, homeFacilityName: names.get(m.facilityId) ?? '', grantedByName: users.get(r.grantedBy) ?? 'Unknown', viewCount: r.viewCount }];
    });
  }

  // ---------- the mother's side ----------

  async familyList(v: FamilyViewer): Promise<FamilyAccessResponse> {
    if (v.role !== 'MOTHER') throw new ForbiddenException('Only the mother can see who has access to her record');
    const rows = await this.prisma.recordAccess.findMany({ where: { motherId: v.motherId, revokedAt: null, expiresAt: { gt: new Date() } }, orderBy: { createdAt: 'desc' } });
    const names = await this.names(rows.map((r) => r.facilityId));
    return { grants: rows.map((r) => ({ ...this.wire(r, names.get(r.facilityId) ?? ''), viewCount: r.viewCount, lastViewedAt: r.lastViewedAt?.toISOString() ?? null })) };
  }

  async familyRevoke(v: FamilyViewer, accessId: string): Promise<{ ok: true }> {
    if (v.role !== 'MOTHER') throw new ForbiddenException('Only the mother can end access to her record');
    const a = await this.prisma.recordAccess.findUnique({ where: { id: accessId } });
    if (!a || a.motherId !== v.motherId) throw new NotFoundException('Access not found');
    if (a.revokedAt) return { ok: true };
    await this.prisma.$transaction(async (tx) => {
      await tx.recordAccess.update({ where: { id: accessId }, data: { revokedAt: new Date() } });
      await this.audit.append(tx, { facilityId: a.facilityId, action: 'mother.access_revoked', entity: 'mother', entityId: v.motherId, detail: { accessId, by: 'mother' } });
    });
    return { ok: true };
  }
}
