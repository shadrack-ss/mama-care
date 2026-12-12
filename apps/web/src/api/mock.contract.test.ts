import { assertContract } from "@mama-care/shared";
import { beforeEach, describe, expect, it } from "vitest";
import { uid } from "./ids";
import { mockWireApi as api, setClock, setNetwork } from "./mock";

/**
 * The frontend's expectations, executable: every response the mock gives the screens must
 * match packages/shared/src/contract.ts. The backend owner runs the same assertions on the
 * real routes, so both sides are held to one definition.
 */
const store = new Map<string, string>();
(globalThis as { localStorage?: unknown }).localStorage = {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, v),
  removeItem: (k: string) => void store.delete(k),
};

let now = Date.UTC(2026, 11, 12, 9, 0, 0);
beforeEach(async () => {
  store.clear();
  setNetwork(true);
  now = Date.UTC(2026, 11, 12, 9, 0, 0);
  setClock(() => now);
  await api.resetDemo();
  await api.login({ identifier: "NAK-001", passphrase: "mamacare-demo" });
});

const body = {
  id: uid("r", 900), idemKey: "idem-key-900", motherId: uid("m", 13), fromFacilityId: uid("f", 1),
  toFacilityId: uid("f", 2), reason: "Severe anaemia suspected", urgency: "URGENT" as const,
  createdAt: new Date(now).toISOString(),
};

/** An ANC contact: observations only. */
const contact = (over: Record<string, unknown> = {}) => ({
  id: uid("r", 940), idemKey: "idem-contact-940", clientTime: new Date(now).toISOString(),
  observations: [
    { code: "BP_SYSTOLIC" as const, value: 124, unit: "mmHg", resultStatus: "RECORDED" as const },
    { code: "BP_DIASTOLIC" as const, value: 78, unit: "mmHg", resultStatus: "RECORDED" as const },
    { code: "HB" as const, resultStatus: "NOT_PERFORMED" as const },
  ],
  ...over,
});

describe("auth and session", () => {
  it("login returns an access token and a session", async () => {
    assertContract("POST /auth/login", "request", { identifier: "KAM-001", passphrase: "mamacare-demo" });
    const r = await api.login({ identifier: "KAM-001", passphrase: "mamacare-demo" });
    assertContract("POST /auth/login", "response", r);
    expect(r.accessToken.length).toBeGreaterThan(0);
    assertContract("GET /me", "response", await api.me());
    assertContract("POST /auth/logout", "response", await api.logout());
  });
});

