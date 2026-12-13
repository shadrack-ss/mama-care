import { z } from 'zod';
import { REFERRAL_STATES } from './referral-state';
import { COMMUNITY_LIMITS, REPORT_REASONS } from './community';
import { BROADCAST_MAX } from './sms';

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

export const emptyBody = z.object({}).strict();
export const okResponse = z.object({ ok: z.literal(true) });

export const sessionWire = z.object({
  user: z.object({ id: z.string(), staffId: z.string(), name: z.string() }),
  memberships: z.array(z.object({ facilityId: id, facilityName: z.string(), role: roleWire })).min(1),
});

export const resultStatusWire = z.enum(['RECORDED', 'PENDING', 'NOT_PERFORMED']);

/**
 * Every test an ANC contact can record (v2.4). Numeric codes carry `value`; qualitative codes
 * (HIV, SYPHILIS, URINE_PROTEIN) carry `qualitative`. IPTP_DOSE and TETANUS_DOSE record which dose
 * was given (1, 2, 3...).
 */
export const observationCodeWire = z.enum([
  'BP_SYSTOLIC', 'BP_DIASTOLIC', 'HB', 'WEIGHT_KG',
  'HIV', 'SYPHILIS', 'URINE_PROTEIN', 'BLOOD_GLUCOSE',
  'IPTP_DOSE', 'TETANUS_DOSE', 'FETAL_HEART_RATE', 'FUNDAL_HEIGHT_CM',
]);
export type ObservationCode = z.infer<typeof observationCodeWire>;
export const qualitativeResultWire = z.enum(['NEGATIVE', 'POSITIVE', 'TRACE', 'PLUS_1', 'PLUS_2', 'PLUS_3']);
export type QualitativeResult = z.infer<typeof qualitativeResultWire>;

/** Which qualitative answers each qualitative code accepts. Codes not listed here are numeric. */
export const QUALITATIVE_RESULTS: Partial<Record<ObservationCode, readonly QualitativeResult[]>> = {
  HIV: ['NEGATIVE', 'POSITIVE'],
  SYPHILIS: ['NEGATIVE', 'POSITIVE'],
  URINE_PROTEIN: ['NEGATIVE', 'TRACE', 'PLUS_1', 'PLUS_2', 'PLUS_3'],
};
/** Default unit per numeric code; the server fills it in when the client leaves it out. */
export const OBSERVATION_UNITS: Partial<Record<ObservationCode, string>> = {
  BP_SYSTOLIC: 'mmHg', BP_DIASTOLIC: 'mmHg', HB: 'g/dL', WEIGHT_KG: 'kg', BLOOD_GLUCOSE: 'mmol/L',
  IPTP_DOSE: 'dose', TETANUS_DOSE: 'dose', FETAL_HEART_RATE: 'bpm', FUNDAL_HEIGHT_CM: 'cm',
};
/**
 * SENSITIVE results never leave the clinical record: never in SMS or push, never in the family
 * view, never in a cross-facility lookup summary, never in audit detail. They travel only inside
 * the encrypted referral payload, to the receiving clinician (CLAUDE.md rule 9).
 */
export const SENSITIVE_CODES: readonly ObservationCode[] = ['HIV', 'SYPHILIS'];

/** A RECORDED result needs a value of the right kind; PENDING and NOT_PERFORMED carry none. */
export function observationResultIssue(o: { code: string; resultStatus: string; value?: number; qualitative?: string }): string | null {
  const allowed = QUALITATIVE_RESULTS[o.code as ObservationCode];
  if (o.resultStatus !== 'RECORDED') {
    return o.value !== undefined || o.qualitative !== undefined ? 'only a RECORDED result carries a value' : null;
  }
  if (allowed) {
    if (o.value !== undefined) return `${o.code} is recorded as qualitative, not value`;
    if (!o.qualitative || !allowed.includes(o.qualitative as QualitativeResult)) return `${o.code} needs qualitative: ${allowed.join(' | ')}`;
    return null;
  }
  if (o.qualitative !== undefined) return `${o.code} is numeric: send value, not qualitative`;
  return o.value === undefined ? 'a RECORDED result needs a value' : null;
}

/** The latest result for one test, as the server returns it. */
export const resultWire = z.object({
  code: observationCodeWire,
  value: z.number().nullable(),
  qualitative: qualitativeResultWire.nullable(),
  unit: z.string().nullable(),
  status: resultStatusWire,
  at: iso,
});

/**
 * Shaped like the database, not like a screen: structured observations, nullable optional
 * columns, and the DB risk enum. The web adapter does the display formatting ("124/78",
 * "Not performed", Low/Watch/Urgent). `code` is a human-readable column the backend must add.
 */
export const motherWire = z.object({
  id,
  /** Human-readable code, for example M-0231. Needs a `code` column (O4: sequence scope). */
  code: z.string(),
  /** Drives the Due and Overdue chips and filters on the mothers list. */
  dueStatus: z.enum(['ON_TRACK', 'DUE', 'OVERDUE']),
  name: z.string(),
  age: z.number().int(),
  gravida: z.number().int(),
  /** Count of completed ANC contacts. */
  anc: z.number().int(),
  /** Estimated date of delivery, ISO date. */
  edd: z.string().date(),
  village: z.string(),
  /** Same values as the database RiskLevel enum. */
  risk: z.enum(['NONE', 'ELEVATED', 'HIGH']),
  bloodGroup: z.string().nullable(),
  phone: z.string().nullable(),
  /** Name of the first next of kin, if any. */
  kin: z.string().nullable(),
  latestBp: z.object({ systolic: z.number().int(), diastolic: z.number().int() }).nullable(),
  /** A missing result is a status, never a blank (RISK-4): NOT_PERFORMED and PENDING have a null value. */
  latestHb: z.object({ value: z.number().nullable(), status: resultStatusWire }).nullable(),
  latestWeightKg: z.number().nullable(),
  lastContactAt: iso.nullable(),
  /** Open and acknowledged flags only. */
  flags: z.array(ruleFlagWire),
  delivered: z.object({ at: iso, mode: z.string() }).optional(),
  /**
   * v2.4. Always sent by the server; optional only until the web mock fills them in.
   * `careId` is the Mama Care ID on her card, unique across all facilities (e.g. MC-7F3A-91C2).
   */
  careId: z.string().optional(),
  nationalId: z.string().nullable().optional(),
  ancCardNo: z.string().nullable().optional(),
  /** Latest result per test, all codes including SENSITIVE ones (staff at her facility only). */
  latestResults: z.array(resultWire).optional(),
});

