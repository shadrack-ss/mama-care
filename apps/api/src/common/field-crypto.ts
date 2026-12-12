import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

/**
 * Field-level AES-256-GCM for referral payloads and mental health data (SDD 8.4).
 * Layout: [12-byte iv][16-byte tag][ciphertext]. The key lives outside the database.
 */
function key(): Buffer {
  const hex = process.env.PAYLOAD_KEY_HEX;
  if (!hex || hex.length !== 64) throw new Error('PAYLOAD_KEY_HEX must be 64 hex characters');
  return Buffer.from(hex, 'hex');
}

export function encryptField(plain: unknown): Uint8Array<ArrayBuffer> {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', key(), iv);
  const ct = Buffer.concat([c.update(JSON.stringify(plain), 'utf8'), c.final()]);
  return new Uint8Array(Buffer.concat([iv, c.getAuthTag(), ct]));
}

export function decryptField<T = unknown>(blob: Uint8Array): T {
  const b = Buffer.from(blob);
  const d = createDecipheriv('aes-256-gcm', key(), b.subarray(0, 12));
  d.setAuthTag(b.subarray(12, 28));
  return JSON.parse(Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8'));
}