describe("mock server matches the wire contract", () => {
  it("mothers are database-shaped: structured observations, nullable columns, DB risk enum", async () => {
    const mothers = await api.listMothers();
    assertContract("GET /mothers", "response", mothers);
    const harriet = mothers.find((m) => m.id === body.motherId)!;
    expect(harriet.latestBp).toEqual({ systolic: 118, diastolic: 76 });
    expect(harriet.latestHb).toEqual({ value: 11.9, status: "RECORDED" });
    expect(["NONE", "ELEVATED", "HIGH"]).toContain(harriet.risk);
  });

  it("referral lifecycle with a running ladder; the server decides who acknowledged", async () => {
    assertContract("POST /referrals", "request", body);
    const created = await api.createReferral(body);
    assertContract("POST /referrals", "response", created);
    expect(created.state).toBe("DISPATCHED");

    now += 16_000;
    const escalating = (await api.listReferrals()).find((r) => r.id === body.id)!;
    assertContract("GET /referrals", "response", [escalating]);
    const detail = await api.getReferral(body.id);
    assertContract("GET /referrals/:id", "response", detail);
    // The receiving clinician gets the handover from the payload, not from the sender's mothers list.
    expect(detail.payload).toMatchObject({ payloadType: "obstetric", mother: { name: "Nakato Harriet" }, summary: body.reason, sentBy: "Dr. Okello" });
    expect(detail.payload.latestHb).toEqual({ value: 11.9, status: "RECORDED" });
    expect(detail.payload.gestationalWeeks).not.toBeNull();
    expect(escalating).toMatchObject({ state: "ESCALATING", level: 2 });

    assertContract("POST /referrals/:id/acknowledge", "request", {});
    const ack = await api.acknowledge(body.id);
    assertContract("POST /referrals/:id/acknowledge", "response", ack);
    expect(ack).toMatchObject({ state: "ACKNOWLEDGED", level: null, nextDueAt: null, acknowledgedBy: "Dr. Okello" });

    assertContract("POST /referrals/:id/arrive", "response", await api.arrive(body.id));
    const req = { outcome: "CLOSED" as const, result: "Admitted", note: "Transfusion started" };
    assertContract("POST /referrals/:id/close", "request", req);
    const closed = await api.close(body.id, req);
    assertContract("POST /referrals/:id/close", "response", closed);
    expect(closed.state).toBe("CLOSED");
  });

  it("the referral list carries name and age but never the clinical payload", async () => {
    await api.createReferral(body);
    const list = await api.listReferrals();
    assertContract("GET /referrals", "response", list);
    const row = list.find((r) => r.id === body.id)!;
    expect(row).toMatchObject({ motherName: "Nakato Harriet", motherAge: 26 });
    expect(row).not.toHaveProperty("payload");
  });

  it("a client cannot name who is acknowledging: the request body is empty", () => {
    expect(() => assertContract("POST /referrals/:id/acknowledge", "request", { actorName: "Dr. Okello" })).toThrow();
    expect(() => assertContract("POST /flags/:id/acknowledge", "request", { actorName: "Dr. Okello" })).toThrow();
  });

  it("close needs an outcome, and a result when the outcome is CLOSED", async () => {
    expect(() => assertContract("POST /referrals/:id/close", "request", { reason: "Admitted" })).toThrow();
    expect(() => assertContract("POST /referrals/:id/close", "request", { outcome: "CLOSED" })).toThrow();
    assertContract("POST /referrals/:id/close", "request", { outcome: "CLOSED_NOT_ARRIVED" });
    await api.createReferral(body);
    await api.acknowledge(body.id);
    const r = await api.close(body.id, { outcome: "CLOSED_NOT_ARRIVED", note: "Did not arrive" });
    assertContract("POST /referrals/:id/close", "response", r);
    expect(r.state).toBe("CLOSED_NOT_ARRIVED");
  });

  it("a repeated idempotency key never creates a second referral", async () => {
    await api.createReferral(body);
    await api.createReferral({ ...body, id: uid("r", 901) });
    expect((await api.listReferrals()).filter((r) => r.reason === body.reason)).toHaveLength(1);
  });

  it("a second acknowledgement is a no-op", async () => {
    await api.createReferral(body);
    const a = await api.acknowledge(body.id);
    await api.login({ identifier: "ADM-001", passphrase: "mamacare-demo" });
    const b = await api.acknowledge(body.id);
    expect(b.acknowledgedBy).toBe(a.acknowledgedBy);
  });

  it("an ANC contact is observations only; the server computes the flags", async () => {
    const req = contact();
    assertContract("POST /mothers/:id/visits", "request", req);
    const m = await api.saveVisit(body.motherId, req);
    assertContract("POST /mothers/:id/visits", "response", m);
    expect(m.latestHb).toEqual({ value: null, status: "NOT_PERFORMED" });
    expect(m.flags.some((f) => f.ruleCode === "MISSING_HB" && f.kind === "UNRESOLVED")).toBe(true);
    expect(m.lastContactAt).not.toBeNull();
  });

  it("a client-sent flags field is rejected, not ignored", () => {
    expect(() => assertContract("POST /mothers/:id/visits", "request", { ...contact(), flags: [] })).toThrow();
    expect(() => assertContract("POST /mothers/:id/visits", "request", contact({ observations: [{ code: "HB", resultStatus: "RECORDED" }] }))).toThrow();
  });

  it("the message log carries no clinical detail", async () => {
    await api.createReferral(body);
    const log = await api.listMessages(body.motherId);
    assertContract("GET /mothers/:id/messages", "response", log);
    for (const m of log.filter((x) => x.to === "Receiving desk")) expect(m.text).not.toMatch(/Nakato|Harriet|anaemia|Hb/i);
  });

  it("refuses when the network is down", async () => {
    setNetwork(false);
    await expect(api.listReferrals()).rejects.toThrow("No connection");
  });

  it("demo reset returns ok", async () => {
    assertContract("POST /admin/demo/reset", "response", await api.resetDemo());
  });
});