export const referralWire = z.object({
  id,
  motherId: id,
  /** Shown on the receiving desk list. Only authorised roles at the sending or receiving facility get these. */
  motherName: z.string(),
  motherAge: z.number().int(),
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
  /** YYYY-MM-DD she should report by (routine referrals). Past it without arrival, the sender sees "Did not arrive". */
  reportBy: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  /** Escalation position computed from server time; null once acknowledged or closed. */
  level: z.number().int().min(1).nullable(),
  cycle: z.number().int().min(0),
  nextDueAt: iso.nullable(),
});

/**
 * The clinical payload a receiving clinician opens on arrival (SRS REF-2, REF-10). The server
 * assembles it from the mother's record when the referral is created, encrypts it at rest, and
 * returns it only to roles at the sending or receiving facility. It never travels in SMS or push.
 * Blood requirement pre-alert (REF-4) and the interventions and medications fields are to be
 * added when the delivery record carries them.
 */
export const referralPayloadWire = z.object({
  schemaVersion: z.number().int().positive(),
  payloadType: z.string(),
  mother: z.object({ code: z.string(), name: z.string(), ageYears: z.number().int(), careId: z.string().optional() }),
  /** Gestational age in weeks at creation, or null when the pregnancy has ended. */
  gestationalWeeks: z.number().nullable(),
  bloodGroup: z.string().nullable(),
  latestBp: z.object({ systolic: z.number().int(), diastolic: z.number().int() }).nullable(),
  latestHb: z.object({ value: z.number().nullable(), status: resultStatusWire }).nullable(),
  flags: z.array(ruleFlagWire),
  /**
   * v2.4: latest result per test, SENSITIVE codes included: the receiving clinician needs them
   * (for example HIV status for PMTCT). The payload is encrypted at rest and every view is audited.
   */
  results: z.array(resultWire).optional(),
  /** The referring clinician's free-text summary (the referral reason). */
  summary: z.string(),
  sentBy: z.string(),
  sentAt: iso,
});

export const referralDetailWire = referralWire.extend({ payload: referralPayloadWire });

/**
 * A nurse or doctor texts the mother or one of her next of kin (SMS). Approved wordings, or a short custom note.
 * Every text carries the facility name and nothing clinical: words like results, conditions or risk are refused.
 * Sent only to someone who agreed to SMS (the mother, or that next of kin); otherwise the log says "Not sent" and why.
 */
export const messageTemplateWire = z.enum(['VISIT_REMINDER', 'COME_TO_CLINIC', 'CALL_CLINIC', 'CUSTOM']);
export const sendMessageRequest = z
  .object({
    idemKey: z.string().min(8),
    to: z.enum(['MOTHER', 'KIN']),
    kinId: id.optional(),
    template: messageTemplateWire,
    /** CUSTOM only, at most 140 characters. */
    text: z.string().trim().min(1).max(140).optional(),
    /** VISIT_REMINDER: the visit date. Defaults to her next scheduled visit. */
    visitOn: z.string().date().optional(),
  })
  .strict()
  .superRefine((r, ctx) => {
    if (r.to === 'KIN' && !r.kinId) ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'Choose which next of kin', path: ['kinId'] });
    if (r.to === 'MOTHER' && r.kinId) ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'kinId is only for a next of kin', path: ['kinId'] });
    if (r.template === 'CUSTOM' && !r.text) ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'Write the message', path: ['text'] });
    if (r.template !== 'CUSTOM' && r.text) ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'Only a custom message has text', path: ['text'] });
  });

/** Who a nurse or doctor can text about this mother, and whether they agreed to SMS. Phones are masked. */
export const messageRecipientWire = z.object({
  role: z.enum(['MOTHER', 'KIN']),
  kinId: id.optional(),
  /** "Mother", or the relationship, e.g. "Husband". */
  label: z.string(),
  name: z.string(),
  phoneHint: z.string().nullable(),
  smsConsent: z.boolean(),
});

