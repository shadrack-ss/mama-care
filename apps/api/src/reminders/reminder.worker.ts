import { Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import { kampalaDate } from '../mothers/mother-view';
import { NotificationService, TEMPLATES } from '../notifications/notification.service';
import { isDemoEnvironment } from '../notifications/sms-policy';
import { PrismaService } from '../prisma/prisma.service';

const DAY = 864e5;
/** Texts go out between these hours in Kampala; the rest waits for the morning (quiet hours). */
const FROM_HOUR = 7;
const TO_HOUR = 20;
const BATCH = 300;

type Kind = 'BEFORE' | 'DAY' | 'MISSED';

export const remindersEnabled = () => {
  const v = process.env.REMINDERS_ENABLED;
  if (v === 'true') return true;
  if (v === 'false') return false;
  return !isDemoEnvironment(); // a demo environment holds synthetic mothers: opt in with REMINDERS_ENABLED=true
};

const kampalaHour = (d: Date) => Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Kampala', hour: '2-digit', hour12: false }).format(d)) % 24;
const dateText = (d: Date) => new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Kampala', weekday: 'short', day: 'numeric', month: 'short' }).format(d);
const dayDiff = (scheduled: Date, now: Date) => Math.round((Date.parse(kampalaDate(scheduled)) - Date.parse(kampalaDate(now))) / DAY);

/**
 * Visit reminders. A text to the mother, and to her next of kin if they agreed and she shares reminders with them:
 *  - the day before or two days before a visit (once),
 *  - on the morning of the visit (mother only),
 *  - after a missed visit, within a week (once).
 * Only to someone who agreed to SMS (and, for postnatal visits, to follow-up). Each text is unique per visit, kind and
 * person, so a worker restart or a second worker never repeats one. Runs in the worker.
 */
@Injectable()
export class ReminderWorker implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly log = new Logger(ReminderWorker.name);
  private timer?: NodeJS.Timeout;
  private busy = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly notify: NotificationService,
  ) {}

  onApplicationBootstrap() {
    if (!remindersEnabled()) {
      this.log.log('Visit reminders are off (demo environment: set REMINDERS_ENABLED=true to turn them on)');
      return;
    }
    const every = Number(process.env.REMINDER_POLL_MS ?? 60_000);
    this.timer = setInterval(() => void this.tick(), every);
    this.log.log(`Visit reminders on, checking every ${every} ms`);
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  /** Sends what is due now. Returns how many texts were recorded. The clock is injectable for tests. */
  async tick(now: Date = new Date()): Promise<number> {
    const hour = kampalaHour(now);
    if (hour < FROM_HOUR || hour >= TO_HOUR) return 0; // quiet hours
    if (this.busy) return 0;
    this.busy = true;
    try {
      const contacts = await this.prisma.contact.findMany({
        where: { completedAt: null, scheduledAt: { gte: new Date(now.getTime() - 8 * DAY), lte: new Date(now.getTime() + 3 * DAY) } },
        include: { episode: { select: { motherId: true } } },
        orderBy: { scheduledAt: 'asc' },
        take: BATCH,
      });
      const due = contacts.map((c) => ({ c, kind: this.kindOf(c.scheduledAt, now) })).filter((x): x is { c: (typeof contacts)[number]; kind: Kind } => !!x.kind);
      if (!due.length) return 0;

      const motherIds = [...new Set(due.map((x) => x.c.episode.motherId))];
      const mothers = new Map((await this.prisma.mother.findMany({ where: { id: { in: motherIds }, duplicateOfId: null }, include: { nextOfKin: true } })).map((m) => [m.id, m]));
      const facilities = new Map((await this.prisma.facility.findMany({ select: { id: true, name: true } })).map((f) => [f.id, f.name]));
      const consents = await this.prisma.consent.findMany({ where: { motherId: { in: motherIds }, purpose: { in: ['SMS_MOTHER', 'SMS_KIN', 'POSTNATAL_FOLLOW_UP'] } }, orderBy: { grantedAt: 'asc' } });
      const latest = new Map<string, boolean>(); // later rows overwrite earlier ones
      for (const k of consents) latest.set(`${k.motherId}:${k.purpose}:${k.nextOfKinId ?? ''}`, k.granted && !k.revokedAt);
      const yes = (motherId: string, purpose: string, kinId = '') => latest.get(`${motherId}:${purpose}:${kinId}`) === true;
      const sharing = new Map((await this.prisma.familySharing.findMany({ where: { motherId: { in: motherIds } } })).map((s) => [s.motherId, s]));

      let sent = 0;
      for (const { c, kind } of due) {
        const m = mothers.get(c.episode.motherId);
        if (!m) continue;
        const facility = facilities.get(m.facilityId) ?? 'the clinic';
        const when = dateText(c.scheduledAt);
        const postnatalOk = c.type === 'ANC' || yes(m.id, 'POSTNATAL_FOLLOW_UP');
        const toMother = !!m.phone && yes(m.id, 'SMS_MOTHER') && postnatalOk;
        const kinMayHear = kind !== 'DAY' && (sharing.get(m.id)?.reminders ?? true) && postnatalOk; // the morning-of text is for her only
        const body = {
          mother: kind === 'BEFORE' ? TEMPLATES.visitReminder(facility, when) : kind === 'DAY' ? TEMPLATES.visitToday(facility) : TEMPLATES.visitMissed(facility),
          kin: kind === 'BEFORE' ? TEMPLATES.kinVisitReminder(facility, when) : TEMPLATES.kinVisitMissed(facility),
        };
        await this.prisma.$transaction(async (tx) => {
          if (toMother) {
            await this.notify.send(tx, { facilityId: m.facilityId, motherId: m.id, channel: 'SMS', recipient: m.phone!, recipientLabel: 'Mother', templateCode: `REMINDER_${kind}`, body: body.mother, idemKey: `reminder:${c.id}:${kind}:mother` });
            sent++;
          }
          if (kinMayHear) {
            for (const k of m.nextOfKin) {
              if (!yes(m.id, 'SMS_KIN', k.id)) continue;
              await this.notify.send(tx, { facilityId: m.facilityId, motherId: m.id, channel: 'SMS', recipient: k.phone, recipientLabel: 'Next of kin', templateCode: `REMINDER_${kind}_KIN`, body: body.kin, idemKey: `reminder:${c.id}:${kind}:kin:${k.id}` });
              sent++;
            }
          }
        });
      }
      return sent;
    } catch (err) {
      this.log.error(`Reminder run failed: ${(err as Error).message}`);
      return 0;
    } finally {
      this.busy = false;
    }
  }

  private kindOf(scheduledAt: Date, now: Date): Kind | null {
    const d = dayDiff(scheduledAt, now);
    if (d >= 1 && d <= 2) return 'BEFORE';
    if (d === 0) return 'DAY';
    if (d <= -1 && d >= -7) return 'MISSED';
    return null;
  }
}
