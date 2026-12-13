import type { EntryResult } from '@mama-care/shared';
import type { DataKey } from "../storage/crypto";
import { uuidv7 } from 'uuidv7';
import { encryptRecord } from '../storage/crypto';
import { db, type OutboxRow } from '../storage/db';

const PRIORITY_ENTITIES = new Set(['referral', 'referral_ack', 'referral_arrive', 'referral_close', 'referral_cancel', 'referral_amend']);

/**
 * Save a record and its outbox entry in ONE local transaction, so a crash cannot save one
 * without the other (SDD 5.1). The screen never waits for the network.
 */
export async function saveWithOutbox(
  key: DataKey,
  args: { entity: string; id?: string; facilityId: string; op: OutboxRow['op']; value: unknown },
): Promise<string> {
  const id = args.id ?? uuidv7();
  const sealed = await encryptRecord(key, args.value);
  await db.transaction('rw', db.records, db.outbox, async () => {
    await db.records.put({
      id,
      entity: args.entity,
      facilityId: args.facilityId,
      ...sealed,
      syncState: 'SAVED_LOCAL',
      updatedAt: Date.now(),
    });
    await db.outbox.add({
      idemKey: uuidv7(),
      entity: args.entity,
      entityId: id,
      op: args.op,
      ...sealed,
      clientTime: new Date().toISOString(),
      priority: PRIORITY_ENTITIES.has(args.entity) ? 1 : 0,
      attempts: 0,
    });
  });
  return id;
}

/** Age in ms of the oldest unsent referral, for the persistent banner (REF-6, REF-15). */
export async function oldestUnsentReferralAge(now = Date.now()): Promise<number | null> {
  const rows = await db.outbox.where('entity').equals('referral').toArray();
  if (!rows.length) return null;
  return now - Math.min(...rows.map((r) => Date.parse(r.clientTime)));
}

/**
 * Push pending entries: priority lane first as small requests, then the rest in batches.
 * Entries for one record keep their order. Retrying is safe: the server returns the
 * earlier answer for a known idempotency key (SDD 5.2).
 */
export async function pushOutbox(send: (rows: OutboxRow[]) => Promise<EntryResult[]>): Promise<void> {
  const pending = await db.outbox.orderBy('seq').toArray();
  const lanes = [pending.filter((r) => r.priority === 1), pending.filter((r) => r.priority === 0)];
  for (const lane of lanes) {
    for (let i = 0; i < lane.length; i += lane === lanes[0] ? 1 : 25) {
      const batch = lane.slice(i, i + (lane === lanes[0] ? 1 : 25));
      const results = await send(batch);
      await db.transaction('rw', db.outbox, db.records, async () => {
        for (const res of results) {
          const row = batch.find((b) => b.idemKey === res.idemKey);
          if (!row) continue;
          if (res.status === 'accepted') {
            await db.outbox.delete(row.seq!);
            await db.records.update(row.entityId, { syncState: 'ACCEPTED' });
          } else {
            // Refused by the server: keep it (nothing is lost) but record why, so the screen can say so.
            await db.outbox.update(row.seq!, { lastError: res.reason ?? 'Refused by the server', attempts: row.attempts + 1 });
            await db.records.update(row.entityId, { syncState: 'NEEDS_ATTENTION' });
          }
        }
      });
    }
  }
}