export const messageWire = z.object({
  id: z.string(),
  motherId: id,
  at: iso,
  channel: z.enum(['SMS', 'PUSH']),
  to: z.enum(['Receiving desk', 'Next of kin', 'Mother']),
  text: z.string(),
  /** `QUEUED` = waiting for the worker to send a real SMS (or being retried). `FAILED` = the gateway refused it after every try (`reason` says why). */
  status: z.enum(['QUEUED', 'SENT', 'DELIVERED', 'FAILED_RETRIED', 'FAILED', 'HELD_QUIET_HOURS', 'SUPPRESSED']),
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
    /** If given, the server keeps it; otherwise it computes LMP + 280 days (decision O2). */
    edd: z.string().date().optional(),
    gravida: z.number().int().min(1),
    parity: z.number().int().min(0),
    bloodGroup: z.string().optional(),
    /** v2.4: optional identifiers. Never keys and never merged automatically (REG-2, REG-12). */
    nationalId: z.string().min(5).optional(),
    ancCardNo: z.string().min(1).optional(),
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
  .refine((m) => m.dateOfBirth || m.estimatedAge, { message: 'dateOfBirth or estimatedAge is required' })
  .refine((m) => m.edd || m.lmp, { message: 'edd or lmp is required' });


/**
 * v2.10: edit a mother. Her own facility's nurses and doctors change what is on her record; nothing is merged and no
 * result or visit is touched. `phone` and the other optional fields accept null to clear them. A new phone is saved
 * as +256XXXXXXXXX. Next of kin are changed in place by id (there are always two). The audit entry lists the names of
 * the fields that changed, never their values.
 */
export const motherProfileWire = z.object({
  id,
  name: z.string(),
  village: z.string(),
  phone: z.string().nullable(),
  languageCode: languageWire,
  bloodGroup: z.string().nullable(),
  dateOfBirth: z.string().date().nullable(),
  estimatedAge: z.number().int().nullable(),
  nationalId: z.string().nullable(),
  ancCardNo: z.string().nullable(),
  /** From her active pregnancy; null if she has none. */
  edd: z.string().date().nullable(),
  gravida: z.number().int().nullable(),
  parity: z.number().int().nullable(),
  /** Whether she agreed to texts to her own phone. */
  smsMother: z.boolean(),
  nextOfKin: z.array(z.object({ id, name: z.string(), phone: z.string(), relationship: z.string() })),
});
export const updateMotherRequest = z.object({
  name: z.string().trim().min(1).optional(),
  village: z.string().trim().min(1).optional(),
  phone: z.string().trim().min(7).nullable().optional(),
  languageCode: languageWire.optional(),
  bloodGroup: z.string().trim().min(1).nullable().optional(),
  dateOfBirth: z.string().date().optional(),
  estimatedAge: z.number().int().min(10).max(60).optional(),
  nationalId: z.string().trim().min(5).nullable().optional(),
  ancCardNo: z.string().trim().min(1).nullable().optional(),
  edd: z.string().date().optional(),
  gravida: z.number().int().min(1).optional(),
  parity: z.number().int().min(0).optional(),
  /** Her yes or no to texts to her own phone, recorded as a new consent entry. */
  smsMother: z.boolean().optional(),
  nextOfKin: z.array(z.object({ id, name: z.string().trim().min(1), phone: z.string().trim().min(7), relationship: z.string().trim().min(1) })).max(3).optional(),
}).strict().refine((v) => Object.keys(v).length > 0, { message: 'Nothing to change' })
  .refine((v) => !(v.dateOfBirth && v.estimatedAge), { message: 'Give a date of birth or an age, not both' });

/**
 * v2.4: find a mother registered at ANY facility by an exact identifier (her Mama Care ID or
 * national ID), for a mother who arrives without a referral. POST so the identifier never sits in
 * a URL or access log. Exact match only: no browsing, no partial search. Every lookup is audited.
 */
export const motherLookupRequest = z.object({ identifier: z.string().trim().min(5) });
/** Someone who can say yes to sharing her records. Phones are masked: the clinician never sees the full number. */
export const consenterWire = z.object({
  role: z.enum(['MOTHER', 'KIN']),
  /** Only for KIN. */
  kinId: id.optional(),
  /** "Mother", or the relationship, e.g. "Husband". */
  label: z.string(),
  /** e.g. "ends 013". Lets the clinician check they are texting the right person. */
  phoneHint: z.string(),
});

/** How long a grant lasts. Mother: 90 days. Next of kin (she cannot answer): 14 days. Emergency: 24 hours. */
export const accessConsentBy = z.enum(['MOTHER', 'KIN', 'EMERGENCY']);
export const accessWire = z.object({
  id,
  motherId: id,
  /** The facility that may read her record. */
  facilityId: id,
  facilityName: z.string(),
  grantedAt: iso,
  expiresAt: iso,
  consentBy: accessConsentBy,
  /** HIV and syphilis results are included only when the mother herself agreed to that. */
  includeSensitive: z.boolean(),
  revokedAt: iso.nullable(),
});

/** A short summary for care at another facility: no SENSITIVE results, no contacts, no history. */
export const motherSummaryWire = z.object({
  motherId: id,
  careId: z.string(),
  code: z.string(),
  name: z.string(),
  ageYears: z.number().int(),
  village: z.string(),
  facilityId: id,
  facilityName: z.string(),
  gestationalWeeks: z.number().nullable(),
  edd: z.string().date().nullable(),
  bloodGroup: z.string().nullable(),
  latestBp: z.object({ systolic: z.number().int(), diastolic: z.number().int() }).nullable(),
  latestHb: z.object({ value: z.number().nullable(), status: resultStatusWire }).nullable(),
  /** Latest result per test, SENSITIVE codes left out. */
  results: z.array(resultWire),
  flags: z.array(ruleFlagWire),
  lastContactAt: iso.nullable(),
  /** Who can consent to sharing her full record with the caller's facility. */
  consenters: z.array(consenterWire),
  /** The caller's facility already has her full record until this time. */
  access: z.object({ id, expiresAt: iso }).nullable(),
});

// ---------- Cross-facility records access (consent-based) ----------
/**
 * Step 1: a one-time code goes to the person who can consent. The mother by default; her next of kin ONLY when she
 * cannot answer for herself (then `reason` is required and the access is shorter). HIV and syphilis are included only
 * with the mother's own specific yes, never through next-of-kin consent.
 */
export const accessRequestRequest = z
  .object({
    /** The caller's facility that needs her record (the caller must be NURSING or CLINICAL there). */
    facilityId: id,
    via: z.enum(['MOTHER', 'KIN']),
    kinId: id.optional(),
    includeSensitive: z.boolean().optional(),
    reason: z.string().trim().min(10).max(300).optional(),
  })
  .strict()
  .superRefine((r, ctx) => {
    if (r.via === 'KIN' && !r.kinId) ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'Choose which next of kin', path: ['kinId'] });
    if (r.via === 'KIN' && !r.reason) ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'Say why she cannot answer for herself', path: ['reason'] });
    if (r.via === 'KIN' && r.includeSensitive) ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'HIV and syphilis results need her own consent', path: ['includeSensitive'] });
  });
export const accessRequestResponse = z.object({
  ok: z.literal(true),
  challengeId: id,
  /** Who was texted, e.g. "Mother (ends 013)". */
  sentTo: z.string(),
  expiresInSeconds: z.number().int(),
  /** Demo environments only (no SMS gateway), like the family sign-in code. */
  demoCode: z.string().length(6).optional(),
});
/** Step 2: the person gives the clinician the code. */
export const accessGrantRequest = z.object({ challengeId: id, code: z.string().length(6) }).strict();
/** No time to ask: she is unconscious and nobody who can consent is reachable. 24 hours, the in-charge is alerted and reviews it. */
export const accessEmergencyRequest = z.object({ facilityId: id, reason: z.string().trim().min(10).max(300) }).strict();

