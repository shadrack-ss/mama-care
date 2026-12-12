import { z } from 'zod';
import { REFERRAL_STATES } from './referral-state';

/** Validation used by both the phone (before saving) and the server (before accepting). */
export const uuid = z.string().uuid();
export const isoDate = z.string().datetime({ offset: true });
export const languageCode = z.enum(['en', 'lg', 'nyn']); // English, Luganda, Runyankole

export const urgencySchema = z.enum(['ROUTINE', 'URGENT', 'EMERGENCY']);
export const referralStateSchema = z.enum(REFERRAL_STATES);
export const resultStatusSchema = z.enum(['RECORDED', 'PENDING', 'NOT_PERFORMED']);
export const roleSchema = z.enum(['NURSING', 'CLINICAL', 'ADMIN']);

export const loginSchema = z.object({
  /** Staff ID or phone number. */
  identifier: z.string().min(3),
  passphrase: z.string().min(8),
  deviceId: uuid.optional(),
});

export const nextOfKinSchema = z.object({
  id: uuid,
  relationship: z.string().min(1),
  name: z.string().min(1),
  phone: z.string().min(7),
  languageCode,
  /** SMS to this person needs its own consent (REG-10). */
  smsConsent: z.boolean(),
});

export const registerMotherSchema = z.object({
  id: uuid,
  idemKey: z.string().min(8),
  facilityId: uuid,
  name: z.string().min(1),
  dateOfBirth: z.string().date().optional(),
  estimatedAge: z.number().int().min(10).max(60).optional(),
  village: z.string().min(1),
  phone: z.string().min(7).optional(),
  languageCode,
  nationalId: z.string().optional(),
  ugNumber: z.string().optional(),
  ancCardNo: z.string().optional(),
  consentStoreData: z.boolean(),
  consentSmsMother: z.boolean(),
  nextOfKin: z.array(nextOfKinSchema).length(2),
  clientTime: isoDate,
}).refine((m) => m.dateOfBirth || m.estimatedAge, { message: 'Date of birth or estimated age required' });

export const observationSchema = z.object({
  id: uuid,
  idemKey: z.string().min(8),
  code: z.string().min(1),
  value: z.number().optional(),
  unit: z.string().optional(),
  resultStatus: resultStatusSchema,
  clientTime: isoDate,
}).refine((o) => o.resultStatus !== 'RECORDED' || o.value !== undefined, {
  message: 'A recorded result needs a value',
});

export const createReferralSchema = z.object({
  id: uuid,
  idemKey: z.string().min(8),
  episodeId: uuid,
  fromFacilityId: uuid,
  toFacilityId: uuid,
  urgency: urgencySchema,
  reason: z.string().min(1),
  payloadType: z.string().min(1),
  schemaVersion: z.number().int().positive(),
  payload: z.unknown(),
  createdAt: isoDate,
});

export type LoginInput = z.infer<typeof loginSchema>;
export type RegisterMotherInput = z.infer<typeof registerMotherSchema>;
export type ObservationInput_ = z.infer<typeof observationSchema>;
export type CreateReferralInput = z.infer<typeof createReferralSchema>;
