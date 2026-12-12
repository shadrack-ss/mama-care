import type { DeviceMeWire, FlagDetailWire, HomeSummaryWire, RecordDeliveryRequest, RecordObservationRequest, TimelineEntryWire, AdminDashboardWire, AdminDeviceWire, AdminUserWire, AuditEntryWire, ChainWire, DuplicateCandidateWire, MessageWire, MotherWire, ReferralWire, RegisterMotherRequest, RuleFlag, SessionWire } from "@mama-care/shared";

/** UI models. They are the wire DTOs from packages/shared/src/contract.ts, with times as epoch ms. */
export type Role = SessionWire["memberships"][number]["role"];
export type Session = SessionWire;
export type Membership = Session["memberships"][number];
export type MotherDto = MotherWire;
export type MessageDto = MessageWire;
export type Visit = NonNullable<MotherWire["visit"]>;
export type Urgency = ReferralWire["urgency"];

export type ReferralDto = Omit<ReferralWire, "dispatchedAt" | "acknowledgedAt" | "nextDueAt"> & {
  dispatchedAt: number;
  acknowledgedAt?: number;
  /** Server time the next level fires; null once acknowledged or closed. */
  nextDueAt: number | null;
  /** Local-only: true while the referral is still in the phone's outbox. */
  notYetSent?: boolean;
};

export interface CreateReferralInput {
  id: string; idemKey: string; motherId: string; fromFacilityId: string; toFacilityId: string;
  reason: string; urgency: Urgency; createdAt: number;
}

export interface Api {
  login(identifier: string, passphrase: string): Promise<Session>;
  listMothers(): Promise<MotherDto[]>;
  listReferrals(): Promise<ReferralDto[]>;
  createReferral(input: CreateReferralInput): Promise<ReferralDto>;
  acknowledge(id: string, actorName: string): Promise<ReferralDto>;
  arrive(id: string): Promise<ReferralDto>;
  close(id: string, reason: string): Promise<ReferralDto>;
  saveVisit(motherId: string, visit: Visit, flags: RuleFlag[]): Promise<MotherDto>;
  listMessages(motherId: string): Promise<MessageDto[]>;
  resetDemo(): Promise<void>;
  registerMother(req: RegisterMotherRequest): Promise<MotherDto>;
  duplicateCheck(req: { name: string; village: string; dateOfBirth?: string; estimatedAge?: number; phone?: string }): Promise<DuplicateCandidateWire[]>;
  adminDashboard(): Promise<AdminDashboardWire>;
  adminUsers(): Promise<AdminUserWire[]>;
  inviteUser(req: { name: string; phone: string; facilityId: string; role: Role }): Promise<AdminUserWire>;
  adminDevices(): Promise<AdminDeviceWire[]>;
  deviceAction(id: string, action: "approve" | "deny" | "revoke"): Promise<AdminDeviceWire>;
  getChain(facilityId: string, type: ChainWire["type"]): Promise<ChainWire>;
  saveChain(chain: ChainWire): Promise<ChainWire>;
  adminAudit(): Promise<AuditEntryWire[]>;
  homeSummary(): Promise<HomeSummaryWire>;
  getFlag(id: string): Promise<FlagDetailWire>;
  acknowledgeFlag(id: string, actorName: string): Promise<FlagDetailWire>;
  recordObservation(motherId: string, req: RecordObservationRequest): Promise<MotherDto>;
  recordDelivery(motherId: string, req: RecordDeliveryRequest): Promise<MotherDto>;
  timeline(motherId: string): Promise<TimelineEntryWire[]>;
  deviceMe(): Promise<DeviceMeWire>;
}

export type { DeviceMeWire, FlagDetailWire, HomeSummaryWire, RecordDeliveryRequest, RecordObservationRequest, TimelineEntryWire, AdminDashboardWire, AdminDeviceWire, AdminUserWire, AuditEntryWire, ChainWire, DuplicateCandidateWire, RegisterMotherRequest };

export class NetworkError extends Error {
  constructor() { super("No connection"); }
}