export const accessListItemWire = accessWire.extend({
  motherName: z.string(),
  careId: z.string(),
  homeFacilityName: z.string(),
  /** Who at the facility asked for it. */
  grantedByName: z.string(),
  viewCount: z.number().int(),
});

const sharedVisitWire = z.object({
  at: iso,
  type: z.string(),
  facilityName: z.string(),
  results: z.array(resultWire),
});
export const sharedEpisodeWire = z.object({
  id,
  status: z.string(),
  edd: z.string().date(),
  gravida: z.number().int(),
  para: z.number().int(),
  facilityName: z.string(),
  /** Previous caesarean, multiples, chronic hypertension, sickle cell: what the treating team needs. */
  riskFactors: z.array(z.string()),
  visits: z.array(sharedVisitWire),
  flags: z.array(ruleFlagWire),
  delivery: z.object({ at: iso, mode: z.string() }).nullable(),
  referrals: z.array(z.object({ at: iso, fromFacilityName: z.string(), toFacilityName: z.string(), urgency: urgencyWire, state: referralStateWire })),
});
/** Her record as the other facility may read it: read-only, every view logged, shown to her on request. */
export const sharedRecordWire = z.object({
  access: accessWire,
  summary: motherSummaryWire,
  episodes: z.array(sharedEpisodeWire),
});

/** What the mother sees about who can read her record (family app). */
export const familyAccessResponse = z.object({ grants: z.array(accessWire.extend({ viewCount: z.number().int(), lastViewedAt: iso.nullable() })) });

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

/** A result that arrives after the visit (for example a lab result). Always RECORDED. */
export const recordObservationRequest = z
  .object({
    id,
    idemKey: z.string().min(8),
    code: observationCodeWire,
    value: z.number().optional(),
    qualitative: qualitativeResultWire.optional(),
    unit: z.string().optional(),
    clientTime: iso,
  })
  .superRefine((o, ctx) => {
    const issue = observationResultIssue({ ...o, resultStatus: 'RECORDED' });
    if (issue) ctx.addIssue({ code: z.ZodIssueCode.custom, message: issue });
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


// ---------- Family access: the mother and her next of kin (Figma E1, F1 to F7; SRS FR-APP) ----------
export const familyRoleWire = z.enum(['MOTHER', 'KIN']);

export const familyRequestCodeRequest = z.object({ phone: z.string().min(7) });
/**
 * Always `ok` so callers cannot learn which numbers exist. `demoCode` is returned ONLY by demo
 * environments that have no SMS gateway; a real server never includes it.
 */
export const familyRequestCodeResponse = z.object({ ok: z.literal(true), demoCode: z.string().length(6).optional() });
/**
 * Demo environments only (FAMILY_DEMO_CODES=true): the mothers and next of kin who can sign in, so a
 * reviewer can tap a person instead of guessing numbers. A real server answers with an empty list.
 */
export const familyDemoAccountWire = z.object({ phone: z.string(), name: z.string(), role: familyRoleWire, relation: z.string() });
export const familyVerifyRequest = z.object({ phone: z.string().min(7), code: z.string().length(6) });
export const familyVerifyResponse = z.object({ accessToken: z.string().min(1), role: familyRoleWire, viewerName: z.string() });

/** What the mother lets her next of kin see. Diagnoses, results and mood answers are never shareable. */
export const familySharingWire = z.object({
  referral: z.boolean(), facility: z.boolean(), urgency: z.boolean(), instructions: z.boolean(), reminders: z.boolean(),
});

export const familyContactWire = z.object({
  n: z.number().int(),
  at: iso,
  facility: z.string(),
  bp: z.object({ systolic: z.number().int(), diastolic: z.number().int() }).nullable(),
  weightKg: z.number().nullable(),
  hb: z.object({ value: z.number().nullable(), status: resultStatusWire }).nullable(),
  /** True when a result is missing or out of range; the app words it plainly ("Your clinic will check it"). */
  followUp: z.boolean(),
  /** A short plain-language note from the clinic, for example "Low, iron tablets continued". */
  note: z.string().optional(),
  /** Everything measured at the visit, in plain words, for the mother's own screen. Never HIV or syphilis (rule 9). */
  details: z.array(z.object({ label: z.string(), value: z.string() })).optional(),
});

export const familyViewWire = z.object({
  role: familyRoleWire,
  viewerName: z.string(),
  mother: z.object({
    name: z.string(),
    /** The fields below are for the mother only; a next of kin never receives them. */
    weeks: z.number().int().nullable().optional(),
    edd: z.string().date().optional(),
    ageYears: z.number().int().optional(),
    village: z.string().optional(),
  }),
  nextContact: z.object({ label: z.string(), at: iso, facility: z.string() }).nullable(),
  /** ANC history in plain terms, for the mother only. Empty for a next of kin. */
  contacts: z.array(familyContactWire),
  /**
   * A next of kin gets only the parts the mother shared. Clinical reasons never reach a next of
   * kin; the mother sees a plain-language reason written by the server, never raw diagnosis text.
   */
  referral: z
    .object({
      state: referralStateWire,
      urgency: urgencyWire.optional(),
      facility: z.string().optional(),
      facilityPhone: z.string().nullable().optional(),
      instructions: z.string().optional(),
      plainReason: z.string().optional(),
      /** Mother only. When each stage happened; null until it does. */
      times: z
        .object({ sentAt: iso, receivedAt: iso.nullable(), expectedAt: iso.nullable(), arrivedAt: iso.nullable() })
        .optional(),
    })
    .nullable(),
  /** Mother only: where "Call my clinic" goes. */
  clinic: z.object({ name: z.string(), phone: z.string().nullable() }).optional(),
  /** Mother only: the next of kin she shares with, if any. */
  kinName: z.string().nullable().optional(),
  /** The mother's own sharing choices. Absent for a next of kin. */
  sharing: familySharingWire.optional(),
  messages: z.array(z.object({
    id: z.string(), at: iso, /** CLINIC: a text her nurse or doctor sent her, or a reminder or notice to everyone, shown in the app as well as sent by SMS. */
    kind: z.enum(['REFERRAL', 'REMINDER', 'CLINIC']), title: z.string(), text: z.string(), urgent: z.boolean().optional(),
  })),
});

/** A mother's own report. Stored as SELF-REPORTED; never enters the record as a clinician observation (MH-9, APP-7). */
export const familyReportRequest = z.object({
  id,
  idemKey: z.string().min(8),
  kind: z.enum(['MOOD', 'SYMPTOM']),
  /** Recovery checks she ticked, for example "Wound checked". */
  recovery: z.array(z.string()),
  answers: z.array(z.object({ question: z.string(), answer: z.enum(['YES', 'NO']) })),
  symptoms: z.array(z.string()),
  note: z.string().optional(),
  clientTime: iso,
});
/** After a symptom report the mother is told at once to seek care without waiting for a reply (APP-4). */
export const familyReportResponse = z.object({ ok: z.literal(true), seekCareNow: z.boolean() });

/** "Tell my next of kin I need help" (Figma F5): alerts the clinic and the next of kin she shares with. */
export const familyHelpRequest = z.object({ id, idemKey: z.string().min(8), clientTime: iso });
export const familyHelpResponse = z.object({ ok: z.literal(true), told: z.array(z.string()) });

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
  needsAttention: z.array(z.object({ type: z.enum(['DUPLICATE', 'INVITED_NOT_SIGNED_IN']), label: z.string() })),
});

