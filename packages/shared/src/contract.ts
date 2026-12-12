import { z } from 'zod';
import { REFERRAL_STATES } from './referral-state';

/**
 * WIRE CONTRACT: the exact JSON the API returns and accepts, as zod schemas.
 * Both sides are held to this file:
 *  - the web mock (`apps/web/src/api/mock.ts`) is tested against it, so the frontend's
 *    expectations are executable;
 *  - the backend must validate its responses with `assertContract` (or parse with these
 *    schemas) in its own tests. A route is not "done" until its test passes.
 * Change a shape here first (PR tagging both owners), then implement both sides.
 * Docs: docs/api-contract.md. Times are ISO 8601 strings; ids are UUIDv7 strings.
 */
const id = z.string().uuid();
const iso = z.string().datetime({ offset: true });

export const urgencyWire = z.enum(['ROUTINE', 'URGENT', 'EMERGENCY']);
export const roleWire = z.enum(['NURSING', 'CLINICAL', 'ADMIN']);
export const referralStateWire = z.enum(REFERRAL_STATES);

export const ruleFlagWire = z.object({
  ruleCode: z.string(),
  ruleVersion: z.string(),
  kind: z.enum(['FINDING', 'UNRESOLVED']),
  severity: z.enum(['ELEVATED', 'HIGH']),
  evidence: z.record(z.unknown()),
  message: z.string(),
});

export const sessionWire = z.object({
  user: z.object({ id: z.string(), staffId: z.string(), name: z.string() }),
  memberships: z.array(z.object({ facilityId: id, facilityName: z.string(), role: roleWire })).min(1),
});

export const visitWire = z.object({ bp: z.string(), weight: z.string(), hb: z.string(), date: z.string() });

/** What the mothers list and profile screens render. */
export const motherWire = z.object({
  id,
  name: z.string(),
  age: z.number().int(),
  gravida: z.number().int(),
  anc: z.number().int(),
  edd: z.string(),
  village: z.string(),
  risk: z.enum(['low', 'medium', 'high']),
  bloodGroup: z.string(),
  kin: z.string(),
  phone: z.string(),
  latestBp: z.string(),
  /** Free text such as "11.9 g/dL" or "Not performed"; "Not performed" drives the unresolved-Hb styling. */
  latestHb: z.string(),
  flags: z.array(ruleFlagWire),
  visit: visitWire.optional(),
});

export const referralWire = z.object({
  id,
  motherId: id,
  fromFacilityId: id,
  toFacilityId: id,
  reason: z.string(),
  urgency: urgencyWire,
  state: referralStateWire,
  /** Short code carried in SMS and push; never clinical content. */
  referenceCode: z.string().regex(/^[A-Z0-9]{6}$/),
  /** T0: when the SERVER accepted the referral. */
  dispatchedAt: iso,
  acknowledgedAt: iso.optional(),
  acknowledgedBy: z.string().optional(),
  closedReason: z.string().optional(),
  /** Escalation position computed from server time; null once acknowledged or closed. */
  level: z.number().int().min(1).nullable(),
  cycle: z.number().int().min(0),
  nextDueAt: iso.nullable(),
});

export const messageWire = z.object({
  id: z.string(),
  motherId: id,
  at: iso,
  channel: z.enum(['SMS', 'PUSH']),
  to: z.enum(['Receiving desk', 'Next of kin', 'Mother']),
  text: z.string(),
  status: z.enum(['QUEUED', 'SENT', 'DELIVERED', 'FAILED_RETRIED', 'HELD_QUIET_HOURS', 'SUPPRESSED']),
  reason: z.string().optional(),
});

export const createReferralRequest = z.object({
  id,
  idemKey: z.string().min(8),
  motherId: id,
  fromFacilityId: id,
  toFacilityId: id,
  reason: z.string().min(1),
  urgency: urgencyWire,
  createdAt: iso,
});

export const loginRequest = z.object({ identifier: z.string().min(3), passphrase: z.string().min(8) });
export const acknowledgeRequest = z.object({ actorName: z.string().min(1) });
export const closeRequest = z.object({ reason: z.string().min(1) });
export const saveVisitRequest = z.object({ visit: visitWire, flags: z.array(ruleFlagWire) });

/** Every route the web calls today, with its request and response schema. */
export const ROUTES = {
  'POST /auth/login': { request: loginRequest, response: sessionWire },
  'GET /mothers': { response: z.array(motherWire) },
  'GET /referrals': { response: z.array(referralWire) },
  'POST /referrals': { request: createReferralRequest, response: referralWire },
  'POST /referrals/:id/acknowledge': { request: acknowledgeRequest, response: referralWire },
  'POST /referrals/:id/arrive': { response: referralWire },
  'POST /referrals/:id/close': { request: closeRequest, response: referralWire },
  'POST /mothers/:id/visits': { request: saveVisitRequest, response: motherWire },
  'GET /mothers/:id/messages': { response: z.array(messageWire) },
} as const;

export type RouteKey = keyof typeof ROUTES;
export type MotherWire = z.infer<typeof motherWire>;
export type ReferralWire = z.infer<typeof referralWire>;
export type MessageWire = z.infer<typeof messageWire>;
export type SessionWire = z.infer<typeof sessionWire>;

/**
 * Throws with readable issues when a request or response body does not match the contract.
 * Backend tests call this on every route's real output; the web mock test calls it too.
 */
export function assertContract(route: RouteKey, part: 'request' | 'response', body: unknown): void {
  const entry = ROUTES[route] as { request?: z.ZodTypeAny; response: z.ZodTypeAny };
  const schema = part === 'request' ? entry.request : entry.response;
  if (!schema) throw new Error(`${route} has no ${part} schema`);
  const r = schema.safeParse(body);
  if (!r.success) {
    const issues = r.error.issues.map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`).join('; ');
    throw new Error(`Contract violation on ${route} ${part}: ${issues}`);
  }
}
