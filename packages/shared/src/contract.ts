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
  /** Assigned by the server when the flag is stored. */
  id: z.string().optional(),
  status: z.enum(['OPEN', 'ACKNOWLEDGED', 'RESOLVED']).optional(),
});

export const deviceStatusWire = z.enum(['PENDING', 'APPROVED', 'REVOKED']);

export const sessionWire = z.object({
  user: z.object({ id: z.string(), staffId: z.string(), name: z.string() }),
  memberships: z.array(z.object({ facilityId: id, facilityName: z.string(), role: roleWire })).min(1),
  /** A pending device may sign in but cannot read or write data until an administrator approves it. */
  device: z.object({ code: z.string(), label: z.string(), status: deviceStatusWire, requestedAt: iso }).optional(),
});

export const visitWire = z.object({ bp: z.string(), weight: z.string(), hb: z.string(), date: z.string() });

/** What the mothers list and profile screens render. */
export const motherWire = z.object({
  id,
  /** Human-readable code, for example M-0231. */
  code: z.string(),
  /** Drives the Due and Overdue chips and filters on the mothers list. */
  dueStatus: z.enum(['ON_TRACK', 'DUE', 'OVERDUE']),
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
  delivered: z.object({ at: iso, mode: z.string() }).optional(),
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


// ---------- Registration (screens B1 to B4) ----------
export const riskFactorWire = z.enum(['PREVIOUS_CAESAREAN', 'MULTIPLES', 'CHRONIC_HYPERTENSION', 'SICKLE_CELL', 'OTHER']);
export const languageWire = z.enum(['en', 'lg', 'nyn']);

export const registerMotherRequest = z
  .object({
    id,
    idemKey: z.string().min(8),
    facilityId: id,
    name: z.string().min(1),
    dateOfBirth: z.string().date().optional(),
    estimatedAge: z.number().int().min(10).max(60).optional(),
    village: z.string().min(1),
    phone: z.string().min(7).optional(),
    languageCode: languageWire,
    lmp: z.string().date().optional(),
    edd: z.string().date(),
    gravida: z.number().int().min(1),
    parity: z.number().int().min(0),
    bloodGroup: z.string().optional(),
    riskFactors: z.array(riskFactorWire),
    /** Recorded separately per purpose, with who obtained it (REG-10). */
    consent: z.object({
      smsMother: z.boolean(),
      shareWithKin: z.boolean(),
      postnatalFollowUp: z.boolean(),
      readAloud: z.boolean(),
      recordedBy: z.string().min(1),
    }),
    /** Exactly two: the spouse or partner and a second caretaker (REG-7). */
    nextOfKin: z
      .array(z.object({ name: z.string().min(1), phone: z.string().min(7), relationship: z.string().min(1) }))
      .length(2),
    /** Required when the mother is under 18 (REG-13); never delays an emergency referral. */
    guardian: z.object({ name: z.string().min(1), phone: z.string().min(7), relationship: z.string().min(1) }).optional(),
    clientTime: iso,
  })
  .refine((m) => m.dateOfBirth || m.estimatedAge, { message: 'dateOfBirth or estimatedAge is required' });

export const duplicateCheckRequest = z.object({
  name: z.string().min(1),
  village: z.string().min(1),
  dateOfBirth: z.string().date().optional(),
  estimatedAge: z.number().int().optional(),
  phone: z.string().optional(),
});

export const duplicateCandidateWire = z.object({
  motherId: id,
  motherCode: z.string(),
  name: z.string(),
  score: z.number().int().min(0).max(100),
  band: z.enum(['STRONG', 'POSSIBLE']),
  ageYears: z.number().int(),
  village: z.string(),
  phoneEnds: z.string(),
  lastSeenFacility: z.string(),
  lastSeenAt: iso,
  edd: z.string(),
});

// ---------- Home, flags, delivery, timeline (screens E8, C2, E4, E3) ----------
export const homeSummaryWire = z.object({
  counts: z.object({ dueToday: z.number().int(), overdue: z.number().int(), flagged: z.number().int() }),
  referralInProgress: z
    .object({ referralId: id, motherName: z.string(), toFacility: z.string(), level: z.number().int(), acknowledged: z.boolean() })
    .optional(),
  today: z.array(z.object({ motherId: id, name: z.string(), label: z.string(), time: z.string() })),
});

export const flagDetailWire = z.object({
  id: z.string(),
  motherId: id,
  motherName: z.string(),
  ruleCode: z.string(),
  ruleVersion: z.string(),
  kind: z.enum(['FINDING', 'UNRESOLVED']),
  severity: z.enum(['ELEVATED', 'HIGH']),
  title: z.string(),
  /** Plain-language reason shown under "Why this was flagged". */
  why: z.string(),
  /** The rule as configured, for clinical review (RISK-7). */
  ruleText: z.string(),
  contextLabel: z.string(),
  raisedAt: iso,
  status: z.enum(['OPEN', 'ACKNOWLEDGED', 'RESOLVED']),
  acknowledgedBy: z.string().optional(),
});

export const recordObservationRequest = z.object({
  id,
  idemKey: z.string().min(8),
  code: z.string().min(1),
  value: z.number(),
  unit: z.string().optional(),
  clientTime: iso,
});

export const recordDeliveryRequest = z.object({
  id,
  idemKey: z.string().min(8),
  deliveredAt: iso,
  place: z.string().min(1),
  mode: z.enum(['SVD', 'ASSISTED', 'CAESAREAN']),
  babyWeightKg: z.number().positive().optional(),
  babyOutcome: z.enum(['LIVE_BIRTH', 'STILLBIRTH', 'NEONATAL_DEATH']),
  motherOutcome: z.enum(['STABLE', 'COMPLICATION', 'REFERRED_ONWARD', 'DIED']),
  note: z.string().optional(),
  clientTime: iso,
});

export const timelineEntryWire = z.object({
  at: iso,
  kind: z.enum(['REFERRAL', 'ANC', 'REMINDER', 'DELIVERY', 'FLAG']),
  title: z.string(),
  detail: z.string(),
});

export const deviceMeWire = z.object({ code: z.string(), label: z.string(), status: deviceStatusWire, requestedAt: iso });

// ---------- Admin console (page 3) ----------
export const adminDashboardWire = z.object({
  referralsSent: z.object({ total: z.number().int(), today: z.number().int() }),
  ackUnder60s: z.object({ count: z.number().int(), pct: z.number().int() }),
  openEscalating: z.number().int(),
  unresolvedHbFlags: z.object({ flags: z.number().int(), mothers: z.number().int() }),
  unsentOfflineItems: z.object({ items: z.number().int(), devices: z.number().int() }),
  escalatingNow: z.array(
    z.object({
      referralId: id, mother: z.string(), from: z.string(), to: z.string(),
      level: z.number().int(), levelLabel: z.string(), nextDueAt: iso,
    }),
  ),
  facilityActivity: z.array(z.object({ facilityId: id, name: z.string(), referrals: z.number().int() })),
  needsAttention: z.array(z.object({ type: z.enum(['DEVICES_PENDING', 'DUPLICATE', 'INVITED_NOT_SIGNED_IN']), label: z.string() })),
});

export const userStatusWire = z.enum(['ACTIVE', 'INVITED', 'DISABLED']);
export const adminUserWire = z.object({
  id: z.string(), name: z.string(), staffId: z.string(), facilityId: id, facilityName: z.string(),
  roleLabel: z.string(), status: userStatusWire, lastActiveAt: iso.nullable(),
});
export const inviteUserRequest = z.object({
  name: z.string().min(1), phone: z.string().min(7), facilityId: id, role: roleWire,
});

export const adminDeviceWire = z.object({
  id: z.string(), code: z.string(), label: z.string(), userName: z.string(), facilityName: z.string(),
  firstSeenAt: iso, lastSyncAt: iso.nullable(), status: deviceStatusWire, wipedAt: iso.optional(),
});

export const chainTypeWire = z.enum(['URGENT', 'ROUTINE', 'MENTAL_HEALTH']);
export const chainWire = z.object({
  facilityId: id,
  type: chainTypeWire,
  levels: z
    .array(
      z.object({
        level: z.number().int().min(1),
        label: z.string().min(1),
        place: z.string(),
        channels: z.array(z.enum(['PUSH', 'SMS', 'CALL'])).min(1),
        offsetSeconds: z.number().int().min(0),
      }),
    )
    .min(1),
  repeatEverySeconds: z.number().int().min(10),
  acknowledgeBySms: z.boolean(),
  widenRecipients: z.boolean(),
  capPerRecipient: z.number().int().positive().nullable(),
});

export const auditEntryWire = z.object({
  id: z.string(), at: iso, user: z.string(), action: z.string(), record: z.string(), device: z.string(), result: z.string(),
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
  'POST /mothers': { request: registerMotherRequest, response: motherWire },
  'GET /home/summary': { response: homeSummaryWire },
  'GET /flags/:id': { response: flagDetailWire },
  'POST /flags/:id/acknowledge': { response: flagDetailWire },
  'POST /mothers/:id/observations': { request: recordObservationRequest, response: motherWire },
  'POST /mothers/:id/delivery': { request: recordDeliveryRequest, response: motherWire },
  'GET /mothers/:id/timeline': { response: z.array(timelineEntryWire) },
  'GET /devices/me': { response: deviceMeWire },
  'POST /mothers/duplicate-check': { request: duplicateCheckRequest, response: z.array(duplicateCandidateWire) },
  'GET /admin/dashboard': { response: adminDashboardWire },
  'GET /admin/users': { response: z.array(adminUserWire) },
  'POST /admin/users': { request: inviteUserRequest, response: adminUserWire },
  'GET /admin/devices': { response: z.array(adminDeviceWire) },
  'POST /admin/devices/:id/approve': { response: adminDeviceWire },
  'POST /admin/devices/:id/deny': { response: adminDeviceWire },
  'POST /admin/devices/:id/revoke': { response: adminDeviceWire },
  'GET /admin/chains/:facilityId/:type': { response: chainWire },
  'PUT /admin/chains/:facilityId/:type': { request: chainWire, response: chainWire },
  'GET /admin/audit': { response: z.array(auditEntryWire) },
} as const;

export type RouteKey = keyof typeof ROUTES;
export type MotherWire = z.infer<typeof motherWire>;
export type ReferralWire = z.infer<typeof referralWire>;
export type MessageWire = z.infer<typeof messageWire>;
export type SessionWire = z.infer<typeof sessionWire>;
export type RegisterMotherRequest = z.infer<typeof registerMotherRequest>;
export type DuplicateCandidateWire = z.infer<typeof duplicateCandidateWire>;
export type AdminDashboardWire = z.infer<typeof adminDashboardWire>;
export type AdminUserWire = z.infer<typeof adminUserWire>;
export type AdminDeviceWire = z.infer<typeof adminDeviceWire>;
export type ChainWire = z.infer<typeof chainWire>;
export type AuditEntryWire = z.infer<typeof auditEntryWire>;
export type HomeSummaryWire = z.infer<typeof homeSummaryWire>;
export type FlagDetailWire = z.infer<typeof flagDetailWire>;
export type RecordObservationRequest = z.infer<typeof recordObservationRequest>;
export type RecordDeliveryRequest = z.infer<typeof recordDeliveryRequest>;
export type TimelineEntryWire = z.infer<typeof timelineEntryWire>;
export type DeviceMeWire = z.infer<typeof deviceMeWire>;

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
