import type {
  BroadcastAudienceWire, BroadcastRequest, BroadcastResponse,
  MotherProfileWire, UpdateMotherRequest,
  CommunityMeWire, CommunityNoticesWire, CommunityPostPageWire, CommunityPostWire, CommunityReplyWire, CommunityReportItemWire, CommunityRoomWire, CommunityThreadWire, CommunityCheckResponse, CreatePostRequest, CreateReplyRequest, ModerateRequest, ReportRequest,
  MessageRecipientWire, SendMessageRequest, AccessEmergencyRequest, AccessGrantRequest, AccessListItemWire, AccessRequestRequest, AccessRequestResponse, AccessWire, FamilyAccessResponse, MotherSummaryWire, SharedRecordWire,
  InviteUserResponse, ResetPassphraseResponse, FamilyDemoAccountWire, FamilyHelpResponse, FamilyReportRequest, FamilyReportResponse, FamilySharingWire, FamilyVerifyResponse, FamilyViewWire,
  AdminDashboardWire, AdminUserWire, AuditEntryWire, ChainWire, CloseRequest,
  DuplicateCandidateWire, FlagDetailWire, HomeSummaryWire, LoginResponse, MessageWire, MotherWire, RecordContactRequest,
  RecordDeliveryRequest, RecordObservationRequest, ReferralDetailWire, ReferralWire, RegisterMotherRequest, SessionWire, TimelineEntryWire,
} from "@mama-care/shared";
import type { Api, CreateReferralInput, MotherDto, ReferralDto } from "./types";

/**
 * What a server (the real API or the mock) must provide: exactly the contract's JSON.
 * `adaptApi` turns it into the UI's `Api` (epoch times, display strings). A future `httpApi`
 * implements `WireApi` with fetch; screens never change.
 */
export interface WireApi {
  login(req: { identifier: string; passphrase: string; deviceId?: string }): Promise<LoginResponse>;
  me(): Promise<SessionWire>;
  logout(): Promise<{ ok: true }>;
  listMothers(): Promise<MotherWire[]>;
  listReferrals(): Promise<ReferralWire[]>;
  getReferral(id: string): Promise<ReferralDetailWire>;
  createReferral(req: {
    id: string; idemKey: string; motherId: string; fromFacilityId: string; toFacilityId: string;
    reason: string; urgency: ReferralWire["urgency"]; createdAt: string; reportBy?: string;
  }): Promise<ReferralWire>;
  /** Empty body: the server takes the acting user from the session. */
  acknowledge(id: string): Promise<ReferralWire>;
  arrive(id: string): Promise<ReferralWire>;
  cancelReferral(id: string, req: { reason?: string }): Promise<ReferralWire>;
  amendReferral(id: string, req: { reason: string }): Promise<ReferralWire>;
  close(id: string, req: CloseRequest): Promise<ReferralWire>;
  saveVisit(motherId: string, req: RecordContactRequest): Promise<MotherWire>;
  listMessages(motherId: string): Promise<MessageWire[]>;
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
  broadcastAudience(facilityId: string): Promise<BroadcastAudienceWire>;
  broadcast(req: BroadcastRequest): Promise<BroadcastResponse>;
  messageRecipients(motherId: string): Promise<MessageRecipientWire[]>;
  sendMessage(motherId: string, req: SendMessageRequest): Promise<MessageWire>;
  resetDemo(): Promise<{ ok: true }>;
  registerMother(req: RegisterMotherRequest): Promise<MotherWire>;
  motherProfile(motherId: string): Promise<MotherProfileWire>;
  updateMother(motherId: string, req: UpdateMotherRequest): Promise<MotherWire>;
  duplicateCheck(req: { name: string; village: string; dateOfBirth?: string; estimatedAge?: number; phone?: string }): Promise<DuplicateCandidateWire[]>;
  adminDashboard(): Promise<AdminDashboardWire>;
  adminUsers(): Promise<AdminUserWire[]>;
  inviteUser(req: { name: string; phone: string; facilityId: string; role: "NURSING" | "CLINICAL" | "ADMIN" }): Promise<InviteUserResponse>;
  resetPassphrase(userId: string): Promise<ResetPassphraseResponse>;
  changePassphrase(req: { currentPassphrase: string; newPassphrase: string }): Promise<{ ok: true }>;
  getChain(facilityId: string, type: ChainWire["type"]): Promise<ChainWire>;
  saveChain(chain: ChainWire): Promise<ChainWire>;
  adminAudit(): Promise<AuditEntryWire[]>;
  homeSummary(): Promise<HomeSummaryWire>;
  getFlag(id: string): Promise<FlagDetailWire>;
  /** Empty body: the server takes the acting user from the session. */
  acknowledgeFlag(id: string): Promise<FlagDetailWire>;
  recordObservation(motherId: string, req: RecordObservationRequest): Promise<MotherWire>;
  recordDelivery(motherId: string, req: RecordDeliveryRequest): Promise<MotherWire>;
  timeline(motherId: string): Promise<TimelineEntryWire[]>;
  familyDemoAccounts(): Promise<FamilyDemoAccountWire[]>;
  // Another facility reads her record, with her consent (or a next of kin's, or in an emergency)
  lookupMother(identifier: string): Promise<MotherSummaryWire[]>;
  requestAccess(motherId: string, req: AccessRequestRequest): Promise<AccessRequestResponse>;
  grantAccess(motherId: string, req: AccessGrantRequest): Promise<AccessWire>;
  emergencyAccess(motherId: string, req: AccessEmergencyRequest): Promise<AccessWire>;
  sharedRecord(motherId: string): Promise<SharedRecordWire>;
  listAccess(): Promise<AccessListItemWire[]>;
  familyAccess(): Promise<FamilyAccessResponse>;
  familyRevokeAccess(id: string): Promise<{ ok: true }>;
  familyRequestCode(req: { phone: string }): Promise<{ ok: true; demoCode?: string }>;
  familyVerify(req: { phone: string; code: string }): Promise<FamilyVerifyResponse>;
  familyMe(): Promise<FamilyViewWire>;
  familySetSharing(req: FamilySharingWire): Promise<FamilyViewWire>;
  familyReport(req: FamilyReportRequest): Promise<FamilyReportResponse>;
  familyHelp(req: { id: string; idemKey: string; clientTime: string }): Promise<FamilyHelpResponse>;
}

