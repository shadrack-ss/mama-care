import { smsConfigured } from './egosms';

/**
 * Normalizes a Ugandan mobile number to the digits-only international form EgoSMS expects, no leading zero.
 * "0780900895", "+256 780 900 895" and "780900895" all become "256780900895". The shop POS rule, with one fix: a 9-digit number
 * that starts with 0 is rejected, not texted.
 */
export function normalizeUgandaMsisdn(input: string): string | null {
  const digits = input.replace(/\D/g, '');
  if (digits.startsWith('256') && digits.length === 12) return digits;
  if (digits.startsWith('0') && digits.length === 10) return `256${digits.slice(1)}`;
  if (digits.length === 9 && !digits.startsWith('0')) return `256${digits}`; // a 9-digit number starting 0 is a mistyped 10-digit one
  return null;
}

/** Numbers that may receive a real SMS, from SMS_ALLOWLIST (comma-separated, any format). Null when unset. */
function allowList(): Set<string> | null {
  const raw = (process.env.SMS_ALLOWLIST ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  if (!raw.length) return null;
  return new Set(raw.map((n) => normalizeUgandaMsisdn(n)).filter((n): n is string => !!n));
}

/** A demo environment holds synthetic data, whose phone numbers could belong to real people. */
export const isDemoEnvironment = () => process.env.FAMILY_DEMO_CODES === 'true' || process.env.DEMO_RESET_ENABLED === 'true';

export type SmsMode =
  /** No credentials: messages are recorded and logged, nothing leaves (development and the test suite). */
  | 'mock'
  /** Credentials set, but this is a demo environment with no allow-list: nothing real is sent, so synthetic numbers are never texted. */
  | 'demo-blocked'
  | 'live';

export function smsMode(): SmsMode {
  if (!smsConfigured()) return 'mock';
  if (isDemoEnvironment() && !allowList()) return 'demo-blocked';
  return 'live';
}

/** Whether a real SMS may go to this number now. */
export function smsMayReach(msisdn: string): boolean {
  if (smsMode() !== 'live') return false;
  const allow = allowList();
  return !allow || allow.has(msisdn);
}

/** For /health: how SMS is set up, without revealing any credential. */
export function smsStatus(): string {
  const mode = smsMode();
  if (mode !== 'live') return mode;
  const allow = allowList();
  return allow ? `live (allow-list of ${allow.size})` : 'live';
}
