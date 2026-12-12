import { decryptRecord, encryptRecord } from "./crypto";
import type { DataKey } from "./crypto";
import { db } from "./db";

/**
 * Encrypted read cache so lists survive a reload while offline (SDD 5.1: the phone holds
 * only what it needs). Clinical data is never stored in the clear.
 */
export async function saveCache(key: DataKey, name: string, value: unknown) {
  await db.meta.put({ key: `cache:${name}`, value: await encryptRecord(key, value) });
}

export async function loadCache<T>(key: DataKey, name: string): Promise<T | undefined> {
  const row = (await db.meta.get(`cache:${name}`))?.value as { iv: string; ct: string } | undefined;
  if (!row) return undefined;
  try { return await decryptRecord<T>(key, row); } catch { return undefined; }
}
