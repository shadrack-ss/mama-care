/**
 * SMS through EgoSMS (Pahappa Comms, https://developers.pahappa.com): plain `fetch` against their HTTP API, the
 * same client the shop POS uses for its daily report.
 *
 * EgoSMS answers HTTP 200 even when it refuses a message ("Wrong Username or Password.", no credit, a bad number),
 * so the body's `Status` is the only thing that says whether it went. Anything but "OK" throws.
 *
 * Which address: EgoSMS runs two platforms and an account belongs to one of them. Accounts made on the older one
 * (www.egosms.co) are refused by the newer Pahappa Comms address with "Wrong Username or Password.". The default is
 * the older address; `EGOSMS_API_URL` switches to https://comms.egosms.co/api/v1/json/ for a newer account.
 *
 * Credentials come only from the environment (CLAUDE.md rule 8). Errors never include the message text: some
 * messages (sign-in codes) must not be written anywhere.
 */

const DEFAULT_API_URL = 'https://www.egosms.co/api/v1/json/';
const TIMEOUT_MS = 20_000;

interface EgoSmsAnswer {
  Status?: string;
  Message?: string;
  Cost?: number;
  MsgFollowUpUniqueCode?: string;
}

export interface SmsResult {
  /** Credits EgoSMS charged, when it said. */
  cost: number | null;
}

export function smsConfigured(): boolean {
  return Boolean(process.env.EGOSMS_USERNAME && process.env.EGOSMS_PASSWORD);
}

/** `number` is the digits-only international form, e.g. `256780900895` (see `normalizeUgandaMsisdn`). */
export async function sendSms(number: string, message: string): Promise<SmsResult> {
  const username = process.env.EGOSMS_USERNAME;
  const password = process.env.EGOSMS_PASSWORD;
  if (!username || !password) throw new Error('EgoSMS is not configured');

  const senderid = process.env.EGOSMS_SENDER_ID || 'MamaCare';
  const response = await fetch(process.env.EGOSMS_API_URL || DEFAULT_API_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      method: 'SendSms',
      userdata: { username, password },
      msgdata: [{ number, message, senderid, priority: 1 }],
    }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  const answer = (await response.json().catch(() => null)) as EgoSmsAnswer | null;
  if (!answer || answer.Status !== 'OK') {
    throw new Error(`EgoSMS send failed: ${answer?.Message ?? `${response.status} ${response.statusText}`}`);
  }
  return { cost: typeof answer.Cost === 'number' ? answer.Cost : null };
}
