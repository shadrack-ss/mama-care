import { BROADCASTS_PER_DAY, evaluate, findBlockedSmsWord, normalizePhone, phoneKey, type MotherProfileWire, type FamilyViewWire, type LoginResponse, type ReferralPayloadWire } from "@mama-care/shared";
import type {
  AccessWire, MotherSummaryWire, FlagDetailWire, TimelineEntryWire, AdminUserWire, AuditEntryWire, ChainWire, DuplicateCandidateWire, MessageWire, MotherWire, ReferralWire, SessionWire } from "@mama-care/shared";
import { pregnancySmsSchedule, smsMessages } from "../data";
import { seedNumber, uid } from "./ids";
import {
  cCheck, cCreatePost, cMe, cModerate, cNotices, cPosts, cReadNotices, cRemove, cReply, cReport, cReports, cRooms, cThread, cVote, seedCommunity, staffDisplayName,
  type MemCommunity, type Who,
} from "./mockCommunity";
import { ladderAt } from "./ladder";
import { ancContactHistory, facilities, mothers as seedMothers } from "./seed";
import { NetworkError } from "./types";
import type { WireApi } from "./wire";

/**
 * In-memory stand-in for the NestJS API so the PWA can be built against the contract
 * (docs/api-contract.md) before the backend lands. It speaks the exact wire format of
 * packages/shared/src/contract.ts (checked by mock.contract.test.ts). It behaves like the
 * server: it owns referral state, runs the escalation ladder from server time, ignores
 * repeated idempotency keys, and refuses when the network is down. State survives reloads
 * via localStorage.
 */
const KEY = "mama-care-mock-v2";
const DEMO_PASSPHRASE = "mamacare-demo"; // synthetic demo accounts only

const KAM = uid("f", 1), NAK = uid("f", 2), KIS = uid("f", 3), MUK = uid("f", 4), MBA = uid("f", 5);

const ACCOUNTS: Record<string, SessionWire> = {
  "KAM-001": { user: { id: "u-kam-001", staffId: "KAM-001", name: "Prossy Namugga" }, memberships: [{ facilityId: KAM, facilityName: "Kamwokya HC III", role: "NURSING" }] },
  "NAK-001": { user: { id: "u-nak-001", staffId: "NAK-001", name: "Dr. Okello" }, memberships: [{ facilityId: NAK, facilityName: "Nakasero HC IV", role: "CLINICAL" }] },
  "MUK-001": { user: { id: "u-muk-001", staffId: "MUK-001", name: "Dr. Ssali" }, memberships: [{ facilityId: MUK, facilityName: "Mukono HC IV", role: "CLINICAL" }] },
  "MBA-001": { user: { id: "u-mba-001", staffId: "MBA-001", name: "Dr. Tumusiime" }, memberships: [{ facilityId: MBA, facilityName: "Mbarara RRH", role: "CLINICAL" }] },
  "ADM-001": { user: { id: "u-adm-001", staffId: "ADM-001", name: "Facility administrator" }, memberships: [
    { facilityId: KAM, facilityName: "Kamwokya HC III", role: "ADMIN" },
    { facilityId: NAK, facilityName: "Nakasero HC IV", role: "ADMIN" },
  ] },
};
const PHONES: Record<string, string> = { "+256700100001": "KAM-001", "+256700100002": "NAK-001", "+256700100006": "MUK-001", "+256700100007": "MBA-001", "+256700100009": "ADM-001" };

interface StoredReferral {
  id: string; motherId: string; fromFacilityId: string; toFacilityId: string; reason: string;
  urgency: ReferralWire["urgency"]; referenceCode: string; dispatchedAt: number; idemKey: string; reportBy?: string;
  /** Snapshot taken when the referral was created, so the list and payload never need the sender's mothers (facility scoping). */
  motherName: string; motherAge: number; payload: ReferralPayloadWire;
  /** Chain in force when it was accepted: running referrals keep the version they started with. */
  offsets?: number[]; repeatSeconds?: number;
  stage: "OPEN" | "ACKNOWLEDGED" | "ARRIVED" | "CLOSED";
  acknowledgedAt?: number; acknowledgedBy?: string; closedReason?: string; closedState?: ReferralWire["state"];
}
interface Db {
  /** What the edit form shows beyond the mother's list row: kin, identifiers, her yes to texts. */
  profiles?: Record<string, MotherProfileWire>;
  community?: MemCommunity;
  /** Texts to everyone sent today, newest key = day. */
  broadcasts?: { at: number; facilityId: string; idemKey: string; sent: number; notSent: number; text: string }[];
  mothers: MotherWire[]; referrals: StoredReferral[]; messages?: MessageWire[];
  users?: AdminUserWire[]; chains?: Record<string, ChainWire>; audit?: AuditEntryWire[];
  flags?: StoredFlag[]; events?: (TimelineEntryWire & { motherId: string })[];
  family?: { sharing: Record<string, FamilyViewWire["sharing"]>; codes: Record<string, string>; reports: unknown[] };
  /** Staff created by an invite or reset: their passphrase, and whether it is still the temporary one. */
  invited?: Record<string, { session: SessionWire; pass: string; temp: boolean; userId: string }>;
  /** Cross-facility access: consent codes asked for, and the grants they produced. */
  access?: { challenges: Record<string, { motherId: string; facilityId: string; via: "MOTHER" | "KIN"; kinId?: string; includeSensitive: boolean; code: string; attempts: number; consumed: boolean }>; grants: StoredGrant[] };
}
interface StoredGrant { id: string; motherId: string; facilityId: string; consentBy: "MOTHER" | "KIN" | "EMERGENCY"; includeSensitive: boolean; createdAt: number; expiresAt: number; revokedAt?: number; views: number; lastViewedAt?: number; byName: string }
type StoredFlag = FlagDetailWire & { evidence: Record<string, unknown>; message: string };

