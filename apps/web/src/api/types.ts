import type {
  BroadcastAudienceWire, BroadcastRequest, BroadcastResponse,
  MotherProfileWire, UpdateMotherRequest,
  CommunityMeWire, CommunityNoticesWire, CommunityPostPageWire, CommunityPostWire, CommunityReplyWire, CommunityReportItemWire, CommunityRoomWire, CommunityThreadWire, CommunityCheckResponse, CreatePostRequest, CreateReplyRequest, ModerateRequest, ReportRequest,
  MessageRecipientWire, SendMessageRequest, AccessEmergencyRequest, AccessGrantRequest, AccessListItemWire, AccessRequestRequest, AccessRequestResponse, AccessWire, FamilyAccessResponse, MotherSummaryWire, SharedRecordWire,
  InviteUserResponse, ResetPassphraseResponse, FamilyDemoAccountWire, FamilyHelpResponse, FamilyReportRequest, FamilyReportResponse, FamilySharingWire, FamilyVerifyResponse, FamilyViewWire,
  AdminDashboardWire, AdminUserWire, AuditEntryWire, ChainWire, CloseRequest,
  DuplicateCandidateWire, FlagDetailWire, HomeSummaryWire, MessageWire, RecordContactRequest, RecordDeliveryRequest,
  MotherWire, RecordObservationRequest, ResultWire, ReferralDetailWire, ReferralWire, RegisterMotherRequest, SessionWire, TimelineEntryWire,
} from "@mama-care/shared";

/**
 * UI models. Referrals are the wire DTO with epoch-ms times. Mothers are formatted for display
 * by the adapter (api/wire.ts); the wire shape is database-like (structured observations,
 * nullable columns, NONE/ELEVATED/HIGH risk).
 */
export type Role = SessionWire["memberships"][number]["role"];
export type Session = SessionWire;
export type Membership = Session["memberships"][number];
export type MessageDto = MessageWire;
export type Urgency = ReferralWire["urgency"];

export interface Visit { bp: string; weight: string; hb: string; date: string }

export interface MotherDto {
  id: string; code: string; dueStatus: "ON_TRACK" | "DUE" | "OVERDUE";
  name: string; age: number; gravida: number; anc: number; edd: string; village: string;
  risk: "low" | "medium" | "high"; bloodGroup: string; kin: string; phone: string;
  latestBp: string; latestHb: string;
  flags: MotherWire["flags"];
  visit?: Visit;
  delivered?: { at: string; mode: string };
  /** v2.4: Mama Care ID on her card (MC-XXXX-XXXX). */
  careId?: string;
  /** ISO date (YYYY-MM-DD) for calculations; `edd` above is formatted for display. */
  eddIso: string;
  lastContactAt: string | null;
  latestWeightKg: number | null;
  /** v2.4: latest result per test. */
  latestResults?: ResultWire[];
}

export type ReferralDto = Omit<ReferralWire, "dispatchedAt" | "acknowledgedAt" | "nextDueAt"> & {
  dispatchedAt: number;
  acknowledgedAt?: number;
  /** Server time the next level fires; null once acknowledged or closed. */
  nextDueAt: number | null;
  /** Local-only: true while the referral is still in the phone's outbox. */
  notYetSent?: boolean;
  /** Local-only: why the server refused it, when it did (as opposed to no network). */
  sendError?: string;
};

/** A referral with its clinical payload: opened on arrival by the receiving clinician (REF-10). */
export type ReferralDetailDto = ReferralDto & { payload: ReferralDetailWire["payload"] };

export interface CreateReferralInput {
  id: string; idemKey: string; motherId: string; fromFacilityId: string; toFacilityId: string;
  reason: string; urgency: Urgency; createdAt: number;
  /** YYYY-MM-DD she should report by (routine referrals). */
  reportBy?: string;
}

