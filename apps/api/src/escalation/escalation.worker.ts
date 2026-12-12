import { Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import { DEFAULT_ESCALATION_CHAIN, DEFAULT_REPEAT_INTERVAL_SECONDS, dueAt } from '@mama-care/shared';
import { uuidv7 } from 'uuidv7';
import { AuditService } from '../audit/audit.service';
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
 * Steps are claimed with FOR UPDATE SKIP LOCKED so two workers never fire the same
 * step; after a restart every overdue step fires at once, in level order (SDD 7.1).
 */
@Injectable()
export class EscalationWorker implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly log = new Logger(EscalationWorker.name);
  private timer?: NodeJS.Timeout;
  private busy = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  onApplicationBootstrap() {
    const every = Number(process.env.ESCALATION_POLL_MS ?? 1000);
    this.timer = setInterval(() => void this.tick(), every);
    this.log.log(`Escalation worker polling every ${every} ms`);
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  async tick(): Promise<number> {
    if (this.busy) return 0;
    this.busy = true;
    try {
      return await this.prisma.$transaction(async (tx) => {
        const due = await tx.$queryRaw<DueStep[]>`
          SELECT s.id, s.referral_id, s.level, s.cycle, r.state::text AS state, r.to_facility_id
          FROM escalation_step s
          JOIN referral r ON r.id = s.referral_id
          WHERE s.due_at <= now() AND s.fired_at IS NULL AND s.cancelled_at IS NULL
          ORDER BY s.due_at, s.level
          LIMIT 50
          FOR UPDATE OF s SKIP LOCKED`;

        for (const step of due) {
          await tx.escalationStep.update({ where: { id: step.id }, data: { firedAt: new Date() } });

          // Level 1 alerts the first circle; later levels widen it and flag the referral.
          if (step.level > 1 && (step.state === 'DISPATCHED' || step.state === 'DELIVERED')) {
            await tx.referral.update({ where: { id: step.referral_id }, data: { state: 'ESCALATING' } });
          }

          // TODO(notification): hand to NotificationService (consent, channel, language,
          // content limit) and send push + SMS in parallel (REF-5, SDD 7.2). Until that
          // service exists the step is recorded as fired but nothing is sent.
          await this.audit.append(tx, {
            facilityId: step.to_facility_id,
            action: 'escalation.fire',
            entity: 'referral',
            entityId: step.referral_id,
            detail: { level: step.level, cycle: step.cycle },
          });

          // After the last level, repeat the whole chain at a longer interval (SDD 7.1).
          const lastLevel = DEFAULT_ESCALATION_CHAIN[DEFAULT_ESCALATION_CHAIN.length - 1]!.level;
          if (step.level === lastLevel) {
            const t = new Date(Date.now() + DEFAULT_REPEAT_INTERVAL_SECONDS * 1000);
            await tx.escalationStep.createMany({
              data: DEFAULT_ESCALATION_CHAIN.map((l) => ({
                id: uuidv7(),
                referralId: step.referral_id,
                level: l.level,
                cycle: step.cycle + 1,
                dueAt: dueAt(t, l.offsetSeconds),
              })),
              skipDuplicates: true,
            });
          }
        }
        return due.length;
      });
    } catch (err) {
      this.log.error(`Escalation tick failed: ${(err as Error).message}`);
      return 0;
    } finally {
      this.busy = false;
    }
  }
}
