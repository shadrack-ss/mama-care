import { ForbiddenException, HttpException, Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import type { MessageRecipientWire, MessageWire, SendMessageRequest } from '@mama-care/shared';
import { CARE_ROLES, requireRole, type AuthUser } from '../auth/current-user';
import { AuditService } from '../audit/audit.service';
import { NotificationService, TEMPLATES } from '../notifications/notification.service';
import { PrismaService } from '../prisma/prisma.service';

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
