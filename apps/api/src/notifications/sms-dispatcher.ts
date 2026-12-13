import { Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { sendSms } from './egosms';
import { SECRET_TEMPLATES } from './notification.service';
import { normalizeUgandaMsisdn, smsMayReach, smsMode } from './sms-policy';

interface Queued { id: string; recipient: string; body: string; attempts: number }

/** A worker that claims a message owns it for this long; if it dies mid-send the message comes due again (at least once, never lost). */
const CLAIM_MS = 60_000;
/** Seconds to wait after the 1st, 2nd, 3rd, 4th failed try; the 5th failure is final. Quick at first: an escalation alert is urgent. */
const BACKOFF_S = [3, 10, 30, 60];
const MAX_ATTEMPTS = BACKOFF_S.length + 1;
const BATCH = 20;
const CONCURRENCY = 5;

/**
 * Sends the queued SMS rows through EgoSMS. Runs in the worker (embedded with RUN_WORKER=true, or the separate
 * process), because the API only writes the row inside its transaction; the text leaves after that commit.
 * Claims rows with FOR UPDATE SKIP LOCKED, so two workers never send the same message. One request per message,
 * so a refused number cannot hold up another person's alert. Idle when SMS is not live (no credentials, or a demo
 * environment with no allow-list): those rows were never queued.
 */
@Injectable()
export class SmsDispatcher implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly log = new Logger(SmsDispatcher.name);
  private timer?: NodeJS.Timeout;
  private busy = false;

  constructor(private readonly prisma: PrismaService) {}

  onApplicationBootstrap() {
    const every = Number(process.env.SMS_POLL_MS ?? 2000);
    this.timer = setInterval(() => void this.tick(), every);
    this.log.log(`SMS dispatcher polling every ${every} ms (mode: ${smsMode()})`);
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  /** Sends what is due now. Returns how many it tried. The clock is injectable for tests. */
  async tick(now: Date = new Date()): Promise<number> {
    if (this.busy) return 0;
    this.busy = true;
    try {
      // Columns are TIMESTAMP (no zone) holding UTC, so compare in UTC explicitly (as the escalation worker does).
      const until = new Date(now.getTime() + CLAIM_MS).toISOString();
      const claimed = await this.prisma.$queryRaw<Queued[]>`
        UPDATE notification SET next_attempt_at = (${until}::timestamptz AT TIME ZONE 'UTC')
        WHERE id IN (
          SELECT id FROM notification
          WHERE channel = 'SMS' AND delivery_status = 'QUEUED'
            AND template_code NOT IN (${Prisma.join([...SECRET_TEMPLATES])})
            AND (next_attempt_at IS NULL OR next_attempt_at <= (${now.toISOString()}::timestamptz AT TIME ZONE 'UTC'))
          ORDER BY next_attempt_at NULLS FIRST
          LIMIT ${BATCH}
          FOR UPDATE SKIP LOCKED)
        RETURNING id, recipient, body, attempts`;
      for (let i = 0; i < claimed.length; i += CONCURRENCY) {
        await Promise.all(claimed.slice(i, i + CONCURRENCY).map((row) => this.sendOne(row, now)));
      }
      return claimed.length;
    } catch (err) {
      this.log.error(`SMS dispatch failed: ${(err as Error).message}`);
      return 0;
    } finally {
      this.busy = false;
    }
  }

  private async sendOne(row: Queued, now: Date) {
    const msisdn = normalizeUgandaMsisdn(row.recipient);
    // Settings can change between queueing and sending (the allow-list was tightened, credentials removed).
    if (!msisdn || !smsMayReach(msisdn)) {
      await this.prisma.notification.update({ where: { id: row.id }, data: { deliveryStatus: 'SUPPRESSED', suppressedReason: 'Not allowed to receive a real SMS under the current settings', nextAttemptAt: null } });
      return;
    }
    try {
      const r = await sendSms(msisdn, row.body);
      await this.prisma.notification.update({ where: { id: row.id }, data: { deliveryStatus: 'SENT', sentAt: new Date(), attempts: row.attempts + 1, cost: r.cost, lastError: null, nextAttemptAt: null } });
    } catch (err) {
      const attempts = row.attempts + 1;
      const message = (err as Error).message.slice(0, 300); // the gateway's refusal, never the text
      if (attempts >= MAX_ATTEMPTS) {
        this.log.warn(`SMS ${row.id} failed for good after ${attempts} tries: ${message}`);
        await this.prisma.notification.update({ where: { id: row.id }, data: { deliveryStatus: 'FAILED', attempts, lastError: message, nextAttemptAt: null } });
      } else {
        const next = new Date(now.getTime() + BACKOFF_S[attempts - 1]! * 1000);
        await this.prisma.notification.update({ where: { id: row.id }, data: { attempts, lastError: message, nextAttemptAt: next } });
      }
    }
  }
}