const ms = (iso: string) => Date.parse(iso);

export function referralFromWire(r: ReferralWire): ReferralDto {
  return {
    ...r,
    dispatchedAt: ms(r.dispatchedAt),
    acknowledgedAt: r.acknowledgedAt ? ms(r.acknowledgedAt) : undefined,
    nextDueAt: r.nextDueAt ? ms(r.nextDueAt) : null,
  };
}

const RISK = { NONE: "low", ELEVATED: "medium", HIGH: "high" } as const;
const fmtDate = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

/** Database-shaped mother to the display model the screens use. */
export function motherFromWire(m: MotherWire): MotherDto {
  const bp = m.latestBp ? `${m.latestBp.systolic}/${m.latestBp.diastolic}` : "n/a";
  const hb = !m.latestHb ? "Not recorded"
    : m.latestHb.status === "RECORDED" ? `${m.latestHb.value} g/dL`
    : m.latestHb.status === "PENDING" ? "Result pending" : "Not performed";
  const today = new Date().toDateString();
  return {
    id: m.id, code: m.code, dueStatus: m.dueStatus, name: m.name, age: m.age, gravida: m.gravida, anc: m.anc,
    edd: fmtDate(m.edd), village: m.village, risk: RISK[m.risk], bloodGroup: m.bloodGroup ?? "Unknown",
    kin: m.kin ?? "Not recorded", phone: m.phone ?? "No phone", latestBp: bp, latestHb: hb, flags: m.flags,
    visit: m.lastContactAt
      ? {
          bp, hb, weight: m.latestWeightKg != null ? String(m.latestWeightKg) : "n/a",
          date: new Date(m.lastContactAt).toDateString() === today ? "Today" : new Date(m.lastContactAt).toLocaleDateString("en-GB", { day: "numeric", month: "short" }),
        }
      : undefined,
    delivered: m.delivered,
    careId: m.careId, eddIso: m.edd, lastContactAt: m.lastContactAt, latestWeightKg: m.latestWeightKg, latestResults: m.latestResults,
  };
}

