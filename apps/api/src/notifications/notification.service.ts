import { Injectable, Logger, Module } from '@nestjs/common';
import { uuidv7 } from 'uuidv7';
import type { Tx } from '../mothers/types';
import { PrismaService } from '../prisma/prisma.service';
import { sendSms } from './egosms';
import { normalizeUgandaMsisdn, smsMayReach, smsMode } from './sms-policy';

/** Messages whose real text is never stored (the log keeps a redacted copy), so they are sent straight after commit, not from the queue. */
export const SECRET_TEMPLATES = ['FAMILY_CODE', 'ACCESS_CODE'] as const;

export interface OutboundMessage {
  facilityId: string;
  referralId?: string;
  motherId?: string;
  channel: 'PUSH' | 'SMS';
  /** Phone number for SMS, user id for push. */
  recipient: string;
  recipientLabel: 'Mother' | 'Next of kin' | 'Receiving desk';
  templateCode: string;
  body: string;
  /** Unique per step and recipient, so a repeated step never double-sends. */
  idemKey: string;
  /** Set when consent or a phone number is missing: recorded, never sent (MSG-10). */
  suppressedReason?: string;
  /**
   * What the message log stores and the mock provider prints, when it must differ from `body`:
   * a sign-in code is sent but never written down, or staff reading the log could use it.
   */
  loggedBody?: string;
}

/** Words that must never appear in an SMS or push body (MSG-11): no conditions, results or risk. */
const BANNED = /\b(anaemi|anemi|haemoglobin|hemoglobin|\bhb\b|pressure|pre-?eclampsia|eclampsia|sickle|hiv|syphilis|positive|risk|high-risk|flag|diagnos|bleed|haemorrhage|stillbirth)/i;

/**
 * The single sender for every message (MSG-1, SDD 7.2). For the demo the provider is a mock:
 * the message is written to the notification table (which the message log and SMS preview read)
 * and marked SENT. A real gateway (D1) plugs in behind `deliver` without touching callers.
 */
@Injectable()
export class NotificationService {
  private readonly log = new Logger('Notify');

  constructor(private readonly prisma: PrismaService) {}

  async send(tx: Tx, m: OutboundMessage): Promise<void> {
    if (BANNED.test(m.body)) throw new Error(`Template ${m.templateCode} contains clinical content and was blocked`);
    const existing = await tx.notification.findUnique({ where: { idemKey: m.idemKey } });
    if (existing) return;
    const now = new Date();
    let suppressedReason = m.suppressedReason;
    // A real SMS is queued (QUEUED) and sent after this transaction commits. Everything else is recorded and
    // logged as before: no credentials (development, tests), a synthetic demo number that is not on the allow-list.
    let real = false;
    if (!suppressedReason && m.channel === 'SMS' && smsMode() !== 'mock') {
      const msisdn = normalizeUgandaMsisdn(m.recipient);
      if (!msisdn) suppressedReason = 'Not a valid Ugandan mobile number';
      else real = smsMayReach(msisdn);
    }
    const suppressed = !!suppressedReason;
    await tx.notification.create({
      data: {
        id: uuidv7(),
        referralId: m.referralId ?? null,
        motherId: m.motherId ?? null,
        facilityId: m.facilityId,
        channel: m.channel,
        recipient: m.recipient,
        recipientLabel: m.recipientLabel,
        templateCode: m.templateCode,
        templateVersion: 1,
        body: m.loggedBody ?? m.body,
        idemKey: m.idemKey,
        deliveryStatus: suppressed ? 'SUPPRESSED' : real ? 'QUEUED' : 'SENT',
        suppressedReason: suppressedReason ?? null,
        sentAt: real ? null : now,
      },
    });
    if (!suppressed && !real) this.deliver(m);
  }

  /**
   * Sends a message that must not be stored (a sign-in code) right after its transaction committed, then records
   * the result on its log row. A no-op unless `send` queued it for real delivery. The text never touches the log.
   */
  async deliverNow(idemKey: string, recipient: string, body: string): Promise<void> {
    const row = await this.prisma.notification.findUnique({ where: { idemKey }, select: { id: true, deliveryStatus: true } });
    const msisdn = normalizeUgandaMsisdn(recipient);
    if (!row || row.deliveryStatus !== 'QUEUED' || !msisdn) return;
    try {
      const r = await sendSms(msisdn, body);
      await this.prisma.notification.update({ where: { id: row.id }, data: { deliveryStatus: 'SENT', sentAt: new Date(), attempts: 1, cost: r.cost, lastError: null } });
    } catch (e) {
      this.log.warn(`SMS to a family member failed: ${(e as Error).message}`);
      await this.prisma.notification.update({ where: { id: row.id }, data: { deliveryStatus: 'FAILED', attempts: 1, lastError: (e as Error).message.slice(0, 300) } });
    }
  }

