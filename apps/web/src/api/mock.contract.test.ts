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
