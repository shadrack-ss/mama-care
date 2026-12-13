import Dexie, { type Table } from 'dexie';
import type { WrappedKey } from './crypto';

/** Encrypted record envelope: only id/scope/sync fields stay in the clear so we can index. */
export interface StoredRecord {
  id: string;
  entity: string;
  facilityId: string;
  iv: string;
  ct: string;
  syncState: 'SAVED_LOCAL' | 'SENDING' | 'ACCEPTED' | 'NEEDS_ATTENTION';
  updatedAt: number;
}

export interface OutboxRow {
  seq?: number;
  idemKey: string;
  entity: string;
  entityId: string;
  op: 'create' | 'update' | 'event';
  /** Encrypted like any other record. */
  iv: string;
  ct: string;
  clientTime: string;
  priority: 0 | 1;
  attempts: number;
  /** The server's reason when it refused this entry (not a network failure). Never patient detail: error codes and messages only. */
  lastError?: string;
}

export interface MetaRow {
  key: string;
  value: unknown;
}

class MamaCareDb extends Dexie {
  records!: Table<StoredRecord, string>;
  outbox!: Table<OutboxRow, number>;
  meta!: Table<MetaRow, string>;

  constructor() {
    super('mama-care');
    this.version(1).stores({
      records: 'id, entity, facilityId, syncState, updatedAt',
      // priority lane: referrals, acknowledgements and closures sort first (SDD 5.1)
      outbox: '++seq, idemKey, priority, entity, entityId',
      meta: 'key',
    });
  }
}

export const db = new MamaCareDb();

export const META = {
  wrappedKey: 'wrappedKey',
  deviceId: 'deviceId',
  syncCursor: 'syncCursor',
  persistentStorage: 'persistentStorage',
  session: 'session',
} as const;

export async function getWrappedKey(): Promise<WrappedKey | undefined> {
  return (await db.meta.get(META.wrappedKey))?.value as WrappedKey | undefined;
}

/** Writes queued on this device that the server has not accepted yet. */
export const unsentCount = () => db.outbox.count();

/**
 * Forget everything stored on this device (cached lists and the data key). Only called when nothing is queued
 * and the server has just accepted the sign-in, so the cache is re-fetchable and no clinical write is lost.
 */
export async function resetLocalStore(): Promise<void> {
  await db.transaction("rw", db.records, db.outbox, db.meta, async () => {
    await db.records.clear();
    await db.outbox.clear();
    await db.meta.delete(META.wrappedKey);
  });
}