export interface Api {
  /** `mustChangePassphrase`: signed in with a temporary passphrase; only the set-your-own step is open. */
  login(identifier: string, passphrase: string): Promise<Session & { mustChangePassphrase?: boolean }>;
  changePassphrase(currentPassphrase: string, newPassphrase: string): Promise<void>;
  me(): Promise<Session>;
  logout(): Promise<void>;
  listMothers(): Promise<MotherDto[]>;
  listReferrals(): Promise<ReferralDto[]>;
  getReferral(id: string): Promise<ReferralDetailDto>;
  createReferral(input: CreateReferralInput): Promise<ReferralDto>;
  /** No actor argument: the server takes the user from the session. */
  acknowledge(id: string): Promise<ReferralDto>;
  /** The sending facility withdraws a referral that has not arrived. Everyone alerted is told to stand down. */
  cancelReferral(id: string, reason?: string): Promise<ReferralDto>;
  /** Correct the reason while the referral is still open. */
  amendReferral(id: string, reason: string): Promise<ReferralDto>;
  arrive(id: string): Promise<ReferralDto>;
  close(id: string, req: CloseRequest): Promise<ReferralDto>;
  /** Observations only; the server computes the flags. */
  saveVisit(motherId: string, req: RecordContactRequest): Promise<MotherDto>;
  listMessages(motherId: string): Promise<MessageDto[]>;
  communityMe(): Promise<CommunityMeWire>;
  communityRooms(): Promise<CommunityRoomWire[]>;
  communityPosts(q: { room?: string; q?: string; sort?: "new" | "top" | "unanswered"; cursor?: string }): Promise<CommunityPostPageWire>;
  communityThread(id: string): Promise<CommunityThreadWire>;
  communityCreatePost(req: CreatePostRequest): Promise<CommunityPostWire>;
  communityDeletePost(id: string): Promise<void>;
  communityReply(postId: string, req: CreateReplyRequest): Promise<CommunityReplyWire>;
  communityDeleteReply(id: string): Promise<void>;
  communityVotePost(id: string, value: -1 | 0 | 1): Promise<CommunityPostWire>;
  communityVoteReply(id: string, value: -1 | 0 | 1): Promise<CommunityReplyWire>;
  communityReport(type: "POST" | "REPLY", id: string, req: ReportRequest): Promise<void>;
  communityCheck(text: string): Promise<CommunityCheckResponse>;
  communityNotices(): Promise<CommunityNoticesWire>;
  communityReadNotices(): Promise<void>;
  /** Staff only. */
  communityReports(): Promise<CommunityReportItemWire[]>;
  communityModerate(type: "POST" | "REPLY", id: string, req: ModerateRequest): Promise<void>;
  /** Who one text to everyone at a facility would reach. */
  broadcastAudience(facilityId: string): Promise<BroadcastAudienceWire>;
  /** One text to every mother at the facility who has a phone and agreed to texts. */
  broadcast(req: BroadcastRequest): Promise<BroadcastResponse>;
  /** Who can be texted about this mother, and whether they agreed to SMS. */
  messageRecipients(motherId: string): Promise<MessageRecipientWire[]>;
  /** A nurse or doctor texts the mother or a next of kin. Nothing clinical is accepted. */
  sendMessage(motherId: string, req: SendMessageRequest): Promise<MessageDto>;
  resetDemo(): Promise<void>;
  registerMother(req: RegisterMotherRequest): Promise<MotherDto>;
  /** What her own facility may edit, for the edit form. */
  motherProfile(motherId: string): Promise<MotherProfileWire>;
  /** Correct what is on her record. Her Mama Care ID, visits and results are never touched. */
  updateMother(motherId: string, req: UpdateMotherRequest): Promise<MotherDto>;
  duplicateCheck(req: { name: string; village: string; dateOfBirth?: string; estimatedAge?: number; phone?: string }): Promise<DuplicateCandidateWire[]>;
  adminDashboard(): Promise<AdminDashboardWire>;
  adminUsers(): Promise<AdminUserWire[]>;
  inviteUser(req: { name: string; phone: string; facilityId: string; role: Role }): Promise<InviteUserResponse>;
  resetPassphrase(userId: string): Promise<ResetPassphraseResponse>;
  getChain(facilityId: string, type: ChainWire["type"]): Promise<ChainWire>;
  saveChain(chain: ChainWire): Promise<ChainWire>;
  adminAudit(): Promise<AuditEntryWire[]>;
  homeSummary(): Promise<HomeSummaryWire>;
  getFlag(id: string): Promise<FlagDetailWire>;
  acknowledgeFlag(id: string): Promise<FlagDetailWire>;
  recordObservation(motherId: string, req: RecordObservationRequest): Promise<MotherDto>;
  recordDelivery(motherId: string, req: RecordDeliveryRequest): Promise<MotherDto>;
  timeline(motherId: string): Promise<TimelineEntryWire[]>;
  familyDemoAccounts(): Promise<FamilyDemoAccountWire[]>;
  /** Find a mother registered at another facility by her exact Mama Care ID or national ID. */
  lookupMother(identifier: string): Promise<MotherSummaryWire[]>;
  /** A one-time code goes to the mother, or (only when she cannot answer) to a next of kin. */
  requestAccess(motherId: string, req: AccessRequestRequest): Promise<AccessRequestResponse>;
  grantAccess(motherId: string, req: AccessGrantRequest): Promise<AccessWire>;
  emergencyAccess(motherId: string, req: AccessEmergencyRequest): Promise<AccessWire>;
  sharedRecord(motherId: string): Promise<SharedRecordWire>;
  listAccess(): Promise<AccessListItemWire[]>;
  familyAccess(): Promise<FamilyAccessResponse>;
  familyRevokeAccess(id: string): Promise<void>;
  familyRequestCode(req: { phone: string }): Promise<{ ok: true; demoCode?: string }>;
  familyVerify(req: { phone: string; code: string }): Promise<FamilyVerifyResponse>;
  familyMe(): Promise<FamilyViewWire>;
  familySetSharing(req: FamilySharingWire): Promise<FamilyViewWire>;
  familyReport(req: FamilyReportRequest): Promise<FamilyReportResponse>;
  familyHelp(req: { id: string; idemKey: string; clientTime: string }): Promise<FamilyHelpResponse>;
}

export class NetworkError extends Error {
  constructor() { super("No connection"); }
}

export type {
  FamilyHelpResponse, FamilyReportRequest, FamilyReportResponse, FamilySharingWire, FamilyVerifyResponse, FamilyViewWire,
  AdminDashboardWire, AdminUserWire, AuditEntryWire, ChainWire, CloseRequest,
  DuplicateCandidateWire, FlagDetailWire, HomeSummaryWire, RecordContactRequest, RecordDeliveryRequest,
  RecordObservationRequest, RegisterMotherRequest, TimelineEntryWire,
};
