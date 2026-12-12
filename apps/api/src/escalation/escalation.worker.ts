import { Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import { DEFAULT_REPEAT_INTERVAL_SECONDS, dueAt, type ChainWire } from '@mama-care/shared';
import { uuidv7 } from 'uuidv7';
import { AuditService } from '../audit/audit.service';
import type { Tx } from '../mothers/types';
import { NotificationService, TEMPLATES } from '../notifications/notification.service';
import { PrismaService } from '../prisma/prisma.service';

interface DueStep {
  id: string;
  referral_id: string;
  level: number;
  cycle: number;
  state: string;
  to_facility_id: string;
}

/**
 * Fires due escalation steps. Runs in the separate worker process (SDD 9.1).
 * Steps are claimed with FOR UPDATE SKIP LOCKED so two workers never fire the same step;
 * after a restart every overdue step fires at once, in level order (SDD 7.1).
 * Recipients come from the chain snapshot the referral started with (contract: chain userIds).
 */
@Injectable()
export class EscalationWorker implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly log = new Logger(EscalationWorker.name);
  private timer?: NodeJS.Timeout;
  private busy = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly notify: NotificationService,
  ) {}

  onApplicationBootstrap() {
    const every = Number(process.env.ESCALATION_POLL_MS ?? 1000);
    this.timer = setInterval(() => void this.tick(), every);
    this.log.log(`Escalation worker polling every ${every} ms`);
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  /** Fires every step due at `now`. The clock is injectable so tests can run the ladder in milliseconds. */
  async tick(now: Date = new Date()): Promise<number> {
    if (this.busy) return 0;
    this.busy = true;
    try {
      return await this.prisma.$transaction(async (tx) => {
        // Columns are TIMESTAMP (no zone) holding UTC, so compare in UTC explicitly: a server
        // whose TimeZone is Africa/Kampala would otherwise see every step as 3 hours overdue.
        const due = await tx.$queryRaw<DueStep[]>`
          SELECT s.id, s.referral_id, s.level, s.cycle, r.state::text AS state, r.to_facility_id
          FROM escalation_step s
          JOIN referral r ON r.id = s.referral_id
          WHERE s.due_at <= (${now.toISOString()}::timestamptz AT TIME ZONE 'UTC')
            AND s.fired_at IS NULL AND s.cancelled_at IS NULL
          ORDER BY s.due_at, s.level
          LIMIT 50
          FOR UPDATE OF s SKIP LOCKED`;
        for (const step of due) await this.fire(tx, step, now);
        return due.length;
      });
    } catch (err) {
      this.log.error(`Escalation tick failed: ${(err as Error).message}`);
      return 0;
    } finally {
      this.busy = false;
    }
  }

  private async fire(tx: Tx, step: DueStep, now: Date) {
    await tx.escalationStep.update({ where: { id: step.id }, data: { firedAt: now } });
    const referral = await tx.referral.findUniqueOrThrow({ where: { id: step.referral_id }, include: { fromFacility: true } });
    const chain = referral.chain as unknown as ChainWire;
    const level = chain.levels?.find((l) => l.level === step.level);

    // Level 1 alerts the first circle; later levels widen it and mark the referral as escalating.
    if (step.level > 1 && (step.state === 'DISPATCHED' || step.state === 'DELIVERED')) {
      await tx.referral.update({ where: { id: step.referral_id }, data: { state: 'ESCALATING' } });
    }

    // Push and SMS go out in parallel (REF-5); bodies carry facility and code only (MSG-11).
    const users = level?.userIds.length
      ? await tx.user.findMany({ where: { id: { in: level.userIds } }, select: { id: true, phone: true } })
      : [];
    const body = TEMPLATES.referralAlert(referral.fromFacility.name, referral.referenceCode);
    for (const u of users) {
      for (const channel of level!.channels) {
        if (channel === 'CALL') continue; // level 4 call is a label only (decision O3)
        await this.notify.send(tx, {
          facilityId: step.to_facility_id,
          referralId: step.referral_id,
          channel,
          recipient: channel === 'SMS' ? u.phone ?? '' : u.id,
          recipientLabel: 'Receiving desk',
          templateCode: 'REFERRAL_ALERT',
          body,
          idemKey: `${step.id}:${u.id}:${channel}`,
          ...(channel === 'SMS' && !u.phone ? { suppressedReason: 'No phone number registered for this user' } : {}),
        });
      }
    }

    await this.audit.append(tx, {
      facilityId: step.to_facility_id,
      action: 'escalation.fire',
      entity: 'referral',
      entityId: step.referral_id,
      detail: { level: step.level, cycle: step.cycle, recipients: users.length },
    });

    // After the last level, repeat the whole chain at the longer interval (SDD 7.1).
    const levels = chain.levels ?? [];
    const last = levels[levels.length - 1];
    if (last && step.level === last.level) {
      const t = new Date(now.getTime() + (chain.repeatEverySeconds ?? DEFAULT_REPEAT_INTERVAL_SECONDS) * 1000);
      const first = levels[0]!.offsetSeconds;
      await tx.escalationStep.createMany({
        data: levels.map((l) => ({
          id: uuidv7(),
          referralId: step.referral_id,
          level: l.level,
          cycle: step.cycle + 1,
          dueAt: dueAt(t, l.offsetSeconds - first),
        })),
        skipDuplicates: true,
      });
    }
  }
}
