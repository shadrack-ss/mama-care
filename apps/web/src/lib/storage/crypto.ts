/**
 * Local-store encryption (SDD 8.2): a random data key encrypts each record with AES-GCM;
 * the data key is itself wrapped by a key derived from the user's passphrase.
 * The data key lives in memory only while the app is unlocked.
 *
 * TODO: swap PBKDF2 for Argon2id (WASM) with PBKDF2 as fallback, then measure unlock
 * time on a low-end handset (SDD 9.6). PBKDF2 here is the stated fallback, not the end state.
 */
const PBKDF2_ITERATIONS = 600_000;
const enc = new TextEncoder();
const dec = new TextDecoder();

const b64 = (u: Uint8Array) => btoa(String.fromCharCode(...u));
const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0)) as Uint8Array<ArrayBuffer>;

export const MIN_PASSPHRASE_LENGTH = 8;

/**
 * Plain-text fallback for review builds opened over http://<ip>, where browsers hide WebCrypto
 * (it needs a secure context). Records are only base64 encoded, NOT encrypted, and the app
 * shows a banner while this is active. Real use requires HTTPS.
 */
export type PlainKey = { readonly plain: true };
export type DataKey = CryptoKey | PlainKey;
export const PLAIN: PlainKey = { plain: true };
export const hasWebCrypto = () => typeof crypto !== "undefined" && !!crypto.subtle;
export const isPlainKey = (k: unknown): k is PlainKey => !!k && (k as PlainKey).plain === true;
const PLAIN_WRAPPED: WrappedKey = { salt: "", iv: "", wrapped: "plain", iterations: 0 };

export interface WrappedKey {
  salt: string;
  iv: string;
  wrapped: string;
  iterations: number;
}

async function deriveKek(passphrase: string, salt: Uint8Array<ArrayBuffer>, iterations: number): Promise<CryptoKey> {
  const base = await crypto.subtle.importKey('raw', enc.encode(passphrase) as Uint8Array<ArrayBuffer>, 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt, iterations, hash: 'SHA-256' },
    base,
    { name: 'AES-GCM', length: 256 },
    false,
    ['wrapKey', 'unwrapKey'],
  );
}

/** Create a fresh data key and wrap it under the passphrase. */
export async function createWrappedKey(passphrase: string): Promise<{ dataKey: DataKey; wrapped: WrappedKey }> {
  if (passphrase.length < MIN_PASSPHRASE_LENGTH) throw new Error('Passphrase too short');
  if (!hasWebCrypto()) return { dataKey: PLAIN, wrapped: PLAIN_WRAPPED };
  const dataKey = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt']);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const kek = await deriveKek(passphrase, salt, PBKDF2_ITERATIONS);
  const wrapped = new Uint8Array(await crypto.subtle.wrapKey('raw', dataKey, kek, { name: 'AES-GCM', iv }));
  return {
    dataKey,
    wrapped: { salt: b64(salt), iv: b64(iv), wrapped: b64(wrapped), iterations: PBKDF2_ITERATIONS },
  };
}

/** Unwrap the data key; throws on a wrong passphrase (GCM tag mismatch). */
export async function unlock(passphrase: string, w: WrappedKey): Promise<DataKey> {
  if (w.wrapped === "plain") return PLAIN;
  if (!hasWebCrypto()) throw new Error("This phone's data was saved securely. Open the https:// address to unlock it.");
  const kek = await deriveKek(passphrase, unb64(w.salt), w.iterations);
  return crypto.subtle.unwrapKey(
    'raw',
    unb64(w.wrapped),
    kek,
    { name: 'AES-GCM', iv: unb64(w.iv) },
    { name: 'AES-GCM', length: 256 },
    true, // extractable so a tab can remember it across a refresh (see state/app.tsx); it only ever lives in memory or tab storage
    ['encrypt', 'decrypt'],
  );
}

/** For "stay signed in on this tab": the raw data key as text. Plain (http demo) keys are a marker. */
export async function exportDataKey(k: DataKey): Promise<string> {
  if (isPlainKey(k)) return "plain";
  return b64(new Uint8Array(await crypto.subtle.exportKey('raw', k)));
}
export async function importDataKey(s: string): Promise<DataKey> {
  if (s === "plain") return PLAIN;
  return crypto.subtle.importKey('raw', unb64(s) as Uint8Array<ArrayBuffer>, { name: 'AES-GCM' }, true, ['encrypt', 'decrypt']);
}

export async function encryptRecord(key: DataKey, value: unknown): Promise<{ iv: string; ct: string }> {
  if (isPlainKey(key)) return { iv: "", ct: b64(enc.encode(JSON.stringify(value))) };
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, enc.encode(JSON.stringify(value))));
  return { iv: b64(iv), ct: b64(ct) };
}

export async function decryptRecord<T>(key: DataKey, rec: { iv: string; ct: string }): Promise<T> {
  if (isPlainKey(key)) return JSON.parse(dec.decode(unb64(rec.ct))) as T;
  const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(rec.iv) }, key, unb64(rec.ct));
  return JSON.parse(dec.decode(pt)) as T;
}

/**
 * Change the passphrase that protects this device's data key, keeping the key (and so every encrypted
 * record and queued write) unchanged. Called after the server accepted the new passphrase.
 */
export async function rewrapKey(oldPassphrase: string, newPassphrase: string, w: WrappedKey): Promise<WrappedKey> {
  if (w.wrapped === "plain" || !hasWebCrypto()) return w;
  if (newPassphrase.length < MIN_PASSPHRASE_LENGTH) throw new Error('Passphrase too short');
  const dataKey = await unlock(oldPassphrase, w); // extractable, so it can be wrapped again
  if (isPlainKey(dataKey)) return w;
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const kek = await deriveKek(newPassphrase, salt, PBKDF2_ITERATIONS);
  const wrapped = new Uint8Array(await crypto.subtle.wrapKey('raw', dataKey, kek, { name: 'AES-GCM', iv }));
  return { salt: b64(salt), iv: b64(iv), wrapped: b64(wrapped), iterations: PBKDF2_ITERATIONS };
}