let up = true;
export function setNetwork(isUp: boolean) { up = isUp; }
let clock: () => number = () => Date.now();
export function setClock(fn: () => number) { clock = fn; }

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** The display-shaped seed rows (api/seed.ts) turned into the database-shaped wire mother. */
function toWireMother(m: (typeof seedMothers)[number]): MotherWire {
  const [d, mon, y] = m.edd.split(" ");
  const edd = `${y}-${String(MONTHS.indexOf(mon!) + 1).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
  const [sys, dia] = m.latestBp.split("/").map(Number);
  const hbNum = Number.parseFloat(m.latestHb);
  return {
    id: m.id, code: motherCode(m.id), dueStatus: dueFor(seedNumber(m.id)), name: m.name, age: m.age, gravida: m.gravida, anc: m.anc, edd,
    village: m.village, risk: m.risk === "high" ? "HIGH" : m.risk === "medium" ? "ELEVATED" : "NONE", bloodGroup: m.bloodGroup,
    phone: m.phone, kin: m.kin, latestBp: { systolic: sys!, diastolic: dia! },
    latestHb: Number.isNaN(hbNum) ? { value: null, status: "NOT_PERFORMED" } : { value: hbNum, status: "RECORDED" },
    latestWeightKg: null, lastContactAt: null, flags: [],
  };
}

function dueFor(n: number): MotherWire["dueStatus"] { return n === 13 ? "ON_TRACK" : n % 6 === 0 ? "OVERDUE" : n % 4 === 0 ? "DUE" : "ON_TRACK"; }

/** Assemble the clinical payload from the record at creation time (SRS REF-2, REF-3: minimal typing). */
function buildPayload(m: MotherWire, summary: string, sentBy: string, sentAt: number): ReferralPayloadWire {
  const weeksToEdd = (Date.parse(`${m.edd}T00:00:00Z`) - sentAt) / (7 * 86_400_000);
  return {
    schemaVersion: 1, payloadType: "obstetric", mother: { code: m.code, name: m.name, ageYears: m.age },
    gestationalWeeks: weeksToEdd > -2 && weeksToEdd < 42 ? Math.round((40 - weeksToEdd) * 10) / 10 : null,
    bloodGroup: m.bloodGroup, latestBp: m.latestBp, latestHb: m.latestHb, flags: m.flags, summary, sentBy, sentAt: iso(sentAt),
  };
}

function seed(): Db {
  const now = clock();
  const hours = (h: number) => now - h * 3600_000;
  const mothers = seedMothers.map((m) => toWireMother(m));
  const snap = (motherId: string, summary: string, sentBy: string, at: number) => {
    const m = mothers.find((x) => x.id === motherId)!;
    return { motherName: m.name, motherAge: m.age, payload: buildPayload(m, summary, sentBy, at) };
  };
  return {
    mothers,
    referrals: [
      { ...snap(uid("m", 1), "Pre-eclampsia suspected", "Prossy Namugga", hours(5)), id: uid("r", 1), motherId: uid("m", 1), fromFacilityId: KAM, toFacilityId: NAK, reason: "Pre-eclampsia suspected", urgency: "URGENT", referenceCode: "K7M2QX", dispatchedAt: hours(5), idemKey: "seed-1", stage: "ACKNOWLEDGED", acknowledgedAt: hours(5) + 40_000, acknowledgedBy: "Dr. Okello" },
      { ...snap(uid("m", 4), "Prolonged labour", "Referring clinician", hours(8)), id: uid("r", 2), motherId: uid("m", 4), fromFacilityId: KIS, toFacilityId: MBA, reason: "Prolonged labour", urgency: "URGENT", referenceCode: "H4PW9D", dispatchedAt: hours(8), idemKey: "seed-2", stage: "ACKNOWLEDGED", acknowledgedAt: hours(8) + 25_000, acknowledgedBy: "Mbarara desk" },
      { ...snap(uid("m", 6), "Previous caesarean section", "Prossy Namugga", hours(30)), id: uid("r", 3), motherId: uid("m", 6), fromFacilityId: KAM, toFacilityId: MUK, reason: "Previous caesarean section", urgency: "ROUTINE", referenceCode: "T3NB6R", dispatchedAt: hours(30), idemKey: "seed-3", stage: "ARRIVED", acknowledgedAt: hours(30) + 90_000, acknowledgedBy: "Mukono desk" },
      { ...snap(uid("m", 8), "Severe anaemia review", "Referring clinician", hours(300)), id: uid("r", 4), motherId: uid("m", 8), fromFacilityId: KIS, toFacilityId: MBA, reason: "Severe anaemia review", urgency: "ROUTINE", referenceCode: "C8VZ5E", dispatchedAt: hours(300), idemKey: "seed-4", stage: "CLOSED", acknowledgedAt: hours(300) + 60_000, acknowledgedBy: "Mbarara desk", closedReason: "Treated and discharged" },
    ],
  };
}

const iso0 = (ms: number) => new Date(ms).toISOString();
function seedAdmin(db: Db): Db {
  const now = clock();
  const mins = (m: number) => iso0(now - m * 60_000);
  const days = (d: number) => iso0(now - d * 86_400_000);
  db.users ??= [
    { id: "u-1", name: "Prossy A.", staffId: "NK-0417", facilityId: KAM, facilityName: "Kamwokya HC III", roleLabel: "Clinician", status: "ACTIVE", lastActiveAt: mins(2) },
    { id: "u-2", name: "Dr. Okello", staffId: "NK-0102", facilityId: NAK, facilityName: "Nakasero HC IV", roleLabel: "Receiving clinician", status: "ACTIVE", lastActiveAt: mins(5) },
    { id: "u-3", name: "Ruth M.", staffId: "KS-0220", facilityId: KIS, facilityName: "Kisenyi HC II", roleLabel: "Clinician", status: "INVITED", lastActiveAt: null },
    { id: "u-4", name: "Peter K.", staffId: "MK-0031", facilityId: MUK, facilityName: "Mukono HC IV", roleLabel: "Clinician, Receiving", status: "ACTIVE", lastActiveAt: mins(60) },
    { id: "u-5", name: "Jane N.", staffId: "MB-0090", facilityId: MBA, facilityName: "Mbarara RRH", roleLabel: "Receiving clinician", status: "ACTIVE", lastActiveAt: mins(12) },
  ];
  db.chains ??= {};
  db.audit ??= [];
  db.flags ??= [];
  db.events ??= [];
  if (!db.events.some((e) => e.motherId === uid("m", 13))) {
    const m13 = uid("m", 13);
    db.events.push(
      { motherId: m13, at: days(14), kind: "ANC", title: "ANC contact 3", detail: "Hb 10.8 · iron continued" },
      { motherId: m13, at: days(28), kind: "ANC", title: "ANC contact 2", detail: "Routine" },
      { motherId: m13, at: days(30), kind: "REMINDER", title: "Reminder SMS sent", detail: "Delivered" },
    );
  }
  return db;
}

const DEFAULT_OFFSETS = [0, 15, 30, 45];
function defaultChain(facilityId: string, type: ChainWire["type"], users: AdminUserWire[] = []): ChainWire {
  const here = users.filter((u) => u.facilityId === facilityId && u.status === "ACTIVE");
  const fac = facilities.find((f) => f.id === facilityId)?.name ?? "Facility";
  const labels: [string, string, ChainWire["levels"][number]["channels"]][] = [
    ["Receiving desk", fac, ["PUSH", "SMS"]],
    ["Facility in-charge", fac, ["PUSH", "SMS"]],
    ["District focal person", "Mbarara district", ["PUSH", "SMS"]],
    ["Ambulance coordinator", "Mbarara RRH", ["PUSH", "SMS", "CALL"]],
  ];
  return {
    facilityId, type,
    levels: labels.map(([label, place, channels], i) => ({
      level: i + 1, label, place, channels, userIds: here[i] ? [here[i]!.id] : [], offsetSeconds: type === "MENTAL_HEALTH" ? i * 3600 : DEFAULT_OFFSETS[i]!,
    })),
    repeatEverySeconds: type === "MENTAL_HEALTH" ? 86_400 : 120,
    acknowledgeBySms: true, widenRecipients: true, capPerRecipient: 6,
  };
}
const chainOf = (db: Db, facilityId: string, type: ChainWire["type"]) => db.chains![`${facilityId}:${type}`] ?? defaultChain(facilityId, type, db.users);

let currentUser = "System";
/** The signed-in mother or next of kin (separate from the staff session). */
let familySession: { role: "MOTHER" | "KIN"; motherId: string; viewerName: string } | null = null;
/** Which of the two sign-ins is the current one, like the token the real server would receive. */
let signedLast: "staff" | "family" = "staff";
/** The community's view of whoever is signed in: a mother or next of kin, or staff with their server-side role. */
function whoAmI(): Who {
  if (familySession && (!mockSession || signedLast === "family")) {
    const f = familySession;
    return { kind: f.role, key: `M:${f.motherId}`, motherId: f.motherId, name: f.viewerName, facility: null, userId: null };
  }
  const s = mockSession ?? fail401();
  const kind = s.memberships.some((m) => m.role === "CLINICAL") ? "CLINICAL" : s.memberships.some((m) => m.role === "NURSING") ? "NURSING" : "ADMIN";
  const at = s.memberships.find((m) => m.role === kind) ?? s.memberships[0]!;
  return { kind, key: `U:${s.user.id}`, motherId: null, name: staffDisplayName(kind, s.user.name), facility: at.facilityName, userId: s.user.id };
}
function fail401(): never { throw new Error("Sign in again"); }
function fail(message: string): never { throw new Error(message); }
/** The community store, seeded the first time it is opened. */
function comm(db: Db): MemCommunity { return (db.community ??= seedCommunity(clock())); }
const digits = (p: string) => p.replace(/\D/g, "");
/** Demo rule: a next of kin's phone is the mother's number with 700 changed to 780. */
const kinPhone = (m: MotherWire) => (m.phone ? digits(m.phone).replace("700", "780") : null);
const DEFAULT_SHARING = { referral: true, facility: true, urgency: true, instructions: true, reminders: true };
let mockSession: SessionWire | null = null;
function log(db: Db, action: string, record: string, result = "OK", user = currentUser) {
  db.audit ??= [];
  db.audit.unshift({ id: `a-${db.audit.length + 1}-${clock()}`, at: iso0(clock()), user, action, record, device: user === "System" ? "Server" : "Android · Chrome", result });
}
const motherCode = (id: string) => `M-${String(Number.parseInt(id.slice(-4), 16) % 10000).padStart(4, "0")}`;
const normName = (n: string) => n.toLowerCase().split(/\s+/).filter(Boolean).sort().join(" ");
const fmtDate = (d: string) => new Date(d).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });

function motherView(db: Db, m: MotherWire): MotherWire {
  const open = (db.flags ?? []).filter((f) => f.motherId === m.id && f.status !== "RESOLVED");
  return { ...m, flags: open.map((f) => ({ id: f.id, status: f.status, ruleCode: f.ruleCode, ruleVersion: f.ruleVersion, kind: f.kind, severity: f.severity, evidence: f.evidence, message: f.message })) };
}
function event(db: Db, motherId: string, kind: TimelineEntryWire["kind"], title: string, detail: string) {
  db.events ??= [];
  db.events.unshift({ motherId, at: iso0(clock()), kind, title, detail });
}
let currentFacility: string = KAM;
const RULE_TEXT: Record<string, string> = {
  MISSING_HB: 'IF Hb is "not performed" AND no Hb result is recorded within 14 days THEN flag "Haemoglobin unresolved". Repeat reminder every 7 days.',
};

function load(): Db {
  try {
    const raw = typeof localStorage !== "undefined" ? localStorage.getItem(KEY) : null;
    if (raw) return seedAdmin(JSON.parse(raw) as Db);
  } catch { /* fall through to a fresh seed */ }
  const fresh = seedAdmin(seed());
  save(fresh);
  return fresh;
}
function save(db: Db) { if (typeof localStorage !== "undefined") localStorage.setItem(KEY, JSON.stringify(db)); }

const iso = (ms: number) => new Date(ms).toISOString();

function view(r: StoredReferral): ReferralWire {
  const base = {
    id: r.id, motherId: r.motherId, motherName: r.motherName, motherAge: r.motherAge, fromFacilityId: r.fromFacilityId, toFacilityId: r.toFacilityId,
    reason: r.reason, urgency: r.urgency, referenceCode: r.referenceCode, dispatchedAt: iso(r.dispatchedAt),
    acknowledgedAt: r.acknowledgedAt ? iso(r.acknowledgedAt) : undefined, acknowledgedBy: r.acknowledgedBy,
    closedReason: r.closedReason,
    ...(r.reportBy ? { reportBy: r.reportBy } : {}),
  };
  if (r.stage !== "OPEN") {
    const state = r.stage === "ACKNOWLEDGED" ? "ACKNOWLEDGED" : r.stage === "ARRIVED" ? "ARRIVED" : r.closedState ?? "CLOSED";
    return { ...base, state, level: null, cycle: 0, nextDueAt: null };
  }
  const now = clock();
  const p = ladderAt(r.dispatchedAt, now, r.offsets, r.repeatSeconds);
  const state = p.level > 1 || p.cycle > 1 ? "ESCALATING" : now - r.dispatchedAt < 1000 ? "DISPATCHED" : "DELIVERED";
  return { ...base, state, level: p.level, cycle: p.cycle, nextDueAt: iso(p.nextDueAt) };
}

function familyView(db: Db): FamilyViewWire {
  if (!familySession) throw new Error("Not signed in");
  const m = db.mothers.find((x) => x.id === familySession!.motherId)!;
  const mother = familySession.role === "MOTHER";
  const sharing = db.family?.sharing[m.id] ?? DEFAULT_SHARING;
  const now = clock();
  const weeksToEdd = (Date.parse(`${m.edd}T00:00:00Z`) - now) / (7 * 86_400_000);
  const weeks = weeksToEdd > -2 && weeksToEdd < 40 ? Math.max(1, Math.round(40 - weeksToEdd)) : null;
  const ref = db.referrals.filter((r) => r.motherId === m.id && r.stage !== "CLOSED").sort((a, b) => b.dispatchedAt - a.dispatchedAt)[0];
  const to = ref ? facilities.find((f) => f.id === ref.toFacilityId)?.name ?? "the receiving facility" : "";
  const urgent = ref?.urgency !== "ROUTINE";
  const plain = !ref ? "" : /anaemia|Hb/i.test(ref.reason) ? "Your blood count needs checking at a bigger facility."
    : /pre-eclampsia|BP|pressure/i.test(ref.reason) ? "Your blood pressure needs checking at a bigger facility." : "You need to be seen at a bigger facility.";
  const history = ancContactHistory[m.id] ?? [];
  const contacts = mother ? history.map((c: { contact: number; haemoglobin: string; bp: string; facility: string }) => {
    const hbNum = Number.parseFloat(c.haemoglobin);
    const [sys, dia] = c.bp.split("/").map(Number);
    const low = !Number.isNaN(hbNum) && hbNum < 11;
    return {
      n: c.contact, at: iso(now - (m.anc - c.contact) * 14 * 86_400_000), facility: c.facility,
      bp: { systolic: sys!, diastolic: dia! }, weightKg: 58 + c.contact,
      hb: Number.isNaN(hbNum) ? { value: null, status: "NOT_PERFORMED" as const } : { value: hbNum, status: "RECORDED" as const },
      followUp: Number.isNaN(hbNum), note: low ? "Low, iron tablets continued" : undefined,
      details: [
        { label: "Blood pressure", value: `${sys}/${dia} mmHg` },
        { label: "Weight", value: `${58 + c.contact} kg` },
        { label: "Blood count (haemoglobin)", value: Number.isNaN(hbNum) ? "Not checked yet. Your clinic will check it." : `${hbNum} g/dL` },
        { label: "Blood sugar", value: "4.6 mmol/L" },
        { label: "Protein in urine", value: "None found" },
        { label: "Tetanus vaccine", value: `Dose ${Math.min(c.contact, 2)} given` },
      ],
    };
  }) : [];
  const visible = mother || sharing.referral;
  const messages: FamilyViewWire["messages"] = [];
  if (ref && visible) {
    messages.push({
      id: `ref-${ref.id}`, at: iso(ref.dispatchedAt), kind: "REFERRAL", urgent: urgent && (mother || sharing.urgency),
      title: "Referred", text: mother ? `Your referral to ${to} is received. Please go now and bring your clinic card.` : `A referral has been made${sharing.facility ? ` to ${to}` : ""}.`,
    });
  }
  if (mother || sharing.reminders) {
    pregnancySmsSchedule.forEach((r, i) => messages.push({ id: `rem-${r.id}`, at: iso(now - i * 3 * 86_400_000), kind: "REMINDER", title: r.title, text: r.message }));
  }
  // What her clinic texted her (a nurse's message, or a text to every mother) is kept in her app too. Next of kin do not see it.
  if (mother) {
    for (const sms of (db.messages ?? []).filter((x) => x.motherId === m.id && x.to === "Mother" && x.status !== "SUPPRESSED"))
      messages.push({ id: `sms-${sms.id}`, at: sms.at, kind: "CLINIC", title: /come to/i.test(sms.text) ? "Please come to the clinic" : /call/i.test(sms.text) ? "Please call the clinic" : "From your clinic", text: sms.text, ...(/please come to/i.test(sms.text) ? { urgent: true } : {}) });
    messages.sort((a, b) => b.at.localeCompare(a.at));
  }
  return {
    role: familySession.role, viewerName: familySession.viewerName,
    mother: mother ? { name: m.name, weeks, edd: m.edd, ageYears: m.age, village: m.village } : { name: m.name },
    nextContact: mother ? { label: `Contact ${m.anc + 1}`, at: iso(now + 28 * 86_400_000), facility: "Kamwokya HC III" } : null,
    contacts,
    referral: !ref || !visible ? null : {
      state: view(ref).state,
      ...(mother || sharing.urgency ? { urgency: ref.urgency } : {}),
      ...(mother || sharing.facility ? { facility: to, facilityPhone: null } : {}),
      ...(mother || sharing.instructions ? { instructions: urgent ? `Bring your clinic card and go with ${m.kin ?? "someone you trust"}. Do not wait for the next visit.` : "Please prepare to go. Bring your clinic card." } : {}),
      ...(mother ? {
        plainReason: plain,
        times: { sentAt: iso(ref.dispatchedAt), receivedAt: iso(ref.dispatchedAt + 1000), expectedAt: ref.acknowledgedAt ? iso(ref.acknowledgedAt) : null, arrivedAt: ref.stage === "ARRIVED" ? iso((ref.acknowledgedAt ?? now) + 60_000) : null },
      } : {}),
    },
    ...(mother ? { clinic: { name: "Kamwokya HC III", phone: null }, kinName: m.kin, sharing } : {}),
    messages,
  };
}

const wait = async () => {
  await new Promise((r) => setTimeout(r, typeof localStorage === "undefined" ? 0 : 60));
  if (!up) throw new NetworkError();
};
const tempPassphrase = () => {
  const A = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
  const g = () => Array.from({ length: 4 }, () => A[Math.floor(Math.random() * A.length)]).join("");
  return `${g()}-${g()}-${g()}`;
};
const code = () => Array.from({ length: 6 }, () => "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"[Math.floor(Math.random() * 32)]).join("");

// ---------- other facility's mothers (for the "records from another facility" flow) ----------
const VISITORS = [
  { n: 901, careId: "MC-7K3A-90B2", nationalId: "CM90000000AB12", name: "Rose Namutebi", age: 27, village: "Mukono Town", phone: "+256 771 000 111", weeks: 31,
    kin: [{ n: 9011, label: "Husband", phone: "+256 781 000 211" }, { n: 9012, label: "Sister", phone: "+256 781 000 212" }] },
  { n: 902, careId: "MC-2D8F-41C6", nationalId: "CM90000000CD34", name: "Sarah Achieng", age: 31, village: "Seeta", phone: "+256 771 000 112", weeks: 24,
    kin: [{ n: 9021, label: "Husband", phone: "+256 781 000 221" }] },
];
const hintOf = (phone: string) => `ends ${phone.replace(/\D/g, "").slice(-3)}`;
const DAYMS = 864e5;
const ACCESS_LIFE = { MOTHER: 90 * DAYMS, KIN: 14 * DAYMS, EMERGENCY: DAYMS } as const;
const activeGrant = (db: Db, motherId: string, facilityId: string) =>
  (db.access?.grants ?? []).filter((g) => g.motherId === motherId && g.facilityId === facilityId && !g.revokedAt && g.expiresAt > clock()).sort((a, b) => b.createdAt - a.createdAt)[0];

function visitorSummary(db: Db, v: (typeof VISITORS)[number], includeSensitive: boolean): MotherSummaryWire {
  const g = activeGrant(db, uid("m", v.n), currentFacility);
  const results: MotherSummaryWire["results"] = [
    { code: "HB", value: 10.4, qualitative: null, unit: "g/dL", status: "RECORDED", at: iso(clock() - 12 * DAYMS) },
    ...(includeSensitive ? [{ code: "HIV" as const, value: null, qualitative: "NEGATIVE" as const, unit: null, status: "RECORDED" as const, at: iso(clock() - 40 * DAYMS) }] : []),
  ];
  return {
    motherId: uid("m", v.n), careId: v.careId, code: `M-${String(v.n).padStart(4, "0")}`, name: v.name, ageYears: v.age, village: v.village,
    facilityId: MUK, facilityName: "Mukono HC IV", gestationalWeeks: v.weeks, edd: new Date(clock() + (40 - v.weeks) * 7 * DAYMS).toISOString().slice(0, 10),
    bloodGroup: "O+", latestBp: { systolic: 128, diastolic: 82 }, latestHb: { value: 10.4, status: "RECORDED" }, results,
    flags: [], lastContactAt: iso(clock() - 12 * DAYMS),
    consenters: [{ role: "MOTHER", label: "Mother", phoneHint: hintOf(v.phone) }, ...v.kin.map((k) => ({ role: "KIN" as const, kinId: uid("u", k.n), label: k.label, phoneHint: hintOf(k.phone) }))],
    access: g ? { id: g.id, expiresAt: iso(g.expiresAt) } : null,
  };
}
const grantWire = (g: StoredGrant): AccessWire => ({
  id: g.id, motherId: g.motherId, facilityId: g.facilityId, facilityName: facilities.find((f) => f.id === g.facilityId)?.name ?? "Facility",
  grantedAt: iso(g.createdAt), expiresAt: iso(g.expiresAt), consentBy: g.consentBy, includeSensitive: g.includeSensitive, revokedAt: g.revokedAt ? iso(g.revokedAt) : null,
});
const visitorOf = (motherId: string) => {
  const v = VISITORS.find((x) => uid("m", x.n) === motherId);
  if (!v) throw new Error("Mother not found");
  return v;
};

export const mockWireApi: WireApi = {
  async login({ identifier, passphrase }) {
    await wait();
    const inv = load().invited?.[identifier.toUpperCase()];
    if (inv) {
      if (passphrase !== inv.pass) throw new Error("Staff ID or passphrase not recognised");
      currentUser = inv.session.user.name;
      currentFacility = inv.session.memberships[0]!.facilityId;
      mockSession = inv.session; signedLast = "staff";
      return { accessToken: `mock.${inv.session.user.staffId}.${clock()}`, session: inv.session, ...(inv.temp ? { mustChangePassphrase: true } : {}) } satisfies LoginResponse;
    }
    const staffId = ACCOUNTS[identifier.toUpperCase()] ? identifier.toUpperCase() : PHONES[identifier.replace(/\s/g, "")];
    const session = staffId ? ACCOUNTS[staffId] : undefined;
    if (!session || passphrase !== DEMO_PASSPHRASE) throw new Error("Staff ID or passphrase not recognised");
    currentUser = session.user.name;
    currentFacility = session.memberships[0]!.facilityId;
    const db = load(); log(db, "Signed in", session.user.staffId); save(db);
    const out: SessionWire = session;
    mockSession = out; signedLast = "staff";
    return { accessToken: `mock.${session.user.staffId}.${clock()}`, session: out } satisfies LoginResponse;
  },
  async listMothers() { await wait(); const db = load(); return db.mothers.map((m) => motherView(db, m)); },
  async listReferrals() { await wait(); return load().referrals.map(view); },
  async createReferral(input) {
    await wait();
    const db = load();
    const existing = db.referrals.find((r) => r.idemKey === input.idemKey);
    if (existing) return view(existing); // a retried push never creates a second referral
    // T0 is when the server accepts it, not when the clinician created it (SDD 7.1).
    const r: StoredReferral = {
      id: input.id, idemKey: input.idemKey, motherId: input.motherId, fromFacilityId: input.fromFacilityId,
      toFacilityId: input.toFacilityId, reason: input.reason, urgency: input.urgency, reportBy: input.reportBy, referenceCode: code(),
      dispatchedAt: clock(), stage: "OPEN",
      motherName: db.mothers.find((m) => m.id === input.motherId)?.name ?? "Mother", motherAge: db.mothers.find((m) => m.id === input.motherId)?.age ?? 0,
      payload: buildPayload(motherView(db, db.mothers.find((m) => m.id === input.motherId)!), input.reason, currentUser, clock()),
    };
    const chain = chainOf(db, r.toFacilityId, r.urgency === "ROUTINE" ? "ROUTINE" : "URGENT");
    r.offsets = chain.levels.map((l) => l.offsetSeconds);
    r.repeatSeconds = chain.repeatEverySeconds;
    db.referrals.unshift(r);
    log(db, "Created referral", `R-${r.referenceCode} · ${db.mothers.find((m) => m.id === r.motherId)?.name ?? ""}`, "Sent");
    event(db, r.motherId, "REFERRAL", `Referral to ${facilities.find((f) => f.id === r.toFacilityId)?.name ?? ""}`, `${r.urgency[0] + r.urgency.slice(1).toLowerCase()} · sent`);
    const mother = db.mothers.find((m) => m.id === r.motherId);
    const from = facilities.find((f) => f.id === r.fromFacilityId)?.name ?? "a facility";
    const to = facilities.find((f) => f.id === r.toFacilityId)?.name ?? "the receiving facility";
    const at = iso(clock());
    db.messages ??= [];
    const mk = (m: Omit<MessageWire, "id" | "motherId" | "at">): MessageWire =>
      ({ id: `${r.id}-${db.messages!.length}`, motherId: r.motherId, at, ...m });
    // Alerts carry only the reference code, referring facility and urgency, never clinical detail (MSG-11).
    const alert = `MamaCare: ${r.urgency.toLowerCase()} referral ${r.referenceCode} from ${from}. Open the app to acknowledge.`;
    db.messages.unshift(mk({ channel: "PUSH", to: "Receiving desk", text: alert, status: "DELIVERED" }));
    db.messages.unshift(mk({ channel: "SMS", to: "Receiving desk", text: alert, status: "DELIVERED" }));
    // Next of kin hear only that she was referred and where, and only with consent (REG-10, MSG-13).
    const consented = seedNumber(r.motherId) % 7 !== 0;
    const kinText = smsMessages.English[2]!.replaceAll("{kin}", mother?.kin ?? "Family").replaceAll("{mother}", mother?.name ?? "her").replaceAll("{facility}", to);
    db.messages.unshift(mk(consented
      ? { channel: "SMS", to: "Next of kin", text: kinText, status: "DELIVERED" }
      : { channel: "SMS", to: "Next of kin", text: kinText, status: "SUPPRESSED", reason: "No SMS consent on record for this contact" }));
    save(db);
    return view(r);
  },
  async acknowledge(id) {
    await wait();
    const db = load();
    const r = db.referrals.find((x) => x.id === id);
    if (!r) throw new Error("Referral not found");
    if (r.stage === "OPEN") { r.stage = "ACKNOWLEDGED"; r.acknowledgedAt = clock(); r.acknowledgedBy = currentUser; log(db, "Acknowledged referral", `R-${r.referenceCode}`); event(db, r.motherId, "REFERRAL", "Referral acknowledged", currentUser); save(db); }
    return view(r); // a second acknowledge is a no-op
  },
  async arrive(id) {
    await wait();
    const db = load();
    const r = db.referrals.find((x) => x.id === id);
    if (!r) throw new Error("Referral not found");
    if (r.stage === "ACKNOWLEDGED") { r.stage = "ARRIVED"; log(db, "Marked arrived", `R-${r.referenceCode}`); save(db); }
    return view(r);
  },
  async cancelReferral(id, { reason }) {
    await wait();
    const db = load();
    const r = db.referrals.find((x) => x.id === id);
    if (!r) throw new Error("Referral not found");
    if (r.stage === "ARRIVED") throw new Error("She has arrived: the receiving facility closes this referral");
    if (r.closedState === "CANCELLED") return view(r); // cancelling twice is harmless
    if (r.stage === "CLOSED") throw new Error("This referral is already closed");
    r.stage = "CLOSED"; r.closedState = "CANCELLED";
    r.closedReason = reason ? `Cancelled by the sending facility: ${reason}` : "Cancelled by the sending facility";
    log(db, "Cancelled referral", `R-${r.referenceCode}`); save(db);
    return view(r);
  },
  async amendReferral(id, { reason }) {
    await wait();
    const db = load();
    const r = db.referrals.find((x) => x.id === id);
    if (!r) throw new Error("Referral not found");
    if (r.stage === "CLOSED" || r.stage === "ARRIVED") throw new Error("This referral can no longer be edited");
    if (!reason.trim()) throw new Error("Write a reason");
    r.reason = reason.trim(); log(db, "Edited referral", `R-${r.referenceCode}`); save(db);
    return view(r);
  },
  async close(id, { outcome, result, note }) {
    await wait();
    const reason = [result, note].filter(Boolean).join(" · ") || outcome;
    const db = load();
    const r = db.referrals.find((x) => x.id === id);
    if (!r) throw new Error("Referral not found");
    r.stage = "CLOSED"; r.closedState = outcome; r.closedReason = reason; log(db, "Closed referral", `R-${r.referenceCode}`, reason); save(db);
    return view(r);
  },
  async saveVisit(motherId, req) {
    await wait();
    const db = load();
    const m = db.mothers.find((x) => x.id === motherId);
    if (!m) throw new Error("Mother not found");
    const obs = (code: string) => req.observations.find((o) => o.code === code);
    const sys = obs("BP_SYSTOLIC"), dia = obs("BP_DIASTOLIC"), hb = obs("HB"), wt = obs("WEIGHT_KG");
    m.anc += 1;
    m.lastContactAt = iso0(clock());
    if (sys?.value !== undefined && dia?.value !== undefined) m.latestBp = { systolic: sys.value, diastolic: dia.value };
    if (hb) m.latestHb = { value: hb.resultStatus === "RECORDED" ? hb.value ?? null : null, status: hb.resultStatus };
    if (wt?.value !== undefined) m.latestWeightKg = wt.value;
    // The server is the authority on flags: it re-runs the shared risk rules on the observations (RISK-9).
    const flags = evaluate({
      edd: new Date(`${m.edd}T00:00:00Z`).toISOString(), motherEstimatedAge: m.age, para: Math.max(0, m.gravida - 1),
      observations: req.observations.map((o) => ({ code: o.code, value: o.value, unit: o.unit, resultStatus: o.resultStatus, recordedAt: iso0(clock()) })),
    }, new Date(clock())).flags;
    m.risk = flags.some((f) => f.severity === "HIGH") ? "HIGH" : flags.length ? "ELEVATED" : "NONE";
    db.flags ??= [];
    for (const f of flags) {
      // One open flag per rule per mother: a repeat visit refreshes it instead of stacking duplicates.
      const dup = db.flags.find((x) => x.motherId === m.id && x.ruleCode === f.ruleCode && x.status !== "RESOLVED");
      if (dup) continue;
      db.flags.unshift({
        id: `fl-${db.flags.length + 1}-${clock()}`, motherId: m.id, motherName: m.name, ruleCode: f.ruleCode, ruleVersion: f.ruleVersion,
        kind: f.kind, severity: f.severity, title: f.message, why: f.kind === "UNRESOLVED" ? `${f.message}. It was marked "not performed" at contact ${m.anc} and no result has been recorded since.` : `${f.message}. ${JSON.stringify(f.evidence)}`,
        ruleText: RULE_TEXT[f.ruleCode] ?? `IF ${f.ruleCode} THEN flag "${f.message}".`, contextLabel: `${m.name} · ANC contact ${m.anc} · ${fmtDate(iso0(clock()))}`,
        raisedAt: iso0(clock()), status: "OPEN", evidence: f.evidence, message: f.message,
      });
      event(db, m.id, "FLAG", f.message, f.kind === "UNRESOLVED" ? "Unresolved" : f.severity);
    }
    event(db, m.id, "ANC", `ANC contact ${m.anc}`, `BP ${m.latestBp ? `${m.latestBp.systolic}/${m.latestBp.diastolic}` : "n/a"} · Hb ${m.latestHb?.status === "RECORDED" ? m.latestHb.value : "not performed"}`);
    log(db, "Recorded ANC visit", m.name, flags.length ? `${flags.length} flag(s)` : "OK");
    save(db);
    return motherView(db, m);
  },
  async communityMe() { await wait(); return cMe(comm(load()), whoAmI()); },
  async communityRooms() { await wait(); whoAmI(); return cRooms(comm(load())); },
  async communityPosts(q) { await wait(); const db = load(); const r = cPosts(comm(db), whoAmI(), q); save(db); return r; },
  async communityThread(id) { await wait(); return cThread(comm(load()), whoAmI(), id); },
  async communityCreatePost(req) { await wait(); const db = load(); const r = cCreatePost(comm(db), whoAmI(), req, clock()); save(db); return r; },
  async communityDeletePost(id) { await wait(); const db = load(); cRemove(comm(db), whoAmI(), "POST", id); save(db); },
  async communityReply(postId, req) { await wait(); const db = load(); const r = cReply(comm(db), whoAmI(), postId, req, clock()); save(db); return r; },
  async communityDeleteReply(id) { await wait(); const db = load(); cRemove(comm(db), whoAmI(), "REPLY", id); save(db); },
  async communityVotePost(id, value) { await wait(); const db = load(); const r = cVote(comm(db), whoAmI(), "POST", id, value); save(db); return r; },
  async communityVoteReply(id, value) { await wait(); const db = load(); const r = cVote(comm(db), whoAmI(), "REPLY", id, value); save(db); return r; },
  async communityReport(type, id, req) { await wait(); const db = load(); cReport(comm(db), whoAmI(), type, id, req); save(db); },
  async communityCheck(text) { await wait(); return cCheck(text); },
  async communityNotices() { await wait(); return cNotices(comm(load()), whoAmI()); },
  async communityReadNotices() { await wait(); const db = load(); cReadNotices(comm(db), whoAmI()); save(db); },
  async communityReports() { await wait(); return cReports(comm(load()), whoAmI()); },
  async communityModerate(type, id, req) { await wait(); const db = load(); const w = whoAmI(); cModerate(comm(db), w, type, id, req, clock()); log(db, `Community ${req.action.toLowerCase()}`, id); save(db); },
  async broadcastAudience(facilityId) {
    await wait();
    const db = load();
    const mine = db.mothers; // the mock holds one facility's mothers
    const withPhone = mine.filter((m) => !!m.phone);
    const dayStart = clock() - (clock() % 86_400_000);
    return {
      facilityId, facilityName: facilities.find((f) => f.id === facilityId)?.name ?? "Facility", total: mine.length, willReceive: withPhone.length, noConsent: 0, noPhone: mine.length - withPhone.length,
      sentToday: (db.broadcasts ?? []).filter((b) => b.facilityId === facilityId && b.at >= dayStart).length, dailyLimit: BROADCASTS_PER_DAY, mode: "mock" as const,
    };
  },
  async broadcast(req) {
    await wait();
    const db = load();
    const done = db.broadcasts?.find((b) => b.idemKey === req.idemKey);
    const facility = facilities.find((f) => f.id === req.facilityId)?.name ?? "the clinic";
    const text = `MamaCare (${facility}): ${req.text.trim()}`;
    if (done) return { sent: done.sent, notSent: done.notSent, text, mode: "mock" as const };
    const blocked = findBlockedSmsWord(req.text);
    if (blocked) throw new Error(`A text message cannot carry medical details. Take out "${blocked}" and try again`);
    const a = await this.broadcastAudience(req.facilityId);
    if (a.sentToday >= a.dailyLimit) throw new Error(`This facility has already sent ${a.dailyLimit} texts to everyone today. Try again tomorrow.`);
    (db.broadcasts ??= []).push({ at: clock(), facilityId: req.facilityId, idemKey: req.idemKey, sent: a.willReceive, notSent: a.total - a.willReceive, text });
    // Each mother's own copy, so it shows in her app and in her Messages tab.
    for (const m of db.mothers.filter((x) => !!x.phone)) db.messages = [{ id: uid("r", 9000 + (db.messages?.length ?? 0) + 1), motherId: m.id, at: iso(clock()), channel: "SMS", to: "Mother", text, status: "SENT" }, ...(db.messages ?? [])];
    log(db, "Texted all mothers", `${a.willReceive} mothers`); save(db);
    return { sent: a.willReceive, notSent: a.total - a.willReceive, text, mode: "mock" as const };
  },
  async messageRecipients(motherId) {
    await wait();
    const m = load().mothers.find((x) => x.id === motherId);
    if (!m) throw new Error("Mother not found");
    const hint = (p: string | null) => (p ? hintOf(p) : null);
    return [
      { role: "MOTHER" as const, label: "Mother", name: m.name, phoneHint: hint(m.phone), smsConsent: !!m.phone },
      { role: "KIN" as const, kinId: uid("u", 7000 + (seedNumber(m.id) % 1000)), label: "Husband", name: m.kin ?? "Next of kin", phoneHint: hint(kinPhone(m) ? `+${kinPhone(m)}` : null), smsConsent: !!m.kin },
    ];
  },
  async sendMessage(motherId, req) {
    await wait();
    const db = load();
    const m = db.mothers.find((x) => x.id === motherId);
    if (!m) throw new Error("Mother not found");
    const facility = facilities.find((f) => f.id === currentFacility)?.name ?? "the clinic";
    const kin = req.to === "KIN";
    const when = req.visitOn ? new Date(`${req.visitOn}T09:00:00+03:00`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" }) : "your next visit date";
    const text =
      req.template === "COME_TO_CLINIC" ? (kin ? `MamaCare: please ask your family member to come to ${facility} as soon as she can.` : `MamaCare: please come to ${facility} as soon as you can. Ask for the antenatal desk.`)
      : req.template === "CALL_CLINIC" ? (kin ? `MamaCare: please ask your family member to call ${facility} when she can.` : `MamaCare: please call ${facility} when you can.`)
      : req.template === "VISIT_REMINDER" ? (kin ? `MamaCare: your family member has a clinic visit at ${facility} on ${when}. Please help her get there.` : `MamaCare: you have a clinic visit at ${facility} on ${when}. Please come. If you cannot, please call the clinic.`)
      : `MamaCare (${facility}): ${req.text}`;
    if (/\b(anaemi|anemi|haemoglobin|hemoglobin|\bhb\b|pressure|eclampsia|sickle|hiv|syphilis|positive|risk|flag|diagnos|bleed|haemorrhage|stillbirth)/i.test(text)) {
      throw new Error("A text message cannot carry medical details. Remove words about results, conditions or risk and try again");
    }
    const msg: MessageWire = { id: uid("r", 8000 + (db.messages?.length ?? 0) + 1), motherId, at: iso(clock()), channel: "SMS", to: kin ? "Next of kin" : "Mother", text, status: "SENT" };
    db.messages = [msg, ...(db.messages ?? [])];
    log(db, "Sent a text", m.name); save(db);
    return msg;
  },
  async listMessages(motherId) { await wait(); return (load().messages ?? []).filter((m) => m.motherId === motherId); },
  async lookupMother(identifier) {
    await wait();
    const db = load();
    const q = identifier.trim().toUpperCase();
    return VISITORS.filter((v) => (v.careId === q || v.nationalId === q) && currentFacility !== MUK).map((v) => visitorSummary(db, v, false));
  },
  async requestAccess(motherId, req) {
    await wait();
    const v = visitorOf(motherId);
    if (currentFacility === MUK) throw new Error("She is registered at your facility: open her record directly");
    let phone = v.phone, who = "Mother";
    if (req.via === "KIN") {
      const k = v.kin.find((x) => uid("u", x.n) === req.kinId);
      if (!k) throw new Error("Next of kin not found");
      phone = k.phone; who = k.label;
    }
    const db = load();
    db.access ??= { challenges: {}, grants: [] };
    const challengeId = uid("r", 9000 + Object.keys(db.access.challenges).length + 1);
    const code = String(Math.floor(100000 + Math.random() * 900000));
    db.access.challenges[challengeId] = { motherId, facilityId: req.facilityId, via: req.via, kinId: req.kinId, includeSensitive: req.via === "MOTHER" && !!req.includeSensitive, code, attempts: 0, consumed: false };
    log(db, "Asked for her record", `${v.careId}`, "OK"); save(db);
    return { ok: true as const, challengeId, sentTo: `${who} (${hintOf(phone)})`, expiresInSeconds: 600, demoCode: code };
  },
  async grantAccess(motherId, { challengeId, code }) {
    await wait();
    const db = load();
    const ch = db.access?.challenges[challengeId];
    if (!ch || ch.motherId !== motherId || ch.consumed || ch.attempts >= 5) throw new Error("That code has expired. Ask for a new one");
    if (ch.code !== code) { ch.attempts += 1; save(db); throw new Error("The code is not correct"); }
    ch.consumed = true;
    const by = ch.via === "KIN" ? "KIN" : "MOTHER";
    const g: StoredGrant = { id: uid("r", 9500 + db.access!.grants.length + 1), motherId, facilityId: ch.facilityId, consentBy: by, includeSensitive: by === "MOTHER" && ch.includeSensitive, createdAt: clock(), expiresAt: clock() + ACCESS_LIFE[by], views: 0, byName: currentUser };
    db.access!.grants.push(g); log(db, "Record access granted", visitorOf(motherId).careId); save(db);
    return grantWire(g);
  },
  async emergencyAccess(motherId, { facilityId, reason }) {
    await wait();
    visitorOf(motherId);
    if (reason.trim().length < 10) throw new Error("Say what is happening (at least 10 characters)");
    const db = load();
    db.access ??= { challenges: {}, grants: [] };
    const g: StoredGrant = { id: uid("r", 9500 + db.access.grants.length + 1), motherId, facilityId, consentBy: "EMERGENCY", includeSensitive: false, createdAt: clock(), expiresAt: clock() + ACCESS_LIFE.EMERGENCY, views: 0, byName: currentUser };
    db.access.grants.push(g); log(db, "Emergency record access", visitorOf(motherId).careId); save(db);
    return grantWire(g);
  },
  async sharedRecord(motherId) {
    await wait();
    const db = load();
    const v = visitorOf(motherId);
    const g = activeGrant(db, motherId, currentFacility);
    if (!g) throw new Error("Her record has not been shared with your facility. Ask for her consent first");
    g.views += 1; g.lastViewedAt = clock(); save(db);
    const at = (d: number) => iso(clock() - d * DAYMS);
    const results = (d: number, items: [string, number | null, string | null, string | null][]) =>
      items.filter(([code]) => g.includeSensitive || (code !== "HIV" && code !== "SYPHILIS")).map(([code, value, qualitative, unit]) => ({ code: code as never, value, qualitative: qualitative as never, unit, status: "RECORDED" as const, at: at(d) }));
    return {
      access: grantWire(g),
      summary: visitorSummary(db, v, g.includeSensitive),
      episodes: [{
        id: uid("r", 9800 + v.n), status: "ACTIVE", edd: new Date(clock() + (40 - v.weeks) * 7 * DAYMS).toISOString().slice(0, 10), gravida: 2, para: 1, facilityName: "Mukono HC IV",
        riskFactors: v.n === 901 ? ["Previous caesarean"] : [],
        visits: [
          { at: at(70), type: "ANC", facilityName: "Mukono HC IV", results: results(70, [["BP_SYSTOLIC", 118, null, "mmHg"], ["BP_DIASTOLIC", 76, null, "mmHg"], ["HB", 11.2, null, "g/dL"], ["HIV", null, "NEGATIVE", null], ["SYPHILIS", null, "NEGATIVE", null]]) },
          { at: at(40), type: "ANC", facilityName: "Mukono HC IV", results: results(40, [["BP_SYSTOLIC", 124, null, "mmHg"], ["BP_DIASTOLIC", 80, null, "mmHg"], ["WEIGHT_KG", 66, null, "kg"]]) },
          { at: at(12), type: "ANC", facilityName: "Mukono HC IV", results: results(12, [["BP_SYSTOLIC", 128, null, "mmHg"], ["BP_DIASTOLIC", 82, null, "mmHg"], ["HB", 10.4, null, "g/dL"]]) },
        ],
        flags: [], delivery: null, referrals: [],
      }],
    };
  },
  async listAccess() {
    await wait();
    const db = load();
    return (db.access?.grants ?? []).filter((g) => g.facilityId === currentFacility && !g.revokedAt && g.expiresAt > clock()).map((g) => {
      const v = visitorOf(g.motherId);
      return { ...grantWire(g), motherName: v.name, careId: v.careId, homeFacilityName: "Mukono HC IV", grantedByName: g.byName, viewCount: g.views };
    });
  },
  async familyAccess() {
    await wait();
    if (!familySession) throw new Error("Not signed in");
    if (familySession.role !== "MOTHER") throw new Error("Only the mother can see who has access to her record");
    const db = load();
    return { grants: (db.access?.grants ?? []).filter((g) => g.motherId === familySession!.motherId && !g.revokedAt && g.expiresAt > clock()).map((g) => ({ ...grantWire(g), viewCount: g.views, lastViewedAt: g.lastViewedAt ? iso(g.lastViewedAt) : null })) };
  },
  async familyRevokeAccess(id) {
    await wait();
    if (!familySession || familySession.role !== "MOTHER") throw new Error("Only the mother can end access to her record");
    const db = load();
    const g = db.access?.grants.find((x) => x.id === id && x.motherId === familySession!.motherId);
    if (!g) throw new Error("Access not found");
    if (!g.revokedAt) { g.revokedAt = clock(); save(db); }
    return { ok: true as const };
  },
  async familyDemoAccounts() {
    await wait();
    const out: { phone: string; name: string; role: "MOTHER" | "KIN"; relation: string }[] = [];
    for (const m of load().mothers) {
      if (m.phone) out.push({ phone: m.phone, name: m.name, role: "MOTHER", relation: `Mother · ${m.village}` });
      const kp = kinPhone(m);
      if (kp) out.push({ phone: `+${kp}`, name: m.kin ?? "Next of kin", role: "KIN", relation: `Next of kin of ${m.name}` });
    }
    return out;
  },
  async familyRequestCode({ phone }) {
    await wait();
    const db = load();
    const d = digits(phone);
    const known = db.mothers.some((m) => (m.phone && digits(m.phone) === d) || kinPhone(m) === d);
    db.family ??= { sharing: {}, codes: {}, reports: [] };
    if (!known) return { ok: true as const }; // same answer for unknown numbers
    const code = String(Math.floor(100000 + Math.random() * 900000));
    db.family.codes[d] = code;
    save(db);
    return { ok: true as const, demoCode: code }; // a real server sends this by SMS and never returns it
  },
  async familyVerify({ phone, code }) {
    await wait();
    const db = load();
    const d = digits(phone);
    if (!db.family || db.family.codes[d] !== code) throw new Error("That code is not right. Ask for a new one.");
    delete db.family.codes[d];
    const mother = db.mothers.find((m) => m.phone && digits(m.phone) === d);
    const kin = db.mothers.find((m) => kinPhone(m) === d);
    const m = mother ?? kin!;
    signedLast = "family";
    familySession = mother
      // Seed names mix orders ("Nakato Harriet" is surname first); the demo mother greets as Harriet. A real record stores the given name.
      ? { role: "MOTHER", motherId: m.id, viewerName: m.name.split(" ")[seedNumber(m.id) === 13 ? 1 : 0]! }
      : { role: "KIN", motherId: m.id, viewerName: m.kin ?? "Family" };
    save(db);
    return { accessToken: `family.${familySession.role}.${clock()}`, role: familySession.role, viewerName: familySession.viewerName };
  },
  async familyMe() { await wait(); return familyView(load()); },
  async familySetSharing(req) {
    await wait();
    if (!familySession) throw new Error("Not signed in");
    if (familySession.role !== "MOTHER") throw new Error("Only the mother can change what is shared");
    const db = load();
    db.family ??= { sharing: {}, codes: {}, reports: [] };
    db.family.sharing[familySession.motherId] = req;
    save(db);
    return familyView(db);
  },
  async familyReport(req) {
    await wait();
    if (familySession?.role !== "MOTHER") throw new Error("Only the mother can send a check-in");
    const db = load();
    db.family ??= { sharing: {}, codes: {}, reports: [] };
    db.family.reports.push({ ...req, motherId: familySession.motherId, selfReported: true }); // never a clinician observation (MH-9)
    log(db, "Self-reported check-in", db.mothers.find((m) => m.id === familySession!.motherId)?.name ?? "Mother", req.symptoms.length ? "Symptoms reported" : "OK", "Mother (self-report)");
    save(db);
    return { ok: true as const, seekCareNow: req.symptoms.length > 0 };
  },
  async familyHelp() {
    await wait();
    if (familySession?.role !== "MOTHER") throw new Error("Only the mother can ask for help");
    const db = load();
    const m = db.mothers.find((x) => x.id === familySession!.motherId)!;
    const consented = seedNumber(m.id) % 7 !== 0;
    db.messages ??= [];
    const text = `MamaCare: ${m.name} needs help. Please call her or take her to the clinic now.`;
    db.messages.unshift({ id: `help-${clock()}`, motherId: m.id, at: iso(clock()), channel: "SMS", to: "Next of kin", text, status: consented ? "DELIVERED" : "SUPPRESSED", ...(consented ? {} : { reason: "No SMS consent on record for this contact" }) });
    log(db, "Mother asked for help", m.name, "Clinic and next of kin told", "Mother (self-report)");
    save(db);
    return { ok: true as const, told: ["Kamwokya HC III", ...(consented && m.kin ? [m.kin] : [])] };
  },
  async resetDemo() { await wait(); save(seedAdmin(seed())); return { ok: true as const }; },
  async me() { await wait(); if (!mockSession) throw new Error("Not signed in"); return mockSession; },
  async logout() { await wait(); mockSession = null; return { ok: true as const }; },
  async getReferral(id) {
    await wait();
    const r = load().referrals.find((x) => x.id === id);
    if (!r) throw new Error("Referral not found");
    return { ...view(r), payload: r.payload };
  },

  async homeSummary() {
    await wait();
    const db = load();
    const mine = db.mothers;
    const open = db.referrals.map(view).find((r) => r.fromFacilityId === currentFacility && r.nextDueAt !== null);
    const slots = ["09:30", "10:15", "11:00"];
    const todayList = mine.filter((m) => m.dueStatus !== "ON_TRACK").slice(0, 3).map((m, i) => ({
      motherId: m.id, name: m.name, label: m.dueStatus === "OVERDUE" ? "Missed visit · call" : `ANC contact ${m.anc + 1}`, time: slots[i]!,
    }));
    return {
      counts: { dueToday: mine.filter((m) => m.dueStatus === "DUE").length, overdue: mine.filter((m) => m.dueStatus === "OVERDUE").length, flagged: new Set((db.flags ?? []).filter((f) => f.status !== "RESOLVED").map((f) => f.motherId)).size },
      referralInProgress: open ? { referralId: open.id, motherName: db.mothers.find((m) => m.id === open.motherId)?.name ?? "Mother", toFacility: facilities.find((f) => f.id === open.toFacilityId)?.name ?? "", level: open.level ?? 1, acknowledged: false } : undefined,
      today: todayList,
    };
  },
  async getFlag(id) {
    await wait();
    const f = (load().flags ?? []).find((x) => x.id === id);
    if (!f) throw new Error("Flag not found");
    const { evidence: _e, message: _m, ...detail } = f;
    return detail;
  },
  async acknowledgeFlag(id) {
    await wait();
    const db = load();
    const f = (db.flags ?? []).find((x) => x.id === id);
    if (!f) throw new Error("Flag not found");
    if (f.status === "OPEN") { f.status = "ACKNOWLEDGED"; f.acknowledgedBy = currentUser; log(db, "Acknowledged flag", f.ruleCode); save(db); }
    const { evidence: _e, message: _m, ...detail } = f;
    return detail;
  },
  async recordObservation(motherId, req) {
    await wait();
    const db = load();
    const m = db.mothers.find((x) => x.id === motherId);
    if (!m) throw new Error("Mother not found");
    if (req.code === "HB") {
      m.latestHb = { value: req.value ?? null, status: "RECORDED" };
      for (const f of db.flags ?? []) if (f.motherId === m.id && f.ruleCode === "MISSING_HB") f.status = "RESOLVED"; // a recorded result resolves the unresolved flag
      event(db, m.id, "ANC", "Haemoglobin recorded", `Hb ${req.value} g/dL`);
    }
    log(db, "Recorded result", `${m.name} · ${req.code}`);
    save(db);
    return motherView(db, m);
  },
  async recordDelivery(motherId, req) {
    await wait();
    const db = load();
    const m = db.mothers.find((x) => x.id === motherId);
    if (!m) throw new Error("Mother not found");
    m.delivered = { at: req.deliveredAt, mode: req.mode };
    event(db, m.id, "DELIVERY", "Delivery recorded", `${req.mode} · ${req.babyOutcome.replace("_", " ").toLowerCase()} · ${req.place}`);
    log(db, "Recorded delivery", m.name);
    save(db);
    return motherView(db, m);
  },
  async timeline(motherId) {
    await wait();
    const db = load();
    return (db.events ?? []).filter((e) => e.motherId === motherId).map(({ motherId: _m, ...e }) => e).sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
  },

  async duplicateCheck(req) {
    await wait();
    const db = load();
    const out: DuplicateCandidateWire[] = [];
    for (const m of db.mothers) {
      let score = 0;
      if (normName(m.name) === normName(req.name)) score += 70;
      else if (normName(m.name).split(" ").some((t) => normName(req.name).split(" ").includes(t))) score += 35;
      if (m.village.toLowerCase() === req.village.trim().toLowerCase()) score += 20;
      if (req.estimatedAge && Math.abs(m.age - req.estimatedAge) <= 1) score += 10;
      if (req.phone && m.phone && m.phone.slice(-3) === req.phone.slice(-3)) score += 10;
      if (score < 60) continue;
      out.push({
        motherId: m.id, motherCode: motherCode(m.id), name: m.name, score: Math.min(score, 99), band: score >= 85 ? "STRONG" : "POSSIBLE",
        ageYears: m.age, village: m.village, phoneEnds: (m.phone ?? "---").slice(-3), lastSeenFacility: "Kamwokya HC III",
        lastSeenAt: iso(clock() - 30 * 86_400_000), edd: fmtDate(m.edd),
      });
    }
    return out.sort((a, b) => b.score - a.score);
  },
  async registerMother(req) {
    await wait();
    const db = load();
    const existing = db.mothers.find((m) => m.id === req.id);
    if (existing) return existing; // idempotent: a retried registration never creates a second mother
    const age = req.dateOfBirth ? Math.floor((clock() - Date.parse(req.dateOfBirth)) / (365.25 * 86_400_000)) : req.estimatedAge!;
    const m: MotherWire = {
      id: req.id, code: motherCode(req.id), dueStatus: "ON_TRACK", name: req.name, age, gravida: req.gravida, anc: 0, edd: req.edd ?? new Date(Date.parse(req.lmp!) + 280 * 86_400_000).toISOString().slice(0, 10), village: req.village,
      risk: req.riskFactors.length ? "ELEVATED" : "NONE", bloodGroup: req.bloodGroup ?? null,
      kin: req.nextOfKin[0]!.name, phone: req.phone ? normalizePhone(req.phone) : null, latestBp: null, latestHb: null, latestWeightKg: null, lastContactAt: null, flags: [],
    };
    db.mothers.unshift(m);
    (db.profiles ??= {})[m.id] = {
      id: m.id, name: m.name, village: m.village, phone: m.phone, languageCode: req.languageCode, bloodGroup: m.bloodGroup, dateOfBirth: req.dateOfBirth ?? null, estimatedAge: req.dateOfBirth ? null : (req.estimatedAge ?? null),
      nationalId: req.nationalId ?? null, ancCardNo: req.ancCardNo ?? null, edd: m.edd, gravida: req.gravida, parity: req.parity, smsMother: req.consent.smsMother && !!m.phone,
      nextOfKin: req.nextOfKin.map((k, i) => ({ id: uid("u", 6000 + i), name: k.name, phone: normalizePhone(k.phone), relationship: k.relationship })),
    };
    log(db, "Registered mother", `${motherCode(m.id)} · ${m.name}`, "Created");
    save(db);
    return motherView(db, m);
  },

  async motherProfile(motherId) {
    await wait();
    const db = load();
    const m = db.mothers.find((x) => x.id === motherId) ?? fail("Mother not found");
    const made = db.profiles?.[motherId];
    if (made) return { ...made, name: m.name, village: m.village, phone: m.phone, bloodGroup: m.bloodGroup, edd: m.edd, gravida: m.gravida };
    // A seeded mother: what the list row knows, plus two next of kin in the mock's usual number pattern.
    const kin = (i: number, name: string, rel: string) => ({ id: uid("u", 6000 + (seedNumber(m.id) % 1000) * 2 + i), name, phone: m.phone ? normalizePhone(m.phone.replace("700", "780")) : "+256780000000", relationship: rel });
    return { id: m.id, name: m.name, village: m.village, phone: m.phone, languageCode: "en" as const, bloodGroup: m.bloodGroup, dateOfBirth: null, estimatedAge: m.age, nationalId: null, ancCardNo: null, edd: m.edd, gravida: m.gravida, parity: Math.max(0, m.gravida - 1), smsMother: !!m.phone, nextOfKin: [kin(0, m.kin ?? "Next of kin", "Spouse"), kin(1, "Sister", "Sister")] };
  },
  async updateMother(motherId, req) {
    await wait();
    const db = load();
    const m = db.mothers.find((x) => x.id === motherId) ?? fail("Mother not found");
    const prof = await this.motherProfile(motherId);
    if (req.phone) {
      const phone = normalizePhone(req.phone);
      if (db.mothers.some((o) => o.id !== motherId && o.phone && phoneKey(o.phone) === phoneKey(phone))) throw new Error("Another mother already has this phone number. Check it is the right number.");
    }
    const age = req.dateOfBirth ? Math.floor((clock() - Date.parse(req.dateOfBirth)) / (365.25 * 86_400_000)) : req.estimatedAge ?? m.age;
    if (age < 18) throw new Error("A guardian is required when the mother is under 18 (REG-13)");
    if (req.name) m.name = req.name;
    if (req.village) m.village = req.village;
    if (req.phone !== undefined) m.phone = req.phone === null ? null : normalizePhone(req.phone);
    if (req.bloodGroup !== undefined) m.bloodGroup = req.bloodGroup;
    if (req.edd) m.edd = req.edd;
    if (req.gravida) m.gravida = req.gravida;
    m.age = age;
    const next: MotherProfileWire = { ...prof, ...Object.fromEntries(Object.entries(req).filter(([k, v]) => v !== undefined && k !== "nextOfKin")) } as MotherProfileWire;
    next.phone = m.phone; next.name = m.name; next.village = m.village;
    if (req.dateOfBirth) { next.dateOfBirth = req.dateOfBirth; next.estimatedAge = null; }
    if (req.estimatedAge !== undefined) { next.estimatedAge = req.estimatedAge; next.dateOfBirth = null; }
    next.smsMother = (req.smsMother ?? prof.smsMother) && !!m.phone;
    if (req.nextOfKin) {
      next.nextOfKin = prof.nextOfKin.map((k) => { const e = req.nextOfKin!.find((x) => x.id === k.id); return e ? { ...k, name: e.name, phone: normalizePhone(e.phone), relationship: e.relationship } : k; });
      m.kin = next.nextOfKin[0]?.name ?? m.kin;
    }
    (db.profiles ??= {})[motherId] = next;
    log(db, "Edited mother", `${motherCode(m.id)} · fields: ${Object.keys(req).join(", ")}`);
    save(db);
    return motherView(db, m);
  },

  async adminDashboard() {
    await wait();
    const db = load();
    const now = clock();
    const refs = db.referrals.map(view);
    const acked = refs.filter((r) => r.acknowledgedAt);
    const under60 = acked.filter((r) => Date.parse(r.acknowledgedAt!) - Date.parse(r.dispatchedAt) < 60_000);
    const open = refs.filter((r) => r.nextDueAt !== null);
    const fname = (id: string) => facilities.find((f) => f.id === id)?.name ?? "Facility";
    const counts = new Map<string, number>();
    for (const r of refs) counts.set(r.fromFacilityId, (counts.get(r.fromFacilityId) ?? 0) + 1);
    const unresolvedFlags = (db.flags ?? []).filter((f) => f.kind === "UNRESOLVED" && f.status !== "RESOLVED");
    const unresolved = [...new Set(unresolvedFlags.map((f) => f.motherId))];
    const invited = db.users!.filter((u) => u.status === "INVITED");
    return {
      referralsSent: { total: refs.length, today: refs.filter((r) => now - Date.parse(r.dispatchedAt) < 86_400_000).length },
      ackUnder60s: { count: under60.length, pct: acked.length ? Math.round((under60.length / acked.length) * 100) : 0 },
      openEscalating: open.filter((r) => (r.level ?? 0) >= 2 || r.cycle > 1).length,
      unresolvedHbFlags: { flags: unresolvedFlags.length, mothers: unresolved.length },
      unsentOfflineItems: { items: 0, devices: 0 },
      escalatingNow: open.map((r) => {
        const chain = chainOf(db, r.toFacilityId, r.urgency === "ROUTINE" ? "ROUTINE" : "URGENT");
        const lvl = chain.levels.find((l) => l.level === r.level);
        return {
          referralId: r.id, mother: db.mothers.find((m) => m.id === r.motherId)?.name ?? "Mother", from: fname(r.fromFacilityId),
          to: fname(r.toFacilityId), level: r.level ?? 1, levelLabel: lvl?.label ?? "Receiving desk", nextDueAt: r.nextDueAt!,
        };
      }),
      facilityActivity: [...counts].map(([facilityId, referrals]) => ({ facilityId, name: fname(facilityId), referrals })).sort((a, b) => b.referrals - a.referrals).slice(0, 5),
      needsAttention: [
        ...invited.map((u) => ({ type: "INVITED_NOT_SIGNED_IN" as const, label: `${u.name} invited, not yet signed in` })),
      ],
    };
  },
  async adminUsers() { await wait(); return load().users!; },
  async inviteUser(req) {
    await wait();
    const db = load();
    const fac = facilities.find((f) => f.id === req.facilityId);
    const u: AdminUserWire = {
      id: `u-${db.users!.length + 1}`, name: req.name, staffId: `NEW-${String(db.users!.length + 1).padStart(4, "0")}`,
      facilityId: req.facilityId, facilityName: fac?.name ?? "Facility",
      roleLabel: req.role === "CLINICAL" ? "Receiving clinician" : req.role === "ADMIN" ? "Facility administrator" : "Clinician",
      status: "INVITED", lastActiveAt: null,
    };
    db.users!.unshift(u);
    const temporaryPassphrase = tempPassphrase();
    const role = req.role as "NURSING" | "CLINICAL" | "ADMIN";
    db.invited = { ...(db.invited ?? {}), [u.staffId]: { userId: u.id, pass: temporaryPassphrase, temp: true,
      session: { user: { id: u.id, staffId: u.staffId, name: u.name }, memberships: [{ facilityId: req.facilityId, facilityName: u.facilityName, role }] } } };
    log(db, "Invited user", u.name);
    save(db);
    return { ...u, temporaryPassphrase };
  },
  async resetPassphrase(userId) {
    await wait();
    const db = load();
    const u = db.users!.find((x) => x.id === userId);
    if (!u) throw new Error("User not found");
    const base = db.invited?.[u.staffId]?.session ?? ACCOUNTS[u.staffId];
    if (!base) throw new Error("User not found");
    const temporaryPassphrase = tempPassphrase();
    db.invited = { ...(db.invited ?? {}), [u.staffId]: { session: base, userId: u.id, pass: temporaryPassphrase, temp: true } };
    u.status = "INVITED";
    log(db, "Reset passphrase", u.name);
    save(db);
    return { ok: true as const, temporaryPassphrase };
  },
  async changePassphrase({ currentPassphrase, newPassphrase }) {
    await wait();
    const db = load();
    const staffId = mockSession?.user.staffId ?? "";
    const inv = db.invited?.[staffId];
    const current = inv ? inv.pass : DEMO_PASSPHRASE;
    if (currentPassphrase !== current) throw new Error("The current passphrase is not correct");
    if (newPassphrase === currentPassphrase) throw new Error("Choose a passphrase different from the temporary one");
    if (newPassphrase.length < 8) throw new Error("Passphrase too short");
    if (inv) {
      db.invited = { ...db.invited, [staffId]: { ...inv, pass: newPassphrase, temp: false } };
      const u = db.users!.find((x) => x.staffId === staffId);
      if (u) u.status = "ACTIVE";
    }
    save(db);
    return { ok: true as const };
  },
  async getChain(facilityId, type) { await wait(); return chainOf(load(), facilityId, type); },
  async saveChain(chain) {
    await wait();
    const db = load();
    db.chains![`${chain.facilityId}:${chain.type}`] = chain;
    log(db, "Saved escalation chain", `${chain.type} · ${facilities.find((f) => f.id === chain.facilityId)?.name ?? ""}`);
    save(db);
    return chain;
  },
  async adminAudit() { await wait(); return load().audit!; },
};
