import type { AdminDeviceWire, AdminUserWire, AuditEntryWire, ChainWire, DuplicateCandidateWire, MessageWire, MotherWire, ReferralWire, SessionWire } from "@mama-care/shared";
import { smsMessages } from "../data";
import { seedNumber, uid } from "./ids";
import { ladderAt } from "./ladder";
import { facilities, mothers as seedMothers } from "./seed";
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
  "ADM-001": { user: { id: "u-adm-001", staffId: "ADM-001", name: "Facility administrator" }, memberships: [
    { facilityId: KAM, facilityName: "Kamwokya HC III", role: "ADMIN" },
    { facilityId: NAK, facilityName: "Nakasero HC IV", role: "ADMIN" },
  ] },
};
const PHONES: Record<string, string> = { "+256700100001": "KAM-001", "+256700100002": "NAK-001", "+256700100009": "ADM-001" };

interface StoredReferral {
  id: string; motherId: string; fromFacilityId: string; toFacilityId: string; reason: string;
  urgency: ReferralWire["urgency"]; referenceCode: string; dispatchedAt: number; idemKey: string;
  /** Chain in force when it was accepted: running referrals keep the version they started with. */
  offsets?: number[]; repeatSeconds?: number;
  stage: "OPEN" | "ACKNOWLEDGED" | "ARRIVED" | "CLOSED";
  acknowledgedAt?: number; acknowledgedBy?: string; closedReason?: string;
}
interface Db {
  mothers: MotherWire[]; referrals: StoredReferral[]; messages?: MessageWire[];
  users?: AdminUserWire[]; devices?: AdminDeviceWire[]; chains?: Record<string, ChainWire>; audit?: AuditEntryWire[];
}

let up = true;
export function setNetwork(isUp: boolean) { up = isUp; }
let clock: () => number = () => Date.now();
export function setClock(fn: () => number) { clock = fn; }

function seed(): Db {
  const now = clock();
  const hours = (h: number) => now - h * 3600_000;
  return {
    mothers: seedMothers.map((m) => ({ ...m, risk: m.risk as MotherWire["risk"], flags: [] })),
    referrals: [
      { id: uid("r", 1), motherId: uid("m", 1), fromFacilityId: KAM, toFacilityId: NAK, reason: "Pre-eclampsia suspected", urgency: "URGENT", referenceCode: "K7M2QX", dispatchedAt: hours(5), idemKey: "seed-1", stage: "ACKNOWLEDGED", acknowledgedAt: hours(5) + 40_000, acknowledgedBy: "Dr. Okello" },
      { id: uid("r", 2), motherId: uid("m", 4), fromFacilityId: KIS, toFacilityId: MBA, reason: "Prolonged labour", urgency: "URGENT", referenceCode: "H4PW9D", dispatchedAt: hours(8), idemKey: "seed-2", stage: "ACKNOWLEDGED", acknowledgedAt: hours(8) + 25_000, acknowledgedBy: "Mbarara desk" },
      { id: uid("r", 3), motherId: uid("m", 6), fromFacilityId: KAM, toFacilityId: MUK, reason: "Previous caesarean section", urgency: "ROUTINE", referenceCode: "T3NB6R", dispatchedAt: hours(30), idemKey: "seed-3", stage: "ARRIVED", acknowledgedAt: hours(30) + 90_000, acknowledgedBy: "Mukono desk" },
      { id: uid("r", 4), motherId: uid("m", 8), fromFacilityId: KIS, toFacilityId: MBA, reason: "Severe anaemia review", urgency: "ROUTINE", referenceCode: "C8VZ5E", dispatchedAt: hours(300), idemKey: "seed-4", stage: "CLOSED", acknowledgedAt: hours(300) + 60_000, acknowledgedBy: "Mbarara desk", closedReason: "Treated and discharged" },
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
  db.devices ??= [
    { id: "d-31", code: "D-31", label: "Android · Chrome 128", userName: "Prossy A.", facilityName: "Kamwokya HC III", firstSeenAt: mins(30), lastSyncAt: null, status: "PENDING" },
    { id: "d-32", code: "D-32", label: "Android · Chrome 127", userName: "Ruth M.", facilityName: "Kisenyi HC II", firstSeenAt: mins(53), lastSyncAt: null, status: "PENDING" },
    { id: "d-21", code: "D-21", label: "Android · Chrome 126", userName: "Dr. Okello", facilityName: "Nakasero HC IV", firstSeenAt: days(10), lastSyncAt: mins(5), status: "APPROVED" },
    { id: "d-22", code: "D-22", label: "Android · Samsung Internet", userName: "Peter K.", facilityName: "Mukono HC IV", firstSeenAt: days(14), lastSyncAt: mins(60), status: "APPROVED" },
    { id: "d-23", code: "D-23", label: "Windows · Edge 131", userName: "Jane N.", facilityName: "Mbarara RRH", firstSeenAt: days(11), lastSyncAt: mins(12), status: "APPROVED" },
    { id: "d-10", code: "D-10", label: "Android · Chrome 120", userName: "Agnes L.", facilityName: "Kisenyi HC II", firstSeenAt: days(32), lastSyncAt: days(21), status: "REVOKED", wipedAt: days(10) },
  ];
  db.chains ??= {};
  db.audit ??= [];
  return db;
}

const DEFAULT_OFFSETS = [0, 15, 30, 45];
function defaultChain(facilityId: string, type: ChainWire["type"]): ChainWire {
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
      level: i + 1, label, place, channels, offsetSeconds: type === "MENTAL_HEALTH" ? i * 3600 : DEFAULT_OFFSETS[i]!,
    })),
    repeatEverySeconds: type === "MENTAL_HEALTH" ? 86_400 : 120,
    acknowledgeBySms: true, widenRecipients: true, capPerRecipient: 6,
  };
}
const chainOf = (db: Db, facilityId: string, type: ChainWire["type"]) => db.chains![`${facilityId}:${type}`] ?? defaultChain(facilityId, type);

