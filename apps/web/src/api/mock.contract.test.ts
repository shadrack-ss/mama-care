import { assertContract } from "@mama-care/shared";
import { beforeEach, describe, expect, it } from "vitest";
import { uid } from "./ids";
import { facilities } from "./seed";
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

  it("admin dashboard, users, chain and audit", async () => {
    await api.createReferral(body);
    const dash = await api.adminDashboard();
    assertContract("GET /admin/dashboard", "response", dash);
    expect(dash.escalatingNow.some((e) => e.referralId === body.id)).toBe(true);
    assertContract("GET /admin/users", "response", await api.adminUsers());

    const chain = await api.getChain(uid("f", 2), "URGENT");
    assertContract("GET /admin/chains/:facilityId/:type", "response", chain);
    assertContract("PUT /admin/chains/:facilityId/:type", "request", chain);
    assertContract("PUT /admin/chains/:facilityId/:type", "response", await api.saveChain(chain));

    const audit = await api.adminAudit();
    assertContract("GET /admin/audit", "response", audit);
    expect(audit.map((a) => a.action)).toEqual(expect.arrayContaining(["Created referral", "Signed in"]));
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
});

describe("family access (mother and next of kin) matches the wire contract", () => {
  it("lists every demo mother and next of kin, and each listed number can sign in", async () => {
    const list = await api.familyDemoAccounts();
    assertContract("GET /family/demo-accounts", "response", list);
    expect(list.some((a) => a.role === "MOTHER")).toBe(true);
    expect(list.some((a) => a.role === "KIN")).toBe(true);
    for (const a of list.slice(0, 6)) {
      const r = await api.familyRequestCode({ phone: a.phone });
      expect(r.demoCode, a.phone).toBeTruthy();
    }
  });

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


describe("invite, temporary passphrase and first sign-in (AUTH-11, AUTH-12)", () => {
  const login = (identifier: string, passphrase: string) => api.login({ identifier, passphrase });
  it("invites with a one-time passphrase, forces a new one on first sign-in, then lets them in", async () => {
    await login("ADM-001", "mamacare-demo");
    const kam = facilities[0]!;
    const invite = { name: "Grace Tester", phone: "+256775550999", facilityId: kam.id, role: "NURSING" as const };
    assertContract("POST /admin/users", "request", invite);
    const inv = await api.inviteUser(invite);
    assertContract("POST /admin/users", "response", inv);
    expect(inv.status).toBe("INVITED");
    expect(inv.temporaryPassphrase).toMatch(/^[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}$/);

    const first = await login(inv.staffId, inv.temporaryPassphrase);
    assertContract("POST /auth/login", "response", first);
    expect(first.mustChangePassphrase).toBe(true);
    await expect(api.changePassphrase({ currentPassphrase: inv.temporaryPassphrase, newPassphrase: inv.temporaryPassphrase })).rejects.toThrow();
    await expect(api.changePassphrase({ currentPassphrase: "WRONG-WRONG-WRNG", newPassphrase: "my-own-passphrase-7" })).rejects.toThrow();
    const set = { currentPassphrase: inv.temporaryPassphrase, newPassphrase: "my-own-passphrase-7" };
    assertContract("POST /auth/passphrase", "request", set);
    assertContract("POST /auth/passphrase", "response", await api.changePassphrase(set));

    await expect(login(inv.staffId, inv.temporaryPassphrase)).rejects.toThrow();
    expect((await login(inv.staffId, "my-own-passphrase-7")).mustChangePassphrase).toBeUndefined();

    await login("ADM-001", "mamacare-demo");
    expect((await api.adminUsers()).find((u) => u.id === inv.id)?.status).toBe("ACTIVE");
    const reset = await api.resetPassphrase(inv.id);
    assertContract("POST /admin/users/:id/reset", "response", reset);
    await expect(login(inv.staffId, "my-own-passphrase-7")).rejects.toThrow();
    expect((await login(inv.staffId, reset.temporaryPassphrase)).mustChangePassphrase).toBe(true);
  });

  it("an invite response without the temporary passphrase breaks the contract", () => {
    expect(() => assertContract("POST /admin/users", "response", { id: "x", name: "n", staffId: "KAM-009", facilityId: "f", facilityName: "F", roleLabel: "r", status: "INVITED", lastActiveAt: null })).toThrow();
  });
});


describe("edit and cancel a referral (REF-22)", () => {
  const login = (identifier: string) => api.login({ identifier, passphrase: "mamacare-demo" });
  async function newReferral() {
    const s = await login("KAM-001");
    const body = { id: uid("r", Math.floor(Math.random() * 1e6)), idemKey: `idem-${Math.random().toString(36).slice(2, 12)}`, motherId: uid("m", 13), fromFacilityId: s.session.memberships[0]!.facilityId, toFacilityId: uid("f", 2), reason: "Original reason", urgency: "URGENT" as const, createdAt: new Date().toISOString() };
    return api.createReferral(body);
  }

  it("changes the reason while the referral is open", async () => {
    const r = await newReferral();
    const edit = { reason: "Raised blood pressure, no haemoglobin" };
    assertContract("PUT /referrals/:id", "request", edit);
    const out = await api.amendReferral(r.id, edit);
    assertContract("PUT /referrals/:id", "response", out);
    expect(out.reason).toBe(edit.reason);
    expect(() => assertContract("PUT /referrals/:id", "request", { reason: "   " })).toThrow();
  });

  it("cancels it: state Cancelled, no timer, and it cannot be edited again", async () => {
    const r = await newReferral();
    const req = { reason: "She improved" };
    assertContract("POST /referrals/:id/cancel", "request", req);
    const out = await api.cancelReferral(r.id, req);
    assertContract("POST /referrals/:id/cancel", "response", out);
    expect(out.state).toBe("CANCELLED");
    expect(out.level).toBeNull();
    expect(out.nextDueAt).toBeNull();
    expect(out.closedReason).toMatch(/Cancelled by the sending facility/);
    expect((await api.cancelReferral(r.id, {})).state).toBe("CANCELLED"); // twice is harmless
    await expect(api.amendReferral(r.id, { reason: "late edit" })).rejects.toThrow();
  });

  it("refuses to cancel once she has arrived", async () => {
    const r = await newReferral();
    await login("NAK-001");
    await api.acknowledge(r.id);
    await api.arrive(r.id);
    await login("KAM-001");
    await expect(api.cancelReferral(r.id, {})).rejects.toThrow();
  });
});


describe("records from another facility (REG-9)", () => {
  const login = (identifier: string) => api.login({ identifier, passphrase: "mamacare-demo" });
  const NAK = facilities[1]!.id;

  it("finds a mother by exact ID, asks for her consent, then reads her history", async () => {
    await login("NAK-001");
    const found = await api.lookupMother("MC-7K3A-90B2");
    assertContract("POST /mothers/lookup", "response", found);
    expect(found).toHaveLength(1);
    expect(found[0]!.access).toBeNull();
    expect(found[0]!.results.some((r) => r.code === "HIV")).toBe(false);
    expect(await api.lookupMother("rose namutebi")).toHaveLength(0); // never by name
    await expect(api.sharedRecord(found[0]!.motherId)).rejects.toThrow(); // no consent, no record

    const req = { facilityId: NAK, via: "MOTHER" as const };
    assertContract("POST /mothers/:id/access/request", "request", req);
    const ask = await api.requestAccess(found[0]!.motherId, req);
    assertContract("POST /mothers/:id/access/request", "response", ask);
    await expect(api.grantAccess(found[0]!.motherId, { challengeId: ask.challengeId, code: "000000" === ask.demoCode ? "111111" : "000000" })).rejects.toThrow();
    const grant = await api.grantAccess(found[0]!.motherId, { challengeId: ask.challengeId, code: ask.demoCode! });
    assertContract("POST /mothers/:id/access/grant", "response", grant);
    expect(grant.consentBy).toBe("MOTHER");

    const shared = await api.sharedRecord(found[0]!.motherId);
    assertContract("GET /mothers/:id/shared", "response", shared);
    expect(shared.episodes[0]!.visits.length).toBeGreaterThan(1);
    expect(JSON.stringify(shared)).not.toContain('"HIV"');
    assertContract("GET /records-access", "response", await api.listAccess());
    expect((await api.lookupMother("CM90000000AB12"))[0]!.access).not.toBeNull(); // national ID works too
  });

  it("includes HIV and syphilis only with her own specific yes", async () => {
    await login("NAK-001");
    const m = (await api.lookupMother("MC-2D8F-41C6"))[0]!;
    const ask = await api.requestAccess(m.motherId, { facilityId: NAK, via: "MOTHER", includeSensitive: true });
    await api.grantAccess(m.motherId, { challengeId: ask.challengeId, code: ask.demoCode! });
    expect(JSON.stringify(await api.sharedRecord(m.motherId))).toContain('"HIV"');
  });

  it("lets a next of kin consent only with a reason, never for HIV, and in an emergency needs a reason", async () => {
    await login("NAK-001");
    const m = (await api.lookupMother("MC-7K3A-90B2"))[0]!;
    const kin = m.consenters.find((c) => c.role === "KIN")!;
    for (const bad of [{ facilityId: NAK, via: "KIN" as const }, { facilityId: NAK, via: "KIN" as const, kinId: kin.kinId, reason: "short" }, { facilityId: NAK, via: "KIN" as const, kinId: kin.kinId, reason: "She is unconscious in theatre", includeSensitive: true }]) {
      expect(() => assertContract("POST /mothers/:id/access/request", "request", bad)).toThrow();
    }
    const ok = { facilityId: NAK, via: "KIN" as const, kinId: kin.kinId, reason: "She is unconscious and cannot answer" };
    assertContract("POST /mothers/:id/access/request", "request", ok);
    const ask = await api.requestAccess(m.motherId, ok);
    expect(ask.sentTo).toMatch(/^Husband \(ends \d{3}\)$/);
    expect((await api.grantAccess(m.motherId, { challengeId: ask.challengeId, code: ask.demoCode! })).consentBy).toBe("KIN");

    expect(() => assertContract("POST /mothers/:id/access/emergency", "request", { facilityId: NAK, reason: "too short" })).toThrow();
    const em = await api.emergencyAccess(m.motherId, { facilityId: NAK, reason: "Unconscious on arrival, nobody reachable" });
    assertContract("POST /mothers/:id/access/emergency", "response", em);
    expect(em.consentBy).toBe("EMERGENCY");
    expect(Date.parse(em.expiresAt) - Date.now()).toBeLessThan(25 * 3600_000);
  });

  it("is not available for a mother at your own facility", async () => {
    await login("NAK-001");
    // Mukono HC IV staff are not in the demo accounts, so check the rule through the lookup itself: nothing is found at one's own facility.
    expect(await api.lookupMother("MC-0000-0000")).toHaveLength(0);
  });
});


describe("texting the mother and next of kin (NOT-8)", () => {
  const login = (identifier: string) => api.login({ identifier, passphrase: "mamacare-demo" });
  const mother = uid("m", 13);

  it("lists who can be texted and sends an approved wording", async () => {
    await login("KAM-001");
    const who = await api.messageRecipients(mother);
    assertContract("GET /mothers/:id/recipients", "response", who);
    expect(who[0]!.role).toBe("MOTHER");
    const kin = who.find((r) => r.role === "KIN")!;

    const ask = { idemKey: "idem-text-0001", to: "MOTHER" as const, template: "VISIT_REMINDER" as const };
    assertContract("POST /mothers/:id/messages", "request", ask);
    const sent = await api.sendMessage(mother, ask);
    assertContract("POST /mothers/:id/messages", "response", sent);
    expect(sent.to).toBe("Mother");
    expect(sent.text).toMatch(/clinic visit at Kamwokya HC III/);

    const toKin = { idemKey: "idem-text-0002", to: "KIN" as const, kinId: kin.kinId, template: "COME_TO_CLINIC" as const };
    assertContract("POST /mothers/:id/messages", "request", toKin);
    expect((await api.sendMessage(mother, toKin)).text).toMatch(/ask your family member to come to Kamwokya HC III/);
    expect((await api.listMessages(mother)).length).toBeGreaterThanOrEqual(2);
  });

  it("refuses medical words and malformed requests", async () => {
    await login("KAM-001");
    await expect(api.sendMessage(mother, { idemKey: "idem-text-0003", to: "MOTHER", template: "CUSTOM", text: "Your HIV result is ready" })).rejects.toThrow(/medical details/);
    await expect(api.sendMessage(mother, { idemKey: "idem-text-0004", to: "MOTHER", template: "CUSTOM", text: "Your blood pressure is high" })).rejects.toThrow(/medical details/);
    const ok = await api.sendMessage(mother, { idemKey: "idem-text-0005", to: "MOTHER", template: "CUSTOM", text: "Please bring your clinic card" });
    expect(ok.text).toBe("MamaCare (Kamwokya HC III): Please bring your clinic card");
    for (const bad of [{ to: "KIN", template: "CALL_CLINIC" }, { to: "MOTHER", template: "CUSTOM" }, { to: "MOTHER", template: "CALL_CLINIC", text: "x" }, { to: "MOTHER", template: "CUSTOM", text: "x".repeat(141) }]) {
      expect(() => assertContract("POST /mothers/:id/messages", "request", { idemKey: "idem-text-0006", ...bad }), JSON.stringify(bad)).toThrow();
    }
  });
});

describe("editing a mother (REG-13)", () => {
  it("lists her editable fields and saves changes, one way for phones", async () => {
    const id = uid("m", 13);
    await api.login({ identifier: "KAM-001", passphrase: "mamacare-demo" });
    const prof = await api.motherProfile(id);
    assertContract("GET /mothers/:id/profile", "response", prof);
    expect(prof.nextOfKin).toHaveLength(2);
    const ask = { village: "Kisenyi", phone: "0771 009 200", gravida: 3, smsMother: true, nextOfKin: [{ ...prof.nextOfKin[0]!, phone: "0781 009 201", name: "Partner New" }] };
    assertContract("PUT /mothers/:id", "request", ask);
    const m = await api.updateMother(id, ask);
    assertContract("PUT /mothers/:id", "response", m);
    expect([m.village, m.phone, m.gravida]).toEqual(["Kisenyi", "+256771009200", 3]);
    const after = await api.motherProfile(id);
    expect(after.nextOfKin[0]).toMatchObject({ name: "Partner New", phone: "+256781009201" });
    expect(after.smsMother).toBe(true);
  });

  it("refuses another mother's number and bad requests", async () => {
    await api.login({ identifier: "KAM-001", passphrase: "mamacare-demo" });
    const [a, b] = [uid("m", 13), uid("m", 3)];
    const theirs = (await api.motherProfile(b)).phone;
    if (theirs) await expect(api.updateMother(a, { phone: theirs.replace("+256", "0") })).rejects.toThrow(/Another mother/);
    for (const bad of [{}, { dateOfBirth: "2000-01-01", estimatedAge: 20 }, { careId: "MC-AAAA-BBBB" }, { phone: "123" }]) {
      expect(() => assertContract("PUT /mothers/:id", "request", bad), JSON.stringify(bad)).toThrow();
    }
  });
});

describe("texting every mother (NOT-14)", () => {
  it("shows who it reaches, sends once, refuses medical words and stops at three a day", async () => {
    await api.login({ identifier: "KAM-001", passphrase: "mamacare-demo" });
    const fid = uid("f", 1);
    const aud = await api.broadcastAudience(fid);
    assertContract("GET /messages/audience", "response", aud);
    expect(aud.willReceive).toBeGreaterThan(0);
    const ask = { idemKey: "idem-broadcast-1", facilityId: fid, text: "Antenatal clinic is open this Tuesday." };
    assertContract("POST /messages/broadcast", "request", ask);
    const r = await api.broadcast(ask);
    assertContract("POST /messages/broadcast", "response", r);
    expect(r.sent).toBe(aud.willReceive);
    expect(r.text).toBe("MamaCare (Kamwokya HC III): Antenatal clinic is open this Tuesday.");
    expect((await api.broadcast(ask)).sent).toBe(r.sent); // a replay
    expect((await api.broadcastAudience(fid)).sentToday).toBe(1);
    await expect(api.broadcast({ ...ask, idemKey: "idem-broadcast-2", text: "Your haemoglobin is low" })).rejects.toThrow(/haemoglobin/);
    await api.broadcast({ ...ask, idemKey: "idem-broadcast-3", text: "Two" });
    await api.broadcast({ ...ask, idemKey: "idem-broadcast-4", text: "Three" });
    await expect(api.broadcast({ ...ask, idemKey: "idem-broadcast-5", text: "Four" })).rejects.toThrow(/already sent 3/);
    expect(() => assertContract("POST /messages/broadcast", "request", { ...ask, text: "x".repeat(141) })).toThrow();
  });
});

describe("clinic texts show in the mother's app (MSG-12)", () => {
  it("a nurse's text and a text to everyone appear in her messages, newest first; next of kin do not see them", async () => {
    await api.login({ identifier: "KAM-001", passphrase: "mamacare-demo" });
    const id = uid("m", 13);
    const sent = await api.sendMessage(id, { idemKey: "idem-app-0001", to: "MOTHER", template: "COME_TO_CLINIC" });
    await api.broadcast({ idemKey: "idem-app-0002", facilityId: uid("f", 1), text: "Clinic opens at 8 on Tuesday." });
    const code = async (phone: string) => { const r = await api.familyRequestCode({ phone }); await api.familyVerify({ phone, code: r.demoCode! }); };
    await code("+256 700 000 013");
    const v = await api.familyMe();
    assertContract("GET /family/me", "response", v);
    const clinic = v.messages.filter((m) => m.kind === "CLINIC");
    expect(clinic.map((m) => m.text)).toContain(sent.text);
    expect(clinic.some((m) => /Tuesday/.test(m.text))).toBe(true);
    expect(clinic.find((m) => m.text === sent.text)!.urgent).toBe(true);
    await code("+256 780 000 013");
    expect((await api.familyMe()).messages.some((m) => m.kind === "CLINIC")).toBe(false);
  });
});

describe("a visit opens to everything measured (APP-6)", () => {
  it("lists plain-language details for each visit, never HIV or syphilis", async () => {
    const r = await api.familyRequestCode({ phone: "+256 700 000 013" });
    await api.familyVerify({ phone: "+256 700 000 013", code: r.demoCode! });
    const v = await api.familyMe();
    assertContract("GET /family/me", "response", v);
    expect(v.contacts.length).toBeGreaterThan(0);
    for (const c of v.contacts) {
      expect(c.details!.map((d) => d.label)).toEqual(expect.arrayContaining(["Blood pressure", "Weight", "Blood count (haemoglobin)"]));
      expect(JSON.stringify(c)).not.toMatch(/hiv|syphilis|positive/i);
    }
  });
});
