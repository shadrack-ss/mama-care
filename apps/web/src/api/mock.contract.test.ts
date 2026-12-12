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
});

const body = {
  id: uid("r", 900), idemKey: "idem-key-900", motherId: uid("m", 13), fromFacilityId: uid("f", 1),
  toFacilityId: uid("f", 2), reason: "Severe anaemia suspected", urgency: "URGENT" as const,
  createdAt: new Date(now).toISOString(),
};

describe("mock server matches the wire contract", () => {
  it("login", async () => {
    assertContract("POST /auth/login", "request", { identifier: "KAM-001", passphrase: "mamacare-demo" });
    assertContract("POST /auth/login", "response", await api.login({ identifier: "KAM-001", passphrase: "mamacare-demo" }));
  });

  it("mothers and referrals lists", async () => {
    assertContract("GET /mothers", "response", await api.listMothers());
    assertContract("GET /referrals", "response", await api.listReferrals());
  });

  it("referral lifecycle with a running ladder", async () => {
    assertContract("POST /referrals", "request", body);
    const created = await api.createReferral(body);
    assertContract("POST /referrals", "response", created);
    expect(created.state).toBe("DISPATCHED");

    now += 16_000; // server time passes: level 2
    const escalating = (await api.listReferrals()).find((r) => r.id === body.id)!;
    assertContract("GET /referrals", "response", [escalating]);
    expect(escalating).toMatchObject({ state: "ESCALATING", level: 2 });

    const ack = await api.acknowledge(body.id, { actorName: "Dr. Okello" });
    assertContract("POST /referrals/:id/acknowledge", "response", ack);
    expect(ack).toMatchObject({ state: "ACKNOWLEDGED", level: null, nextDueAt: null });

    assertContract("POST /referrals/:id/arrive", "response", await api.arrive(body.id));
    assertContract("POST /referrals/:id/close", "request", { reason: "Admitted" });
    const closed = await api.close(body.id, { reason: "Admitted" });
    assertContract("POST /referrals/:id/close", "response", closed);
    expect(closed.state).toBe("CLOSED");
  });

  it("a repeated idempotency key never creates a second referral", async () => {
    await api.createReferral(body);
    await api.createReferral({ ...body, id: uid("r", 901) });
    expect((await api.listReferrals()).filter((r) => r.reason === body.reason)).toHaveLength(1);
  });

  it("a second acknowledgement is a no-op", async () => {
    await api.createReferral(body);
    const a = await api.acknowledge(body.id, { actorName: "Dr. Okello" });
    const b = await api.acknowledge(body.id, { actorName: "Someone else" });
    expect(b.acknowledgedBy).toBe(a.acknowledgedBy);
  });

  it("visit with an unresolved Hb flag, and the message log without clinical detail", async () => {
    const flags = [{ ruleCode: "MISSING_HB", ruleVersion: "0.1.0-provisional", kind: "UNRESOLVED" as const, severity: "ELEVATED" as const, evidence: { code: "HB" }, message: "Haemoglobin not recorded" }];
    const req = { visit: { bp: "120/80", weight: "62", hb: "Not performed", date: "Today" }, flags };
    assertContract("POST /mothers/:id/visits", "request", req);
    assertContract("POST /mothers/:id/visits", "response", await api.saveVisit(body.motherId, req));

    await api.createReferral(body);
    const log = await api.listMessages(body.motherId);
    assertContract("GET /mothers/:id/messages", "response", log);
    // Alerts must never carry a name or a diagnosis (MSG-11).
    for (const m of log.filter((x) => x.to === "Receiving desk")) {
      expect(m.text).not.toMatch(/Nakato|Harriet|anaemia|Hb/i);
    }
  });

  it("refuses when the network is down", async () => {
    setNetwork(false);
    await expect(api.listReferrals()).rejects.toThrow("No connection");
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

  it("registers a mother idempotently", async () => {
    assertContract("POST /mothers", "request", reg);
    const m = await api.registerMother(reg);
    assertContract("POST /mothers", "response", m);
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
  const flag = { ruleCode: "MISSING_HB", ruleVersion: "0.1.0-provisional", kind: "UNRESOLVED" as const, severity: "ELEVATED" as const, evidence: { code: "HB" }, message: "Haemoglobin not recorded" };
  const visit = { visit: { bp: "124/78", weight: "62", hb: "Not performed", date: "Today" }, flags: [flag] };

  it("home summary", async () => {
    await api.login({ identifier: "KAM-001", passphrase: "mamacare-demo" });
    assertContract("GET /home/summary", "response", await api.homeSummary());
  });

  it("an unresolved Hb flag is open, acknowledgeable, and resolved by recording the result", async () => {
    const m = await api.saveVisit(body.motherId, visit);
    assertContract("POST /mothers/:id/visits", "response", m);
    const id = m.flags[0]!.id!;
    const detail = await api.getFlag(id);
    assertContract("GET /flags/:id", "response", detail);
    expect(detail.status).toBe("OPEN");
    expect(detail.ruleText).toContain("not performed");

    const ack = await api.acknowledgeFlag(id, "Prossy A.");
    assertContract("POST /flags/:id/acknowledge", "response", ack);
    expect(ack).toMatchObject({ status: "ACKNOWLEDGED", acknowledgedBy: "Prossy A." });

    const obs = { id: uid("r", 950), idemKey: "idem-obs-950", code: "HB", value: 10.8, unit: "g/dL", clientTime: new Date(now).toISOString() };
    assertContract("POST /mothers/:id/observations", "request", obs);
    const after = await api.recordObservation(body.motherId, obs);
    assertContract("POST /mothers/:id/observations", "response", after);
    expect(after.flags.some((f) => f.ruleCode === "MISSING_HB")).toBe(false);
    expect(after.latestHb).toBe("10.8 g/dL");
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
    const s = await api.login({ identifier: "NEW-001", passphrase: "mamacare-demo" });
    expect(s.device?.status).toBe("PENDING");
    assertContract("GET /devices/me", "response", await api.deviceMe());
    await api.deviceAction("d-32", "approve");
    expect((await api.deviceMe()).status).toBe("APPROVED");
  });
});