export function adaptApi(w: WireApi): Api {
  // Held in memory only. A real httpApi sends it as `Authorization: Bearer` on every call.
  let accessToken: string | null = null;
  void accessToken;
  return {
    login: async (identifier, passphrase) => {
      const r = await w.login({ identifier, passphrase });
      accessToken = r.accessToken;
      return r.mustChangePassphrase ? { ...r.session, mustChangePassphrase: true } : r.session;
    },
    me: () => w.me(),
    logout: async () => { await w.logout(); accessToken = null; },
    listMothers: async () => (await w.listMothers()).map(motherFromWire),
    listReferrals: async () => (await w.listReferrals()).map(referralFromWire),
    getReferral: async (id) => { const d = await w.getReferral(id); return { ...referralFromWire(d), payload: d.payload }; },
    createReferral: async (i: CreateReferralInput) =>
      referralFromWire(await w.createReferral({ ...i, createdAt: new Date(i.createdAt).toISOString() })),
    acknowledge: async (id) => referralFromWire(await w.acknowledge(id)),
    arrive: async (id) => referralFromWire(await w.arrive(id)),
    cancelReferral: async (id, reason) => referralFromWire(await w.cancelReferral(id, reason ? { reason } : {})),
    amendReferral: async (id, reason) => referralFromWire(await w.amendReferral(id, { reason })),
    close: async (id, req) => referralFromWire(await w.close(id, req)),
    saveVisit: async (motherId, req) => motherFromWire(await w.saveVisit(motherId, req)),
    listMessages: (motherId) => w.listMessages(motherId),
    communityMe: () => w.communityMe(), communityRooms: () => w.communityRooms(), communityPosts: (q) => w.communityPosts(q),
    communityThread: (id) => w.communityThread(id), communityCreatePost: (r) => w.communityCreatePost(r), communityDeletePost: (id) => w.communityDeletePost(id),
    communityReply: (id, r) => w.communityReply(id, r), communityDeleteReply: (id) => w.communityDeleteReply(id),
    communityVotePost: (id, v) => w.communityVotePost(id, v), communityVoteReply: (id, v) => w.communityVoteReply(id, v),
    communityReport: (t, id, r) => w.communityReport(t, id, r), communityCheck: (text) => w.communityCheck(text),
    communityNotices: () => w.communityNotices(), communityReadNotices: () => w.communityReadNotices(),
    communityReports: () => w.communityReports(), communityModerate: (t, id, r) => w.communityModerate(t, id, r),
    broadcastAudience: (id) => w.broadcastAudience(id), broadcast: (r) => w.broadcast(r),
    messageRecipients: (motherId) => w.messageRecipients(motherId),
    sendMessage: (motherId, req) => w.sendMessage(motherId, req),
    resetDemo: async () => { await w.resetDemo(); },
    registerMother: async (req) => motherFromWire(await w.registerMother(req)),
    motherProfile: (id) => w.motherProfile(id),
    updateMother: async (id, req) => motherFromWire(await w.updateMother(id, req)),
    duplicateCheck: (req) => w.duplicateCheck(req),
    adminDashboard: () => w.adminDashboard(),
    adminUsers: () => w.adminUsers(),
    inviteUser: (req) => w.inviteUser(req),
    resetPassphrase: (id) => w.resetPassphrase(id),
    changePassphrase: async (currentPassphrase, newPassphrase) => { await w.changePassphrase({ currentPassphrase, newPassphrase }); },
    getChain: (f, t) => w.getChain(f, t),
    saveChain: (c) => w.saveChain(c),
    adminAudit: () => w.adminAudit(),
    homeSummary: () => w.homeSummary(),
    getFlag: (id) => w.getFlag(id),
    acknowledgeFlag: (id) => w.acknowledgeFlag(id),
    recordObservation: async (m, r) => motherFromWire(await w.recordObservation(m, r)),
    recordDelivery: async (m, r) => motherFromWire(await w.recordDelivery(m, r)),
    timeline: (m) => w.timeline(m),
    familyDemoAccounts: () => w.familyDemoAccounts(),
    lookupMother: (i) => w.lookupMother(i),
    requestAccess: (id, req) => w.requestAccess(id, req),
    grantAccess: (id, req) => w.grantAccess(id, req),
    emergencyAccess: (id, req) => w.emergencyAccess(id, req),
    sharedRecord: (id) => w.sharedRecord(id),
    listAccess: () => w.listAccess(),
    familyAccess: () => w.familyAccess(),
    familyRevokeAccess: async (id) => { await w.familyRevokeAccess(id); },
    familyRequestCode: (req) => w.familyRequestCode(req),
    familyVerify: (req) => w.familyVerify(req),
    familyMe: () => w.familyMe(),
    familySetSharing: (req) => w.familySetSharing(req),
    familyReport: (req) => w.familyReport(req),
    familyHelp: (req) => w.familyHelp(req),
  };
}
