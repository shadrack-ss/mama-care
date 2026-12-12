import { META, db } from './db';

/**
 * Ask the browser not to evict our data (SDD 5.6). Record whether it was granted so the
 * UI can warn that offline data may be lost and sync more often.
 */
export async function requestPersistentStorage(): Promise<boolean> {
  const granted = (await navigator.storage?.persist?.()) ?? false;
  await db.meta.put({ key: META.persistentStorage, value: granted });
  return granted;
}

export async function storageEstimate() {
  const e = await navigator.storage?.estimate?.();
  return { usage: e?.usage ?? 0, quota: e?.quota ?? 0 };
}