describe("registration and admin routes match the wire contract", () => {
  const reg = {
    id: uid("m", 777), idemKey: "idem-reg-777", facilityId: uid("f", 1), name: "Nakato Harriet", estimatedAge: 22,
    village: "Bukoto", phone: "+256700000214", languageCode: "lg" as const, lmp: "2026-06-02", edd: "2027-03-09",
    gravida: 2, parity: 1, bloodGroup: "O+", riskFactors: ["PREVIOUS_CAESAREAN" as const],
    consent: { smsMother: true, shareWithKin: true, postnatalFollowUp: false, readAloud: true, recordedBy: "Prossy A." },
    nextOfKin: [
      { name: "Sarah Nakato", phone: "+256700000088", relationship: "Sister" },
      { name: "Moses Nakato", phone: "+256700000099", relationship: "Spouse" },
    ],
    clientTime: new Date().toISOString(),
  };

  it("duplicate check finds the existing Nakato Harriet", async () => {
    const req = { name: "Nakato Harriet", village: "Kamwokya", estimatedAge: 26 };
    assertContract("POST /mothers/duplicate-check", "request", req);
    const found = await api.duplicateCheck(req);
    assertContract("POST /mothers/duplicate-check", "response", found);
    expect(found[0]).toMatchObject({ name: "Nakato Harriet", band: "STRONG" });
  });

  it("registers a mother idempotently; a new mother has no observations yet", async () => {
    assertContract("POST /mothers", "request", reg);
    const m = await api.registerMother(reg);
    assertContract("POST /mothers", "response", m);
    expect(m).toMatchObject({ latestBp: null, latestHb: null, lastContactAt: null, edd: "2027-03-09" });
    await api.registerMother(reg);
    expect((await api.listMothers()).filter((x) => x.id === reg.id)).toHaveLength(1);
  });

  it("rejects a request with one next of kin (exactly two required)", () => {
    expect(() => assertContract("POST /mothers", "request", { ...reg, nextOfKin: [reg.nextOfKin[0]] })).toThrow();
  });

  it("admin dashboard, users, devices, chain and audit", async () => {
    await api.createReferral(body);
    const dash = await api.adminDashboard();
    assertContract("GET /admin/dashboard", "response", dash);
    expect(dash.escalatingNow.some((e) => e.referralId === body.id)).toBe(true);
    assertContract("GET /admin/users", "response", await api.adminUsers());

    const devices = await api.adminDevices();
    assertContract("GET /admin/devices", "response", devices);
    const pending = devices.find((d) => d.status === "PENDING")!;
    const approved = await api.deviceAction(pending.id, "approve");
    assertContract("POST /admin/devices/:id/approve", "response", approved);
    const revoked = await api.deviceAction(approved.id, "revoke");
    assertContract("POST /admin/devices/:id/revoke", "response", revoked);
    expect(revoked.wipedAt).toBeDefined();

    const chain = await api.getChain(uid("f", 2), "URGENT");
    assertContract("GET /admin/chains/:facilityId/:type", "response", chain);
    assertContract("PUT /admin/chains/:facilityId/:type", "request", chain);
    assertContract("PUT /admin/chains/:facilityId/:type", "response", await api.saveChain(chain));

    const audit = await api.adminAudit();
    assertContract("GET /admin/audit", "response", audit);
    expect(audit.map((a) => a.action)).toEqual(expect.arrayContaining(["Created referral", "Revoked device"]));
  });

  it("every escalation level names who is notified, so the worker knows", async () => {
    const chain = await api.getChain(uid("f", 2), "URGENT");
    expect(chain.levels[0]!.userIds.length).toBeGreaterThan(0);
    const { userIds: _u, ...noRecipients } = chain.levels[0]!;
    expect(() => assertContract("PUT /admin/chains/:facilityId/:type", "request", { ...chain, levels: [noRecipients] })).toThrow();
  });

  it("a saved chain changes the ladder for new referrals only", async () => {
    const chain = await api.getChain(uid("f", 2), "URGENT");
    await api.saveChain({ ...chain, levels: chain.levels.map((l, i) => ({ ...l, offsetSeconds: i * 30 })) });
    await api.createReferral(body);
    now += 31_000;
    const r = (await api.listReferrals()).find((x) => x.id === body.id)!;
    expect(r.level).toBe(2); // second level at +30 s, not +15 s
  });
});

