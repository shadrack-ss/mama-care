import { Injectable, Logger, Module } from '@nestjs/common';
import { uuidv7 } from 'uuidv7';
import type { Tx } from '../mothers/types';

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

  async send(tx: Tx, m: OutboundMessage): Promise<void> {
    if (BANNED.test(m.body)) throw new Error(`Template ${m.templateCode} contains clinical content and was blocked`);
    const existing = await tx.notification.findUnique({ where: { idemKey: m.idemKey } });
    if (existing) return;
    const now = new Date();
    const suppressed = !!m.suppressedReason;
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
        deliveryStatus: suppressed ? 'SUPPRESSED' : 'SENT',
        suppressedReason: m.suppressedReason ?? null,
        sentAt: now,
      },
    });
    if (!suppressed) this.deliver(m);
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
  referralCancelled: (from: string, code: string) =>
    `Referral ${code} from ${from} was cancelled by the sending facility. No action needed.`,
  referralUpdated: (from: string, code: string) =>
    `Referral ${code} from ${from} was updated. Open Mama Care to read the update.`,
  kinCancelled: (to: string, code: string) =>
    `Mama Care: the referral to ${to} was cancelled by the clinic. Please follow the clinic's advice. Ref ${code}.`,
  kinReferred: (to: string, code: string) =>
    `Mama Care: your family member has been referred to ${to}. Please go there to support her. Ref ${code}.`,
} as const;
