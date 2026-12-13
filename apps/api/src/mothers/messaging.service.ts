import { ForbiddenException, HttpException, Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { BROADCASTS_PER_DAY, findBlockedSmsWord, type BroadcastAudienceWire, type BroadcastRequest, type BroadcastResponse, type MessageRecipientWire, type MessageWire, type SendMessageRequest } from '@mama-care/shared';
import { CARE_ROLES, requireRole, type AuthUser } from '../auth/current-user';
import { AuditService } from '../audit/audit.service';
import { NotificationService, TEMPLATES } from '../notifications/notification.service';
import { PrismaService } from '../prisma/prisma.service';
import { smsMode } from '../notifications/sms-policy';

const MAX_PER_DAY = 10;
const dateText = (d: Date) => new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Kampala', weekday: 'short', day: 'numeric', month: 'short' }).format(d);

/**
 * A nurse or doctor texts the mother or one of her next of kin. Approved wordings or a short note; the notification
 * sender refuses clinical words, so nothing about her health can leave by SMS (CLAUDE.md rule 3). Only someone who
 * agreed to SMS is texted; otherwise the log records "Not sent" and why. Real delivery is the SMS worker's job.
 */
@Injectable()
export class MessagingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly notify: NotificationService,
  ) {}

  async send(user: AuthUser, motherId: string, req: SendMessageRequest): Promise<MessageWire> {
    const m = await this.prisma.mother.findFirst({ where: { id: motherId, duplicateOfId: null }, include: { nextOfKin: true } });
    if (!m) throw new NotFoundException('Mother not found');
    requireRole(user, m.facilityId, CARE_ROLES); // her own facility's staff, not a facility that merely has access to her record

    const idemKey = `manual:${req.idemKey}`;
    const again = await this.prisma.notification.findUnique({ where: { idemKey } });
    if (again) return this.wire(again);

    // A clinician cannot be used to pester her: ten manual texts a day per mother.
    const since = new Date(Date.now() - 864e5);
    const today = await this.prisma.notification.count({ where: { motherId, idemKey: { startsWith: 'manual:' }, OR: [{ sentAt: { gte: since } }, { sentAt: null }] } });
    if (today >= MAX_PER_DAY) throw new HttpException('Too many messages to this mother today. Try again tomorrow', 429);

    const kin = req.to === 'KIN' ? m.nextOfKin.find((k) => k.id === req.kinId) : undefined;
    if (req.to === 'KIN' && !kin) throw new NotFoundException('Next of kin not found');
    const phone = kin ? kin.phone : m.phone;
    const consent = await this.prisma.consent.findFirst({
      where: kin ? { motherId, purpose: 'SMS_KIN', nextOfKinId: kin.id } : { motherId, purpose: 'SMS_MOTHER', nextOfKinId: null },
      orderBy: { grantedAt: 'desc' },
    });
    const consented = !!consent && consent.granted && !consent.revokedAt;
    const suppressedReason = !phone ? 'No phone number on record' : !consented ? (kin ? 'No SMS consent recorded for this next of kin' : 'No SMS consent recorded for this mother') : undefined;

    const facility = (await this.prisma.facility.findUniqueOrThrow({ where: { id: m.facilityId }, select: { name: true } })).name;
    const body = await this.body(req, motherId, facility, !!kin);

    try {
      await this.prisma.$transaction(async (tx) => {
        await this.notify.send(tx, {
          facilityId: m.facilityId, motherId, channel: 'SMS', recipient: phone ?? '', recipientLabel: kin ? 'Next of kin' : 'Mother',
          templateCode: `MANUAL_${req.template}`, body, idemKey, ...(suppressedReason ? { suppressedReason } : {}),
        });
        await this.audit.append(tx, { actorId: user.id, facilityId: m.facilityId, action: 'mother.message_sent', entity: 'mother', entityId: motherId, detail: { to: req.to, template: req.template, sent: !suppressedReason } });
      });
    } catch (e) {
      if (/contains clinical content/.test((e as Error).message)) {
        throw new UnprocessableEntityException('A text message cannot carry medical details. Remove words about results, conditions or risk and try again');
      }
      throw e;
    }
    return this.wire(await this.prisma.notification.findUniqueOrThrow({ where: { idemKey } }));
  }

  /** Every mother at one facility, split into who a text to everyone would reach and who it would not. */
  private async audience(facilityId: string) {
    const mothers = await this.prisma.mother.findMany({ where: { facilityId, duplicateOfId: null }, select: { id: true, phone: true } });
    const consents = await this.prisma.consent.findMany({ where: { facilityId, purpose: 'SMS_MOTHER', motherId: { in: mothers.map((m) => m.id) } }, orderBy: { grantedAt: 'asc' } });
    const agreed = new Map<string, boolean>();
    for (const c of consents) agreed.set(c.motherId, c.granted && !c.revokedAt);
    const will = mothers.filter((m) => m.phone && agreed.get(m.id) === true);
    return { total: mothers.length, will, noPhone: mothers.filter((m) => !m.phone).length, noConsent: mothers.filter((m) => m.phone && agreed.get(m.id) !== true).length };
  }

  private async sentToday(facilityId: string): Promise<number> {
    const day = new Date(); day.setUTCHours(day.getUTCHours() + 3); day.setUTCHours(0, 0, 0, 0); day.setUTCHours(day.getUTCHours() - 3); // midnight in Kampala
    return this.prisma.auditEntry.count({ where: { action: 'messages.broadcast', facilityId, at: { gte: day } } });
  }

  async broadcastAudience(user: AuthUser, facilityId: string): Promise<BroadcastAudienceWire> {
    requireRole(user, facilityId, CARE_ROLES);
    const f = await this.prisma.facility.findUnique({ where: { id: facilityId }, select: { name: true } });
    if (!f) throw new NotFoundException('Facility not found');
    const a = await this.audience(facilityId);
    return { facilityId, facilityName: f.name, total: a.total, willReceive: a.will.length, noConsent: a.noConsent, noPhone: a.noPhone, sentToday: await this.sentToday(facilityId), dailyLimit: BROADCASTS_PER_DAY, mode: smsMode() };
  }

  /**
   * One text to every mother at the nurse's facility who has a phone and agreed to texts. The words are the nurse's own, with
   * the clinical-word blocker (rule 3) and the facility name in front; there is no name or detail per mother. Mothers who
   * did not agree get nothing and no record. At most three a day per facility. Replaying the same request sends nothing twice.
   */
  async broadcast(user: AuthUser, req: BroadcastRequest): Promise<BroadcastResponse> {
    requireRole(user, req.facilityId, CARE_ROLES);
    const blocked = findBlockedSmsWord(req.text);
    if (blocked) throw new UnprocessableEntityException(`A text message cannot carry medical details. Take out "${blocked}" and try again`);
    const prefix = `broadcast:${req.idemKey}:`;
    const f = await this.prisma.facility.findUniqueOrThrow({ where: { id: req.facilityId }, select: { name: true } });
    const text = TEMPLATES.custom(f.name, req.text.trim());
    const a = await this.audience(req.facilityId);

    const done = await this.prisma.notification.count({ where: { idemKey: { startsWith: prefix } } });
    if (done > 0) return { sent: done, notSent: a.total - done, text, mode: smsMode() }; // a replay

    if ((await this.sentToday(req.facilityId)) >= BROADCASTS_PER_DAY) throw new HttpException(`This facility has already sent ${BROADCASTS_PER_DAY} texts to everyone today. Try again tomorrow.`, 429);
    if (a.will.length === 0) throw new UnprocessableEntityException('No mother here has a phone number and has agreed to texts');
    await this.prisma.$transaction((tx) => this.audit.append(tx, { actorId: user.id, facilityId: req.facilityId, action: 'messages.broadcast', entity: 'facility', entityId: req.facilityId, detail: { recipients: a.will.length } }));

    // One small transaction per mother, a few at a time: a slow link never holds one long transaction, and a retry is safe.
    const queue = [...a.will];
    const worker = async () => {
      for (let m = queue.shift(); m; m = queue.shift()) {
        await this.prisma.$transaction((tx) => this.notify.send(tx, {
          facilityId: req.facilityId, motherId: m.id, channel: 'SMS', recipient: m.phone!, recipientLabel: 'Mother',
          templateCode: 'MANUAL_BROADCAST', body: text, idemKey: `${prefix}${m.id}`,
        }));
      }
    };
    await Promise.all([worker(), worker(), worker(), worker()]);
    return { sent: a.will.length, notSent: a.total - a.will.length, text, mode: smsMode() };
  }

  /** Who can be texted, with whether each agreed to SMS. For the compose box. */
  async recipients(user: AuthUser, motherId: string): Promise<MessageRecipientWire[]> {
    const m = await this.prisma.mother.findFirst({ where: { id: motherId, duplicateOfId: null }, include: { nextOfKin: { orderBy: [{ clientTime: 'asc' }, { idemKey: 'asc' }] } } });
    if (!m) throw new NotFoundException('Mother not found');
    requireRole(user, m.facilityId, CARE_ROLES);
    const consents = await this.prisma.consent.findMany({ where: { motherId, purpose: { in: ['SMS_MOTHER', 'SMS_KIN'] } }, orderBy: { grantedAt: 'asc' } });
    const latest = new Map<string, boolean>();
    for (const c of consents) latest.set(`${c.purpose}:${c.nextOfKinId ?? ''}`, c.granted && !c.revokedAt);
    const hint = (p: string | null) => (p ? `ends ${p.replace(/\D/g, '').slice(-3)}` : null);
    return [
      { role: 'MOTHER', label: 'Mother', name: m.name, phoneHint: hint(m.phone), smsConsent: !!m.phone && latest.get('SMS_MOTHER:') === true },
      ...m.nextOfKin.map((k) => ({ role: 'KIN' as const, kinId: k.id, label: k.relationship, name: k.name, phoneHint: hint(k.phone), smsConsent: latest.get(`SMS_KIN:${k.id}`) === true })),
    ];
  }

  private async body(req: SendMessageRequest, motherId: string, facility: string, toKin: boolean): Promise<string> {
    switch (req.template) {
      case 'COME_TO_CLINIC': return toKin ? TEMPLATES.kinComeToClinic(facility) : TEMPLATES.comeToClinic(facility);
      case 'CALL_CLINIC': return toKin ? TEMPLATES.kinCallClinic(facility) : TEMPLATES.callClinic(facility);
      case 'CUSTOM': return TEMPLATES.custom(facility, req.text!);
      case 'VISIT_REMINDER': {
        let when: Date | undefined = req.visitOn ? new Date(`${req.visitOn}T09:00:00+03:00`) : undefined;
        if (!when) {
          const next = await this.prisma.contact.findFirst({ where: { completedAt: null, scheduledAt: { gte: new Date(Date.now() - 864e5) }, episode: { motherId } }, orderBy: { scheduledAt: 'asc' } });
          when = next?.scheduledAt;
        }
        if (!when) throw new UnprocessableEntityException('Choose the visit date: she has no visit scheduled');
        return toKin ? TEMPLATES.kinVisitReminder(facility, dateText(when)) : TEMPLATES.visitReminder(facility, dateText(when));
      }
    }
  }

  private wire(n: { id: string; motherId: string | null; sentAt: Date | null; deliveredAt: Date | null; channel: string; recipientLabel: string; body: string; deliveryStatus: string; suppressedReason: string | null; lastError: string | null }): MessageWire {
    const statuses = new Set(['QUEUED', 'SENT', 'DELIVERED', 'FAILED_RETRIED', 'FAILED', 'HELD_QUIET_HOURS', 'SUPPRESSED']);
    return {
      id: n.id, motherId: n.motherId!, at: (n.sentAt ?? n.deliveredAt ?? new Date()).toISOString(), channel: n.channel as MessageWire['channel'],
      to: n.recipientLabel as MessageWire['to'], text: n.body, status: (statuses.has(n.deliveryStatus) ? n.deliveryStatus : 'QUEUED') as MessageWire['status'],
      ...(n.suppressedReason ? { reason: n.suppressedReason } : n.deliveryStatus === 'FAILED' && n.lastError ? { reason: n.lastError } : {}),
    };
  }
}