let currentUser = "System";
function log(db: Db, action: string, record: string, result = "OK", user = currentUser) {
  db.audit ??= [];
  db.audit.unshift({ id: `a-${db.audit.length + 1}-${clock()}`, at: iso0(clock()), user, action, record, device: user === "System" ? "Server" : "Android · Chrome", result });
}
const motherCode = (id: string) => `M-${String(Number.parseInt(id.slice(-4), 16) % 10000).padStart(4, "0")}`;
const normName = (n: string) => n.toLowerCase().split(/\s+/).filter(Boolean).sort().join(" ");
const fmtDate = (d: string) => new Date(d).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });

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
    id: r.id, motherId: r.motherId, fromFacilityId: r.fromFacilityId, toFacilityId: r.toFacilityId,
    reason: r.reason, urgency: r.urgency, referenceCode: r.referenceCode, dispatchedAt: iso(r.dispatchedAt),
    acknowledgedAt: r.acknowledgedAt ? iso(r.acknowledgedAt) : undefined, acknowledgedBy: r.acknowledgedBy,
    closedReason: r.closedReason,
  };
  if (r.stage !== "OPEN") {
    const state = r.stage === "ACKNOWLEDGED" ? "ACKNOWLEDGED" : r.stage === "ARRIVED" ? "ARRIVED" : "CLOSED";
    return { ...base, state, level: null, cycle: 0, nextDueAt: null };
  }
  const now = clock();
  const p = ladderAt(r.dispatchedAt, now, r.offsets, r.repeatSeconds);
  const state = p.level > 1 || p.cycle > 1 ? "ESCALATING" : now - r.dispatchedAt < 1000 ? "DISPATCHED" : "DELIVERED";
  return { ...base, state, level: p.level, cycle: p.cycle, nextDueAt: iso(p.nextDueAt) };
}

const wait = async () => {
  await new Promise((r) => setTimeout(r, typeof localStorage === "undefined" ? 0 : 60));
  if (!up) throw new NetworkError();
};
const code = () => Array.from({ length: 6 }, () => "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"[Math.floor(Math.random() * 32)]).join("");

