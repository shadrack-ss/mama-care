import { assertContract } from "@mama-care/shared";
import { beforeEach, describe, expect, it } from "vitest";
import { mockWireApi as api, setClock, setNetwork } from "./mock";

/** The community in the offline demo obeys the same rules, and answers in the same shapes, as the real server. */
const store = new Map<string, string>();
(globalThis as { localStorage?: unknown }).localStorage = {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, v),
  removeItem: (k: string) => void store.delete(k),
};

const staff = (id: string) => api.login({ identifier: id, passphrase: "mamacare-demo" });
const mother = async (phone: string) => {
  const r = await api.familyRequestCode({ phone });
  await api.familyVerify({ phone, code: r.demoCode! });
};
/** Mothers other than Harriet who have phones in the mock's seed. */
const others = async () => (await api.familyDemoAccounts()).filter((a) => a.role === "MOTHER" && a.phone.replace(/\D/g, "") !== "256700000013").map((a) => a.phone);
let n = 0;
const key = () => `idem-community-${++n}-${Math.random().toString(16).slice(2)}`;

beforeEach(async () => {
  store.clear();
  setNetwork(true);
  setClock(() => Date.UTC(2026, 11, 13, 9, 0, 0));
  await api.resetDemo();
});

describe("community (offline demo)", () => {
  it("lists rooms and the invented conversation, with no identity in it", async () => {
    await mother("+256 700 000 013");
    const rooms = await api.communityRooms();
    assertContract("GET /community/rooms", "response", rooms);
    expect(rooms).toHaveLength(5);
    expect(rooms.find((r) => r.slug === "ask-a-nurse")!.hostRole).toBe("NURSING");
    const page = await api.communityPosts({});
    assertContract("GET /community/posts", "response", page);
    expect(page.items.length).toBeGreaterThanOrEqual(8);
    const me = await api.communityMe();
    assertContract("GET /community/me", "response", me);
    expect(me.handle).toMatch(/^Mama-\d{4}$/);
    expect(me.canPost && !me.canModerate).toBe(true);
    expect(JSON.stringify(page)).not.toMatch(/authorMotherId|motherId|\+256/);
  });

  it("a mother asks, a nurse answers with a server-side badge, and she is told in the app", async () => {
    await mother("+256 700 000 013");
    const room = (await api.communityRooms()).find((r) => r.slug === "pregnancy")!;
    const req = { idemKey: key(), roomId: room.id, title: "Heavy bleeding at 30 weeks?", body: "I have been bleeding heavily since last night." };
    assertContract("POST /community/posts", "request", req);
    const post = await api.communityCreatePost(req);
    assertContract("POST /community/posts", "response", post);
    expect(post.dangerSign).toBe(true);
    expect((await api.communityCreatePost(req)).id).toBe(post.id);

    await staff("KAM-001");
    const reply = await api.communityReply(post.id, { idemKey: key(), body: "Please go to your nearest clinic now." });
    assertContract("POST /community/posts/:id/replies", "response", reply);
    expect([reply.author.kind, reply.author.name, reply.author.verified]).toEqual(["NURSING", "Nurse Prossy", true]);

    await mother("+256 700 000 013");
    const notices = await api.communityNotices();
    assertContract("GET /community/notices", "response", notices);
    expect(notices.unread).toBe(1);
    expect(notices.items[0]!.kind).toBe("STAFF_REPLY");
    expect(notices.items[0]!.text).not.toMatch(/nearest clinic/i);
    await api.communityReadNotices();
    expect((await api.communityNotices()).unread).toBe(0);
    const t = await api.communityThread(post.id);
    assertContract("GET /community/posts/:id", "response", t);
    expect(t.post.answeredByStaff).toBe(true);
  });

  it("blocks contact details and warns about danger signs without blocking", async () => {
    await mother("+256 700 000 013");
    const room = (await api.communityRooms())[0]!;
    await expect(api.communityCreatePost({ idemKey: key(), roomId: room.id, title: "Call me", body: "My number is 0700 123 456" })).rejects.toThrow(/phone number/);
    const c = await api.communityCheck("my vision is blurred and I have a severe headache");
    assertContract("POST /community/check", "response", c);
    expect(c.dangerSign).toBe(true);
    expect(c.labels).toHaveLength(2);
    expect((await api.communityCheck("call 0700 111 222")).blocked).toMatch(/phone/);
  });

  it("next of kin can read but not write; nobody votes for themselves; one vote each", async () => {
    await mother("+256 780 000 013");
    expect((await api.communityMe()).canPost).toBe(false);
    expect((await api.communityPosts({})).items.length).toBeGreaterThan(0);
    await expect(api.communityCreatePost({ idemKey: key(), roomId: (await api.communityRooms())[0]!.id, title: "Hello", body: "Hi" })).rejects.toThrow(/only the mother/);
    await mother("+256 700 000 013");
    const room = (await api.communityRooms())[0]!;
    const mine = await api.communityCreatePost({ idemKey: key(), roomId: room.id, title: "My question", body: "How are you all?" });
    await expect(api.communityVotePost(mine.id, 1)).rejects.toThrow(/own words/);
    const other = (await api.communityPosts({})).items.find((p) => !p.mine)!;
    const up = await api.communityVotePost(other.id, 1);
    assertContract("PUT /community/posts/:id/vote", "response", up);
    expect(up.score).toBe(other.score + 1);
    expect((await api.communityVotePost(other.id, 1)).score).toBe(other.score + 1);
    expect((await api.communityVotePost(other.id, -1)).score).toBe(other.score - 1);
    expect((await api.communityVotePost(other.id, 0)).score).toBe(other.score);
  });

  it("searches, filters by room and sorts", async () => {
    await mother("+256 700 000 013");
    const found = await api.communityPosts({ q: "IRON" });
    expect(found.items.length).toBeGreaterThanOrEqual(1);
    const nut = (await api.communityRooms()).find((r) => r.slug === "nutrition")!;
    expect((await api.communityPosts({ room: "nutrition" })).items.every((p) => p.roomId === nut.id)).toBe(true);
    expect((await api.communityPosts({ sort: "unanswered" })).items.every((p) => p.replyCount === 0)).toBe(true);
    const top = (await api.communityPosts({ sort: "top" })).items.map((p) => p.score);
    expect(top).toEqual([...top].sort((a, b) => b - a));
  });

  it("three reports fold a post; staff see the queue, hide with a reason, and the author is told", async () => {
    await mother("+256 700 000 013");
    const room = (await api.communityRooms()).find((r) => r.slug === "clinic")!;
    const post = await api.communityCreatePost({ idemKey: key(), roomId: room.id, title: "Buy my tonic", body: "Cures everything." });
    const [m1, m2, m3] = await others();
    for (const phone of [m1!, m2!, m3!]) {
      await mother(phone);
      await api.communityReport("POST", post.id, { reason: "SPAM" });
      await api.communityReport("POST", post.id, { reason: "SPAM" }); // twice counts once
    }
    await mother(m1!);
    expect((await api.communityThread(post.id)).post.status).toBe("COLLAPSED");
    await expect(api.communityReports()).rejects.toThrow();

    await staff("KAM-001");
    const queue = await api.communityReports();
    assertContract("GET /community/reports", "response", queue);
    const item = queue.find((q) => q.targetId === post.id)!;
    expect(item.reportCount).toBe(3);
    await expect(api.communityModerate("POST", post.id, { action: "HIDE" })).rejects.toThrow(/why/);
    await api.communityModerate("POST", post.id, { action: "HIDE", reason: "Selling a cure" });
    expect((await api.communityReports()).some((q) => q.targetId === post.id)).toBe(false);

    await mother(m2!);
    expect((await api.communityPosts({ room: "clinic" })).items.some((p) => p.id === post.id)).toBe(false);
    await mother("+256 700 000 013");
    const own = await api.communityThread(post.id);
    expect([own.post.status, own.post.hiddenReason]).toEqual(["HIDDEN", "Selling a cure"]);
    expect((await api.communityNotices()).items.some((x) => x.kind === "HIDDEN")).toBe(true);
  });

  it("deleting is for the author only", async () => {
    await mother("+256 700 000 013");
    const room = (await api.communityRooms())[0]!;
    const p = await api.communityCreatePost({ idemKey: key(), roomId: room.id, title: "Delete me", body: "Soon gone." });
    await mother((await others())[0]!);
    await expect(api.communityDeletePost(p.id)).rejects.toThrow(/own post/);
    await mother("+256 700 000 013");
    await api.communityDeletePost(p.id);
    await expect(api.communityThread(p.id)).rejects.toThrow(/not found/i);
  });
});