  /** Mock provider: logs instead of calling a gateway. Never logs the body's recipient details beyond the channel. */
  private deliver(m: OutboundMessage) {
    this.log.log(`[mock ${m.channel}] ${m.templateCode} -> ${m.recipientLabel}: ${m.loggedBody ?? m.body}`);
  }
}

@Module({ providers: [NotificationService], exports: [NotificationService] })
export class NotificationModule {}

export const TEMPLATES = {
  referralAlert: (from: string, code: string) =>
    `Urgent referral incoming. From ${from}. Ref ${code}. Details are hidden until you unlock the app.`,
  familyCode: (code: string) => `Mama Care sign-in code: ${code}. It expires in 10 minutes. Do not share it.`,
  familyHelpClinic: (facility: string, code: string) =>
    `Help request from a mother registered at ${facility}. Ref ${code}. Open Mama Care to see who.`,
  familyHelpKin: (facility: string, code: string) =>
    `Mama Care: your family member has asked for help. Please call her or take her to ${facility} now. Ref ${code}.`,
  // Clinic to mother, and to next of kin: facility name and a date, nothing about her health.
  visitReminder: (facility: string, date: string) => `Mama Care: you have a clinic visit at ${facility} on ${date}. Please come. If you cannot, please call the clinic.`,
  visitToday: (facility: string) => `Mama Care: your clinic visit at ${facility} is today. We look forward to seeing you.`,
  visitMissed: (facility: string) => `Mama Care: we missed you at ${facility}. Please come as soon as you can.`,
  kinVisitReminder: (facility: string, date: string) => `Mama Care: your family member has a clinic visit at ${facility} on ${date}. Please help her get there.`,
  kinVisitMissed: (facility: string) => `Mama Care: your family member missed her clinic visit at ${facility}. Please remind her to go as soon as she can.`,
  comeToClinic: (facility: string) => `Mama Care: please come to ${facility} as soon as you can. Ask for the antenatal desk.`,
  kinComeToClinic: (facility: string) => `Mama Care: please ask your family member to come to ${facility} as soon as she can.`,
  callClinic: (facility: string) => `Mama Care: please call ${facility} when you can.`,
  kinCallClinic: (facility: string) => `Mama Care: please ask your family member to call ${facility} when she can.`,
  custom: (facility: string, text: string) => `Mama Care (${facility}): ${text}`,
  kinArrived: (to: string, code: string) => `Mama Care: your family member has arrived at ${to}. Ref ${code}.`,
  accessCode: (facility: string, code: string) =>
    `Mama Care: ${facility} asks to read your health records. Your code is ${code}. Give it only to the clinician with you. It expires in 10 minutes.`,
  accessCodeKin: (facility: string, code: string) =>
    `Mama Care: ${facility} asks to read a family member's health records because she cannot answer for herself. Code ${code}. Give it only to the clinician with you. It expires in 10 minutes.`,
  accessNotice: (facility: string, how: 'kin' | 'emergency') =>
    how === 'kin'
      ? `Mama Care: ${facility} was given access to your health records with a family member's consent, because you could not answer. You can stop this in the Mama Care app.`
      : `Mama Care: ${facility} opened your health records in an emergency. You can see who has access, and stop it, in the Mama Care app.`,
  accessEmergency: (facility: string, ref: string) =>
    `Emergency record access was used at ${facility}. Ref ${ref}. Please review it in Mama Care.`,
  referralCancelled: (from: string, code: string) =>
    `Referral ${code} from ${from} was cancelled by the sending facility. No action needed.`,
  referralUpdated: (from: string, code: string) =>
    `Referral ${code} from ${from} was updated. Open Mama Care to read the update.`,
  kinCancelled: (to: string, code: string) =>
    `Mama Care: the referral to ${to} was cancelled by the clinic. Please follow the clinic's advice. Ref ${code}.`,
  kinReferred: (to: string, code: string) =>
    `Mama Care: your family member has been referred to ${to}. Please go there to support her. Ref ${code}.`,
} as const;