export const mockWireApi: WireApi = {
  async login({ identifier, passphrase }) {
    await wait();
    const staffId = ACCOUNTS[identifier.toUpperCase()] ? identifier.toUpperCase() : PHONES[identifier.replace(/\s/g, "")];
    const session = staffId ? ACCOUNTS[staffId] : undefined;
    if (!session || passphrase !== DEMO_PASSPHRASE) throw new Error("Staff ID or passphrase not recognised");
    currentUser = session.user.name;
    const db = load(); log(db, "Signed in", session.user.staffId); save(db);
    return session;
  },
  async listMothers() { await wait(); return load().mothers; },
  async listReferrals() { await wait(); return load().referrals.map(view); },
  async createReferral(input) {
    await wait();
    const db = load();
    const existing = db.referrals.find((r) => r.idemKey === input.idemKey);
    if (existing) return view(existing); // a retried push never creates a second referral
    // T0 is when the server accepts it, not when the clinician created it (SDD 7.1).
    const r: StoredReferral = {
      id: input.id, idemKey: input.idemKey, motherId: input.motherId, fromFacilityId: input.fromFacilityId,
      toFacilityId: input.toFacilityId, reason: input.reason, urgency: input.urgency, referenceCode: code(),
      dispatchedAt: clock(), stage: "OPEN",
    };
    const chain = chainOf(db, r.toFacilityId, r.urgency === "ROUTINE" ? "ROUTINE" : "URGENT");
    r.offsets = chain.levels.map((l) => l.offsetSeconds);
    r.repeatSeconds = chain.repeatEverySeconds;
    db.referrals.unshift(r);
    log(db, "Created referral", `R-${r.referenceCode} · ${db.mothers.find((m) => m.id === r.motherId)?.name ?? ""}`, "Sent");
    const mother = db.mothers.find((m) => m.id === r.motherId);
    const from = facilities.find((f) => f.id === r.fromFacilityId)?.name ?? "a facility";
    const to = facilities.find((f) => f.id === r.toFacilityId)?.name ?? "the receiving facility";
    const at = iso(clock());
    db.messages ??= [];
    const mk = (m: Omit<MessageWire, "id" | "motherId" | "at">): MessageWire =>
      ({ id: `${r.id}-${db.messages!.length}`, motherId: r.motherId, at, ...m });
    // Alerts carry only the reference code, referring facility and urgency, never clinical detail (MSG-11).
    const alert = `Mama Care: ${r.urgency.toLowerCase()} referral ${r.referenceCode} from ${from}. Open the app to acknowledge.`;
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
  async acknowledge(id, { actorName }) {
    await wait();
    const db = load();
    const r = db.referrals.find((x) => x.id === id);
    if (!r) throw new Error("Referral not found");
    if (r.stage === "OPEN") { r.stage = "ACKNOWLEDGED"; r.acknowledgedAt = clock(); r.acknowledgedBy = actorName; log(db, "Acknowledged referral", `R-${r.referenceCode}`); save(db); }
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
  async close(id, { reason }) {
    await wait();
    if (!reason.trim()) throw new Error("A reason is required to close a referral");
    const db = load();
    const r = db.referrals.find((x) => x.id === id);
    if (!r) throw new Error("Referral not found");
    r.stage = "CLOSED"; r.closedReason = reason; log(db, "Closed referral", `R-${r.referenceCode}`, reason); save(db);
    return view(r);
  },
  async saveVisit(motherId, { visit, flags }) {
    await wait();
    const db = load();
    const m = db.mothers.find((x) => x.id === motherId);
    if (!m) throw new Error("Mother not found");
    m.visit = visit; m.flags = flags; m.anc += 1; m.latestBp = visit.bp; m.latestHb = visit.hb;
    m.risk = flags.some((f) => f.severity === "HIGH") ? "high" : flags.length ? "medium" : "low";
    log(db, "Recorded ANC visit", m.name, flags.length ? `${flags.length} flag(s)` : "OK");
    save(db);
    return m;
  },
  async listMessages(motherId) { await wait(); return (load().messages ?? []).filter((m) => m.motherId === motherId); },
  async resetDemo() { await wait(); save(seedAdmin(seed())); },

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
      if (req.phone && m.phone.slice(-3) === req.phone.slice(-3)) score += 10;
      if (score < 60) continue;
      out.push({
        motherId: m.id, motherCode: motherCode(m.id), name: m.name, score: Math.min(score, 99), band: score >= 85 ? "STRONG" : "POSSIBLE",
        ageYears: m.age, village: m.village, phoneEnds: m.phone.slice(-3), lastSeenFacility: "Kamwokya HC III",
        lastSeenAt: iso(clock() - 30 * 86_400_000), edd: m.edd,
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
      id: req.id, name: req.name, age, gravida: req.gravida, anc: 0, edd: fmtDate(req.edd), village: req.village,
      risk: req.riskFactors.length ? "medium" : "low", bloodGroup: req.bloodGroup || "Unknown",
      kin: req.nextOfKin[0]!.name, phone: req.phone ?? "No phone", latestBp: "n/a", latestHb: "Not performed", flags: [],
    };
    db.mothers.unshift(m);
    log(db, "Registered mother", `${motherCode(m.id)} · ${m.name}`, "Created");
    save(db);
    return m;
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
    const unresolved = db.mothers.filter((m) => m.flags.some((f) => f.kind === "UNRESOLVED"));
    const pendingDevices = db.devices!.filter((d) => d.status === "PENDING").length;
    const invited = db.users!.filter((u) => u.status === "INVITED");
    return {
      referralsSent: { total: refs.length, today: refs.filter((r) => now - Date.parse(r.dispatchedAt) < 86_400_000).length },
      ackUnder60s: { count: under60.length, pct: acked.length ? Math.round((under60.length / acked.length) * 100) : 0 },
      openEscalating: open.filter((r) => (r.level ?? 0) >= 2 || r.cycle > 1).length,
      unresolvedHbFlags: { flags: unresolved.length, mothers: unresolved.length },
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
        ...(pendingDevices ? [{ type: "DEVICES_PENDING" as const, label: `${pendingDevices} device${pendingDevices === 1 ? "" : "s"} waiting for approval` }] : []),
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
    log(db, "Invited user", u.name);
    save(db);
    return u;
  },
  async adminDevices() { await wait(); return load().devices!; },
  async deviceAction(id, action) {
    await wait();
    const db = load();
    const d = db.devices!.find((x) => x.id === id);
    if (!d) throw new Error("Device not found");
    if (action === "approve") d.status = "APPROVED";
    else { d.status = "REVOKED"; d.wipedAt = iso(clock()); }
    log(db, action === "approve" ? "Approved device" : action === "deny" ? "Denied device" : "Revoked device", d.code);
    save(db);
    return d;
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
