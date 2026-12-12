import type { MessageWire, MotherWire, ReferralWire, SessionWire } from "@mama-care/shared";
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
  stage: "OPEN" | "ACKNOWLEDGED" | "ARRIVED" | "CLOSED";
  acknowledgedAt?: number; acknowledgedBy?: string; closedReason?: string;
}
interface Db { mothers: MotherWire[]; referrals: StoredReferral[]; messages?: MessageWire[] }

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

function load(): Db {
  try {
    const raw = typeof localStorage !== "undefined" ? localStorage.getItem(KEY) : null;
    if (raw) return JSON.parse(raw) as Db;
  } catch { /* fall through to a fresh seed */ }
  const fresh = seed();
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
  const p = ladderAt(r.dispatchedAt, now);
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
    db.referrals.unshift(r);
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
    if (r.stage === "OPEN") { r.stage = "ACKNOWLEDGED"; r.acknowledgedAt = clock(); r.acknowledgedBy = actorName; save(db); }
    return view(r); // a second acknowledge is a no-op
  },
  async arrive(id) {
    await wait();
    const db = load();
    const r = db.referrals.find((x) => x.id === id);
    if (!r) throw new Error("Referral not found");
    if (r.stage === "ACKNOWLEDGED") { r.stage = "ARRIVED"; save(db); }
    return view(r);
  },
  async close(id, { reason }) {
    await wait();
    if (!reason.trim()) throw new Error("A reason is required to close a referral");
    const db = load();
    const r = db.referrals.find((x) => x.id === id);
    if (!r) throw new Error("Referral not found");
    r.stage = "CLOSED"; r.closedReason = reason; save(db);
    return view(r);
  },
  async saveVisit(motherId, { visit, flags }) {
    await wait();
    const db = load();
    const m = db.mothers.find((x) => x.id === motherId);
    if (!m) throw new Error("Mother not found");
    m.visit = visit; m.flags = flags; m.anc += 1; m.latestBp = visit.bp; m.latestHb = visit.hb;
    m.risk = flags.some((f) => f.severity === "HIGH") ? "high" : flags.length ? "medium" : "low";
    save(db);
    return m;
  },
  async listMessages(motherId) { await wait(); return (load().messages ?? []).filter((m) => m.motherId === motherId); },
  async resetDemo() { await wait(); save(seed()); },
};