describe("home, flags, delivery, timeline and device routes match the wire contract", () => {
  it("home summary", async () => {
    assertContract("GET /home/summary", "response", await api.homeSummary());
  });

  it("an unresolved Hb flag is open, acknowledgeable, and resolved by recording the result", async () => {
    const m = await api.saveVisit(body.motherId, contact());
    const id = m.flags[0]!.id!;
    const detail = await api.getFlag(id);
    assertContract("GET /flags/:id", "response", detail);
    expect(detail.status).toBe("OPEN");
    expect(detail.ruleText).toContain("not performed");

    const ack = await api.acknowledgeFlag(id);
    assertContract("POST /flags/:id/acknowledge", "response", ack);
    expect(ack).toMatchObject({ status: "ACKNOWLEDGED", acknowledgedBy: "Dr. Okello" });

    const obs = { id: uid("r", 950), idemKey: "idem-obs-950", code: "HB" as const, value: 10.8, unit: "g/dL", clientTime: new Date(now).toISOString() };
    assertContract("POST /mothers/:id/observations", "request", obs);
    const after = await api.recordObservation(body.motherId, obs);
    assertContract("POST /mothers/:id/observations", "response", after);
    expect(after.flags.some((f) => f.ruleCode === "MISSING_HB")).toBe(false);
    expect(after.latestHb).toEqual({ value: 10.8, status: "RECORDED" });
  });

  it("delivery and timeline", async () => {
    const req = { id: uid("r", 960), idemKey: "idem-del-960", deliveredAt: new Date(now).toISOString(), place: "Nakasero HC IV", mode: "CAESAREAN" as const, babyWeightKg: 3.1, babyOutcome: "LIVE_BIRTH" as const, motherOutcome: "STABLE" as const, clientTime: new Date(now).toISOString() };
    assertContract("POST /mothers/:id/delivery", "request", req);
    const m = await api.recordDelivery(body.motherId, req);
    assertContract("POST /mothers/:id/delivery", "response", m);
    expect(m.delivered?.mode).toBe("CAESAREAN");
    const tl = await api.timeline(body.motherId);
    assertContract("GET /mothers/:id/timeline", "response", tl);
    expect(tl.map((t) => t.kind)).toContain("DELIVERY");
  });

  it("a phone awaiting approval is pending until an administrator approves it", async () => {
    const r = await api.login({ identifier: "NEW-001", passphrase: "mamacare-demo" });
    expect(r.session.device?.status).toBe("PENDING");
    assertContract("GET /devices/me", "response", await api.deviceMe());
    await api.deviceAction("d-32", "approve");
    expect((await api.deviceMe()).status).toBe("APPROVED");
  });
});

