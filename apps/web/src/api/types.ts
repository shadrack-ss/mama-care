import type { ReferralState, RuleFlag } from "@mama-care/shared";

export type Role = "NURSING" | "CLINICAL" | "ADMIN";

export interface Membership { facilityId: number; facilityName: string; role: Role }
export interface Session { user: { id: string; staffId: string; name: string }; memberships: Membership[] }

export interface Visit { bp: string; weight: string; hb: string; date: string }

export interface MotherDto {
  id: number; name: string; age: number; gravida: number; anc: number; edd: string; village: string;
  risk: string; bloodGroup: string; kin: string; phone: string; latestBp: string; latestHb: string;
  /** Open flags raised by the shared risk engine; the clinician decides (RISK-8). */
  flags: RuleFlag[];
  visit?: Visit;
}

export interface ReferralDto {
  /** Client-generated UUIDv7 (REG-11); seed rows use short strings. */
  id: string;
  motherId: number; fromFacilityId: number; toFacilityId: number;
  reason: string; urgency: "Urgent" | "Routine";
  state: ReferralState;
  /** Short code carried in SMS and push; no clinical content (MSG-11). */
  referenceCode: string;
  /** Server time the referral was accepted (T0, SDD 7.1). */
  dispatchedAt: number;
  acknowledgedAt?: number; acknowledgedBy?: string;
  closedReason?: string;
  /** Current escalation level 1..4 and which repeat cycle; null once stopped. */
  level: number | null; cycle: number;
  /** Server time the next level fires; null once acknowledged or closed. */
  nextDueAt: number | null;
  /** Local-only: true while the referral is still in the phone's outbox. */
  notYetSent?: boolean;
}

export interface CreateReferralInput {
  id: string; idemKey: string; motherId: number; fromFacilityId: number; toFacilityId: number;
  reason: string; urgency: "Urgent" | "Routine"; createdAt: number;
}

export interface MessageDto {
  id: string; motherId: number; at: number;
  channel: "SMS" | "PUSH";
  to: "Receiving desk" | "Next of kin" | "Mother";
  text: string;
  status: "Delivered" | "Suppressed";
  /** Why it was not sent, e.g. no consent on record (MSG-10). */
  reason?: string;
}

export interface Api {
  login(identifier: string, passphrase: string): Promise<Session>;
  listMothers(): Promise<MotherDto[]>;
  listReferrals(): Promise<ReferralDto[]>;
  createReferral(input: CreateReferralInput): Promise<ReferralDto>;
  acknowledge(id: string, actorName: string): Promise<ReferralDto>;
  arrive(id: string): Promise<ReferralDto>;
  close(id: string, reason: string): Promise<ReferralDto>;
  saveVisit(motherId: number, visit: Visit, flags: RuleFlag[]): Promise<MotherDto>;
  listMessages(motherId: number): Promise<MessageDto[]>;
  resetDemo(): Promise<void>;
}

export class NetworkError extends Error {
  constructor() { super("No connection"); }
}