export const userStatusWire = z.enum(['ACTIVE', 'INVITED', 'DISABLED']);
export const adminUserWire = z.object({
  id: z.string(), name: z.string(), staffId: z.string(), facilityId: id, facilityName: z.string(),
  roleLabel: z.string(), status: userStatusWire, lastActiveAt: iso.nullable(),
});
export const inviteUserRequest = z.object({
  name: z.string().min(1), phone: z.string().min(7), facilityId: id, role: roleWire,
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
        /** Who the worker notifies at this level (user ids). A level without recipients alerts nobody. */
        userIds: z.array(z.string()),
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

/**
 * Withdraw a referral that has not arrived. Only the sending facility may. Everyone who was alerted is told to
 * stand down (facility and code only). The reason is kept on the referral and never sent in an SMS or push.
 */
export const cancelReferralRequest = z.object({ reason: z.string().trim().min(1).max(300).optional() }).strict();
/** Correct the reason while the referral is still open (not yet arrived). Destination and urgency are not editable: cancel and send a new one. */
export const amendReferralRequest = z.object({ reason: z.string().trim().min(1).max(1000) }).strict();

export const createReferralRequest = z.object({
  id,
  idemKey: z.string().min(8),
  motherId: id,
  fromFacilityId: id,
  toFacilityId: id,
  reason: z.string().min(1),
  urgency: urgencyWire,
  /** Optional YYYY-MM-DD she should report by; mostly for routine referrals. */
  reportBy: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  createdAt: iso,
});

export const loginRequest = z.object({
  identifier: z.string().min(3),
  passphrase: z.string().min(8),
  deviceId: z.string().optional(),
});
/** The access token authenticates every later call; roles are checked from it on the server. */
/**
 * `mustChangePassphrase` is true for an invited user (or one an administrator reset) who signed in with a
 * temporary passphrase. Until they set their own, the server refuses every route except `GET /me`,
 * `POST /auth/passphrase` and `POST /auth/logout`.
 */
export const loginResponse = z.object({ accessToken: z.string().min(1), session: sessionWire, mustChangePassphrase: z.boolean().optional() });

export const PASSPHRASE_MIN_LENGTH = 8;
/** First sign-in with a temporary passphrase, or a voluntary change. The new one must differ from the current. */
export const changePassphraseRequest = z
  .object({ currentPassphrase: z.string().min(1), newPassphrase: z.string().min(PASSPHRASE_MIN_LENGTH).max(128) })
  .strict()
  .refine((r) => r.newPassphrase !== r.currentPassphrase, { message: 'Choose a passphrase different from the temporary one', path: ['newPassphrase'] });

/** Shown to the administrator ONCE, to hand over in person or by phone. It is stored only as a hash and never logged. */
export const temporaryPassphrase = z.string().min(PASSPHRASE_MIN_LENGTH);
export const inviteUserResponse = adminUserWire.extend({ temporaryPassphrase });
export const resetPassphraseResponse = z.object({ ok: z.literal(true), temporaryPassphrase });

/** The server takes the acting user from the session. Clients never say who they are. */
export const acknowledgeRequest = emptyBody;

export const closeRequest = z
  .object({
    /** Picks the end state (CLOSED, CLOSED_NOT_ARRIVED, CLOSED_UNACKNOWLEDGED). */
    outcome: z.enum(['CLOSED', 'CLOSED_NOT_ARRIVED', 'CLOSED_UNACKNOWLEDGED']),
    result: z.string().min(1).optional(),
    note: z.string().optional(),
  })
  .refine((c) => c.outcome !== 'CLOSED' || !!c.result, { message: 'result is required when outcome is CLOSED' });

export const observationInput = z
  .object({
    code: observationCodeWire,
    value: z.number().optional(),
    /** v2.4: for HIV, SYPHILIS and URINE_PROTEIN (see QUALITATIVE_RESULTS). */
    qualitative: qualitativeResultWire.optional(),
    unit: z.string().optional(),
    /** A blank result cannot exist (RISK-4). */
    resultStatus: resultStatusWire,
  })
  .superRefine((o, ctx) => {
    const issue = observationResultIssue(o);
    if (issue) ctx.addIssue({ code: z.ZodIssueCode.custom, message: issue });
  });

/**
 * An ANC contact is observations only. The server re-runs the risk rules and is the authority
 * on flags, so the request is strict: a client-sent `flags` field is rejected, not ignored.
 */
export const recordContactRequest = z
  .object({ id, idemKey: z.string().min(8), observations: z.array(observationInput).min(1), clientTime: iso })
  .strict();

export const referralStreamEvent = z.object({
  id,
  state: referralStateWire,
  level: z.number().int().nullable(),
  cycle: z.number().int(),
  nextDueAt: iso.nullable(),
  acknowledgedBy: z.string().optional(),
});

/** Every non-2xx response has this body. Nest needs a global exception filter to produce it. */
export const errorResponse = z.object({
  error: z.object({ code: z.string(), message: z.string(), issues: z.array(z.object({ path: z.string(), message: z.string() })).optional() }),
});

/** Every route the web calls today, with its request and response schema. */

/* ------------------------------------------------------------------ Community (v2.9) */
/** A post never carries a name, phone, facility or ID of a mother: only her handle (Mama-4821). Staff show as Nurse or Dr. with their facility. */
export const communityAuthorWire = z.object({
  kind: z.enum(['MOTHER', 'NURSING', 'CLINICAL', 'ADMIN']),
  /** "Mama-4821" or "Nurse Prossy". */
  name: z.string(),
  /** Staff only. */
  facilityName: z.string().optional(),
  /** True for nurses and doctors, decided by the server from their role. */
  verified: z.boolean(),
});
export const communityRoomWire = z.object({
  id,
  slug: z.string(),
  name: z.string(),
  description: z.string(),
  /** Set for a room hosted by nurses or doctors; null for an open room. */
  hostRole: z.enum(['NURSING', 'CLINICAL']).nullable(),
  postCount: z.number().int().nonnegative(),
});
export const communityStatusWire = z.enum(['VISIBLE', 'COLLAPSED', 'HIDDEN']);
export const communityVoteValue = z.union([z.literal(-1), z.literal(0), z.literal(1)]);
export const communityPostWire = z.object({
  id,
  roomId: id,
  title: z.string(),
  /** Empty for a hidden post, unless the caller is staff. */
  body: z.string(),
  author: communityAuthorWire,
  createdAt: iso,
  score: z.number().int(),
  myVote: communityVoteValue,
  replyCount: z.number().int().nonnegative(),
  answeredByStaff: z.boolean(),
  dangerSign: z.boolean(),
  status: communityStatusWire,
  mine: z.boolean(),
  /** Why staff hid it. Shown to staff and the author. */
  hiddenReason: z.string().nullable(),
  /** Staff only: open reports on it. */
  reportCount: z.number().int().nonnegative().optional(),
});
export const communityReplyWire = z.object({
  id,
  postId: id,
  parentId: id.nullable(),
  body: z.string(),
  author: communityAuthorWire,
  createdAt: iso,
  score: z.number().int(),
  myVote: communityVoteValue,
  dangerSign: z.boolean(),
  status: communityStatusWire,
  mine: z.boolean(),
  hiddenReason: z.string().nullable(),
  reportCount: z.number().int().nonnegative().optional(),
});
export const communityPostPageWire = z.object({ items: z.array(communityPostWire), nextCursor: z.string().nullable() });
export const communityThreadWire = z.object({ post: communityPostWire, replies: z.array(communityReplyWire) });
export const communityMeWire = z.object({
  kind: z.enum(['MOTHER', 'KIN', 'NURSING', 'CLINICAL', 'ADMIN']),
  /** A mother's handle; null for everyone else (and until her first visit to the community). */
  handle: z.string().nullable(),
  /** Mothers and staff write; next of kin read. */
  canPost: z.boolean(),
  /** Staff hide, unhide and review reports. */
  canModerate: z.boolean(),
  unreadNotices: z.number().int().nonnegative(),
});
export const createPostRequest = z.object({
  idemKey: z.string().min(8),
  roomId: id,
  title: z.string().min(COMMUNITY_LIMITS.titleMin).max(COMMUNITY_LIMITS.titleMax),
  body: z.string().min(1).max(COMMUNITY_LIMITS.postMax),
}).strict();
export const createReplyRequest = z.object({
  idemKey: z.string().min(8),
  body: z.string().min(1).max(COMMUNITY_LIMITS.replyMax),
  /** A reply to a reply. One level only. */
  parentId: id.optional(),
}).strict();
export const voteRequest = z.object({ value: communityVoteValue }).strict();
export const reportRequest = z.object({ reason: z.enum(REPORT_REASONS), note: z.string().max(300).optional() }).strict();
export const moderateRequest = z.object({
  action: z.enum(['HIDE', 'UNHIDE', 'DISMISS']),
  /** Required to hide: shown to the author. */
  reason: z.string().min(3).max(200).optional(),
}).strict().superRefine((v, ctx) => {
  if (v.action === 'HIDE' && !v.reason) ctx.addIssue({ code: 'custom', path: ['reason'], message: 'Say why it is hidden' });
});
export const communityCheckRequest = z.object({ text: z.string().max(COMMUNITY_LIMITS.postMax + COMMUNITY_LIMITS.titleMax) }).strict();
export const communityCheckResponse = z.object({
  dangerSign: z.boolean(),
  labels: z.array(z.string()),
  /** Set when the text cannot be posted (phone number, email, link, ID). */
  blocked: z.string().nullable(),
});
export const communityNoticeWire = z.object({
  id,
  kind: z.enum(['REPLY', 'STAFF_REPLY', 'HIDDEN']),
  postId: id,
  postTitle: z.string(),
  text: z.string(),
  read: z.boolean(),
  at: iso,
});
export const communityNoticesWire = z.object({ unread: z.number().int().nonnegative(), items: z.array(communityNoticeWire) });
/** One line per post or reply under review. */
export const communityReportItemWire = z.object({
  targetType: z.enum(['POST', 'REPLY']),
  targetId: id,
  postId: id,
  postTitle: z.string(),
  body: z.string(),
  author: communityAuthorWire,
  status: communityStatusWire,
  hiddenReason: z.string().nullable(),
  reportCount: z.number().int().positive(),
  reasons: z.array(z.string()),
  firstReportedAt: iso,
});


/* ------------------------------------------------------------------ Text everyone (v2.11) */
/** Who one text to everyone would reach, for the screen to show before anyone presses send. */
export const broadcastAudienceWire = z.object({
  facilityId: id,
  facilityName: z.string(),
  total: z.number().int().nonnegative(),
  /** Has a phone and agreed to texts. */
  willReceive: z.number().int().nonnegative(),
  noConsent: z.number().int().nonnegative(),
  noPhone: z.number().int().nonnegative(),
  sentToday: z.number().int().nonnegative(),
  dailyLimit: z.number().int().positive(),
  /** mock: recorded only. demo-blocked: recorded only, nothing leaves. live: real texts (a demo allow-list still applies). */
  mode: z.enum(['mock', 'demo-blocked', 'live']),
});
export const broadcastRequest = z.object({
  idemKey: z.string().min(8),
  facilityId: id,
  text: z.string().trim().min(1).max(BROADCAST_MAX),
}).strict();
export const broadcastResponse = z.object({
  /** Mothers who got a message row (queued for sending, or recorded in a demo). */
  sent: z.number().int().nonnegative(),
  /** Mothers left out: no phone or no consent. They get nothing and no record. */
  notSent: z.number().int().nonnegative(),
  /** Exactly what each mother was sent. */
  text: z.string(),
  mode: z.enum(['mock', 'demo-blocked', 'live']),
});

export const ROUTES = {
  'POST /auth/login': { request: loginRequest, response: loginResponse },
  'POST /auth/logout': { response: okResponse },
  'POST /auth/passphrase': { request: changePassphraseRequest, response: okResponse },
  'GET /me': { response: sessionWire },
  'GET /mothers': { response: z.array(motherWire) },
  'GET /referrals': { response: z.array(referralWire) },
  'POST /referrals': { request: createReferralRequest, response: referralWire },
  'GET /referrals/:id': { response: referralDetailWire },
  'PUT /referrals/:id': { request: amendReferralRequest, response: referralWire },
  'POST /referrals/:id/cancel': { request: cancelReferralRequest, response: referralWire },
  'POST /referrals/:id/acknowledge': { request: acknowledgeRequest, response: referralWire },
  'POST /referrals/:id/arrive': { response: referralWire },
  'POST /referrals/:id/close': { request: closeRequest, response: referralWire },
  'POST /mothers/:id/visits': { request: recordContactRequest, response: motherWire },
  'GET /mothers/:id/messages': { response: z.array(messageWire) },
  'POST /mothers/:id/messages': { request: sendMessageRequest, response: messageWire },
  'GET /mothers/:id/recipients': { response: z.array(messageRecipientWire) },
  'POST /mothers': { request: registerMotherRequest, response: motherWire },
  'GET /messages/audience': { response: broadcastAudienceWire },
  'POST /messages/broadcast': { request: broadcastRequest, response: broadcastResponse },
  'GET /mothers/:id/profile': { response: motherProfileWire },
  'PUT /mothers/:id': { request: updateMotherRequest, response: motherWire },
  'GET /home/summary': { response: homeSummaryWire },
  'GET /flags/:id': { response: flagDetailWire },
  'POST /flags/:id/acknowledge': { request: emptyBody, response: flagDetailWire },
  'POST /mothers/:id/observations': { request: recordObservationRequest, response: motherWire },
  'POST /mothers/:id/delivery': { request: recordDeliveryRequest, response: motherWire },
  'POST /mothers/lookup': { request: motherLookupRequest, response: z.array(motherSummaryWire) },
  'POST /mothers/:id/access/request': { request: accessRequestRequest, response: accessRequestResponse },
  'POST /mothers/:id/access/grant': { request: accessGrantRequest, response: accessWire },
  'POST /mothers/:id/access/emergency': { request: accessEmergencyRequest, response: accessWire },
  'GET /mothers/:id/shared': { response: sharedRecordWire },
  'GET /records-access': { response: z.array(accessListItemWire) },
  'GET /family/access': { response: familyAccessResponse },
  'POST /family/access/:id/revoke': { request: emptyBody, response: okResponse },
  'GET /mothers/:id/timeline': { response: z.array(timelineEntryWire) },
  'POST /mothers/duplicate-check': { request: duplicateCheckRequest, response: z.array(duplicateCandidateWire) },
  'GET /admin/dashboard': { response: adminDashboardWire },
  'GET /admin/users': { response: z.array(adminUserWire) },
  'POST /admin/users': { request: inviteUserRequest, response: inviteUserResponse },
  'POST /admin/users/:id/reset': { request: emptyBody, response: resetPassphraseResponse },
  'GET /admin/chains/:facilityId/:type': { response: chainWire },
  'PUT /admin/chains/:facilityId/:type': { request: chainWire, response: chainWire },
  'POST /family/request-code': { request: familyRequestCodeRequest, response: familyRequestCodeResponse },
  'GET /family/demo-accounts': { response: z.array(familyDemoAccountWire) },
  'POST /family/verify': { request: familyVerifyRequest, response: familyVerifyResponse },
  'GET /family/me': { response: familyViewWire },
  'PUT /family/sharing': { request: familySharingWire, response: familyViewWire },
  'POST /family/reports': { request: familyReportRequest, response: familyReportResponse },
  'POST /family/help': { request: familyHelpRequest, response: familyHelpResponse },
  'GET /community/me': { response: communityMeWire },
  'GET /community/rooms': { response: z.array(communityRoomWire) },
  'GET /community/posts': { response: communityPostPageWire },
  'GET /community/posts/:id': { response: communityThreadWire },
  'POST /community/posts': { request: createPostRequest, response: communityPostWire },
  'DELETE /community/posts/:id': { response: okResponse },
  'POST /community/posts/:id/replies': { request: createReplyRequest, response: communityReplyWire },
  'DELETE /community/replies/:id': { response: okResponse },
  'PUT /community/posts/:id/vote': { request: voteRequest, response: communityPostWire },
  'PUT /community/replies/:id/vote': { request: voteRequest, response: communityReplyWire },
  'POST /community/posts/:id/report': { request: reportRequest, response: okResponse },
  'POST /community/replies/:id/report': { request: reportRequest, response: okResponse },
  'POST /community/check': { request: communityCheckRequest, response: communityCheckResponse },
  'GET /community/notices': { response: communityNoticesWire },
  'POST /community/notices/read': { request: emptyBody, response: okResponse },
  'GET /community/reports': { response: z.array(communityReportItemWire) },
  'POST /community/posts/:id/moderate': { request: moderateRequest, response: okResponse },
  'POST /community/replies/:id/moderate': { request: moderateRequest, response: okResponse },
  'GET /admin/audit': { response: z.array(auditEntryWire) },
  'POST /admin/demo/reset': { response: okResponse },
} as const;

export type RouteKey = keyof typeof ROUTES;
export type BroadcastAudienceWire = z.infer<typeof broadcastAudienceWire>;
export type BroadcastRequest = z.infer<typeof broadcastRequest>;
export type BroadcastResponse = z.infer<typeof broadcastResponse>;
export type MotherProfileWire = z.infer<typeof motherProfileWire>;
export type UpdateMotherRequest = z.infer<typeof updateMotherRequest>;
export type CommunityAuthorWire = z.infer<typeof communityAuthorWire>;
export type CommunityRoomWire = z.infer<typeof communityRoomWire>;
export type CommunityPostWire = z.infer<typeof communityPostWire>;
export type CommunityReplyWire = z.infer<typeof communityReplyWire>;
export type CommunityPostPageWire = z.infer<typeof communityPostPageWire>;
export type CommunityThreadWire = z.infer<typeof communityThreadWire>;
export type CommunityMeWire = z.infer<typeof communityMeWire>;
export type CommunityNoticeWire = z.infer<typeof communityNoticeWire>;
export type CommunityNoticesWire = z.infer<typeof communityNoticesWire>;
export type CommunityReportItemWire = z.infer<typeof communityReportItemWire>;
export type CommunityCheckResponse = z.infer<typeof communityCheckResponse>;
export type CreatePostRequest = z.infer<typeof createPostRequest>;
export type CreateReplyRequest = z.infer<typeof createReplyRequest>;
export type VoteRequest = z.infer<typeof voteRequest>;
export type ReportRequest = z.infer<typeof reportRequest>;
export type ModerateRequest = z.infer<typeof moderateRequest>;
export type MotherWire = z.infer<typeof motherWire>;
export type ReferralWire = z.infer<typeof referralWire>;
export type ReferralPayloadWire = z.infer<typeof referralPayloadWire>;
export type ReferralDetailWire = z.infer<typeof referralDetailWire>;
export type MessageWire = z.infer<typeof messageWire>;
export type SessionWire = z.infer<typeof sessionWire>;
export type FamilyViewWire = z.infer<typeof familyViewWire>;
export type FamilySharingWire = z.infer<typeof familySharingWire>;
export type FamilyDemoAccountWire = z.infer<typeof familyDemoAccountWire>;
export type FamilyVerifyResponse = z.infer<typeof familyVerifyResponse>;
export type FamilyReportRequest = z.infer<typeof familyReportRequest>;
export type FamilyReportResponse = z.infer<typeof familyReportResponse>;
export type FamilyHelpRequest = z.infer<typeof familyHelpRequest>;
export type FamilyHelpResponse = z.infer<typeof familyHelpResponse>;
export type LoginResponse = z.infer<typeof loginResponse>;
export type RecordContactRequest = z.infer<typeof recordContactRequest>;
export type CloseRequest = z.infer<typeof closeRequest>;
export type ReferralStreamEvent = z.infer<typeof referralStreamEvent>;
export type ErrorResponse = z.infer<typeof errorResponse>;
export type RegisterMotherRequest = z.infer<typeof registerMotherRequest>;
export type DuplicateCandidateWire = z.infer<typeof duplicateCandidateWire>;
export type AdminDashboardWire = z.infer<typeof adminDashboardWire>;
export type AdminUserWire = z.infer<typeof adminUserWire>;
export type InviteUserResponse = z.infer<typeof inviteUserResponse>;
export type ResetPassphraseResponse = z.infer<typeof resetPassphraseResponse>;
export type ChangePassphraseRequest = z.infer<typeof changePassphraseRequest>;
export type CancelReferralRequest = z.infer<typeof cancelReferralRequest>;
export type AccessWire = z.infer<typeof accessWire>;
export type SendMessageRequest = z.infer<typeof sendMessageRequest>;
export type MessageRecipientWire = z.infer<typeof messageRecipientWire>;
export type AccessRequestRequest = z.infer<typeof accessRequestRequest>;
export type AccessRequestResponse = z.infer<typeof accessRequestResponse>;
export type AccessGrantRequest = z.infer<typeof accessGrantRequest>;
export type AccessEmergencyRequest = z.infer<typeof accessEmergencyRequest>;
export type AccessListItemWire = z.infer<typeof accessListItemWire>;
export type SharedRecordWire = z.infer<typeof sharedRecordWire>;
export type ConsenterWire = z.infer<typeof consenterWire>;
export type FamilyAccessResponse = z.infer<typeof familyAccessResponse>;
export type AmendReferralRequest = z.infer<typeof amendReferralRequest>;
export type ChainWire = z.infer<typeof chainWire>;
export type AuditEntryWire = z.infer<typeof auditEntryWire>;
export type HomeSummaryWire = z.infer<typeof homeSummaryWire>;
export type FlagDetailWire = z.infer<typeof flagDetailWire>;
export type RecordObservationRequest = z.infer<typeof recordObservationRequest>;
export type RecordDeliveryRequest = z.infer<typeof recordDeliveryRequest>;
export type ResultWire = z.infer<typeof resultWire>;
export type MotherSummaryWire = z.infer<typeof motherSummaryWire>;
export type ObservationInputWire = z.infer<typeof observationInput>;
export type TimelineEntryWire = z.infer<typeof timelineEntryWire>;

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