describe("family access (mother and next of kin) matches the wire contract", () => {
  const motherPhone = "+256 700 000 013"; // Nakato Harriet
  const kinPhone = "+256 780 000 013";
  const signIn = async (phone: string) => {
    const r = await api.familyRequestCode({ phone });
    assertContract("POST /family/request-code", "response", r);
    const v = await api.familyVerify({ phone, code: r.demoCode! });
    assertContract("POST /family/verify", "response", v);
    return v;
  };

  it("an unknown number gets the same answer but no code", async () => {
    const r = await api.familyRequestCode({ phone: "+256 700 999 999" });
    assertContract("POST /family/request-code", "response", r);
    expect(r.demoCode).toBeUndefined();
  });

  it("a wrong code is refused", async () => {
    await api.familyRequestCode({ phone: motherPhone });
    await expect(api.familyVerify({ phone: motherPhone, code: "000000" })).rejects.toThrow();
  });

  it("the mother sees her own record in plain terms", async () => {
    expect((await signIn(motherPhone)).role).toBe("MOTHER");
    await api.createReferral(body);
    const v = await api.familyMe();
    assertContract("GET /family/me", "response", v);
    expect(v.mother.name).toBe("Nakato Harriet");
    expect(v.contacts.length).toBeGreaterThan(0);
    expect(v.referral?.plainReason).toBeTruthy();
    expect(v.referral?.times?.sentAt).toBeTruthy();
    expect(v.sharing).toBeDefined();
  });

  it("a next of kin sees only what the mother shared, and never a reason, results or sharing choices", async () => {
    await api.createReferral(body);
    await signIn(motherPhone);
    await api.familySetSharing({ referral: true, facility: false, urgency: true, instructions: false, reminders: false });
    await signIn(kinPhone);
    const v = await api.familyMe();
    assertContract("GET /family/me", "response", v);
    expect(v.role).toBe("KIN");
    expect(v.contacts).toEqual([]);
    expect(v.sharing).toBeUndefined();
    expect(v.referral).toMatchObject({ urgency: "URGENT" });
    expect(v.referral).not.toHaveProperty("facility");
    expect(v.referral).not.toHaveProperty("plainReason");
    expect(v.referral).not.toHaveProperty("times");
    expect(v.messages.every((m) => m.kind === "REFERRAL")).toBe(true);
    await expect(api.familySetSharing({ referral: true, facility: true, urgency: true, instructions: true, reminders: true })).rejects.toThrow();
  });

  it("stopping sharing hides the referral from the next of kin", async () => {
    await api.createReferral(body);
    await signIn(motherPhone);
    await api.familySetSharing({ referral: false, facility: false, urgency: false, instructions: false, reminders: false });
    await signIn(kinPhone);
    expect((await api.familyMe()).referral).toBeNull();
  });

  it("a check-in is self-reported; a symptom tells her to seek care now; help alerts the clinic", async () => {
    await signIn(motherPhone);
    const req = { id: uid("r", 970), idemKey: "idem-fam-970", kind: "SYMPTOM" as const, recovery: ["Wound checked"], answers: [{ question: "Feeling sad or low?", answer: "NO" as const }], symptoms: ["Heavy bleeding"], clientTime: new Date(now).toISOString() };
    assertContract("POST /family/reports", "request", req);
    const r = await api.familyReport(req);
    assertContract("POST /family/reports", "response", r);
    expect(r.seekCareNow).toBe(true);
    const help = await api.familyHelp({ id: uid("r", 971), idemKey: "idem-help-971", clientTime: new Date(now).toISOString() });
    assertContract("POST /family/help", "response", help);
    expect(help.told).toContain("Kamwokya HC III");
    await api.login({ identifier: "ADM-001", passphrase: "mamacare-demo" });
    expect((await api.adminAudit()).some((a) => a.action === "Self-reported check-in" && a.user === "Mother (self-report)")).toBe(true);
  });
});
