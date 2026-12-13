import {
  COMMUNITY_LIMITS, CONTACT_MESSAGE, DANGER_SIGNS, detectDangerSigns, findContactDetails, staffDisplayName,
  type CommunityCheckResponse, type CommunityMeWire, type CommunityNoticesWire, type CommunityPostPageWire, type CommunityPostWire,
  type CommunityReplyWire, type CommunityReportItemWire, type CommunityRoomWire, type CommunityThreadWire, type CreatePostRequest,
  type CreateReplyRequest, type ModerateRequest, type ReportRequest,
} from "@mama-care/shared";
import { seedNumber, uid } from "./ids";

/**
 * The community in the offline demo: the same rules as the real server (handles, no contact details, one vote each,
 * three reports fold a post, staff hide with a reason, in-app notices) so the UI is built and tested against them.
 * Rows keep who wrote them (`by`), but nothing returned to a screen carries it.
 */
interface Author { kind: "MOTHER" | "NURSING" | "CLINICAL" | "ADMIN"; name: string; facility?: string; by: string | null }
interface Row { id: string; author: Author; status: "VISIBLE" | "COLLAPSED" | "HIDDEN"; hiddenReason: string | null; dangerSign: boolean; score: number; at: number; deleted?: boolean; idem?: string }
export interface MPost extends Row { roomId: string; title: string; body: string; replyCount: number; answeredByStaff: boolean }
export interface MReply extends Row { postId: string; parentId: string | null; body: string }
export interface MemCommunity {
  posts: MPost[]; replies: MReply[]; votes: Record<string, -1 | 1>; reports: { target: string; type: "POST" | "REPLY"; by: string; reason: string }[];
  notices: { id: string; motherId: string; kind: "REPLY" | "STAFF_REPLY" | "HIDDEN"; postId: string; text: string; read: boolean; at: number }[];
  handles: Record<string, string>; n: number;
}
export interface Who { kind: "MOTHER" | "KIN" | "NURSING" | "CLINICAL" | "ADMIN"; key: string; motherId: string | null; name: string; facility: string | null; userId: string | null }

export const ROOMS: CommunityRoomWire[] = [
  { id: uid("c", 1), slug: "pregnancy", name: "Pregnancy questions", description: "Ask and share about the weeks of pregnancy, tests and feeling unwell.", hostRole: null, postCount: 0 },
  { id: uid("c", 2), slug: "nutrition", name: "Food and nutrition", description: "What to eat, iron and vitamins, and staying strong.", hostRole: null, postCount: 0 },
  { id: uid("c", 3), slug: "postnatal", name: "After the baby comes", description: "Breastfeeding, newborn care and recovering after birth.", hostRole: null, postCount: 0 },
  { id: uid("c", 4), slug: "clinic", name: "Clinic and visits", description: "Antenatal visits, what to bring, and how Mama Care works.", hostRole: null, postCount: 0 },
  { id: uid("c", 5), slug: "ask-a-nurse", name: "Ask a nurse", description: "Hosted by nurses and doctors. Nurse answers show first.", hostRole: "NURSING", postCount: 0 },
];

const H = 3_600_000;
export function seedCommunity(now: number): MemCommunity {
  const s: MemCommunity = { posts: [], replies: [], votes: {}, reports: [], notices: [], handles: {}, n: 100 };
  const mum = (i: number): Author => ({ kind: "MOTHER", name: `Mama-${7000 + i}`, by: null });
  const nurse: Author = { kind: "NURSING", name: "Nurse Prossy", facility: "Kamwokya HC III", by: null };
  const nurse2: Author = { kind: "NURSING", name: "Nurse Namatovu", facility: "Nakasero HC IV", by: null };
  const doctor: Author = { kind: "CLINICAL", name: "Dr. Okello", facility: "Nakasero HC IV", by: null };
  const id = () => uid("c", 1000 + ++s.n);
  const post = (room: string, author: Author, title: string, body: string, h: number, score = 0, danger = false): string => {
    const p: MPost = { id: id(), roomId: ROOMS.find((r) => r.slug === room)!.id, author, title, body, at: now - h * H, score, dangerSign: danger, status: "VISIBLE", hiddenReason: null, replyCount: 0, answeredByStaff: false };
    s.posts.push(p); return p.id;
  };
  const reply = (postId: string, author: Author, body: string, h: number, score = 0, parentId: string | null = null): string => {
    const r: MReply = { id: id(), postId, parentId, author, body, at: now - h * H, score, dangerSign: false, status: "VISIBLE", hiddenReason: null };
    s.replies.push(r);
    const p = s.posts.find((x) => x.id === postId)!; p.replyCount++; if (author.kind === "NURSING" || author.kind === "CLINICAL") p.answeredByStaff = true;
    return r.id;
  };
  const p1 = post("nutrition", mum(1), "What can I eat to raise my iron?", "My last clinic visit said I should eat more iron. I do not like liver. What else do other mothers eat that helps? I am about 20 weeks.", 30, 14);
  const r1 = reply(p1, mum(2), "Dark green leaves (nakati, dodo), beans and groundnuts every day helped me. I add a little lemon juice so the body takes the iron better.", 28, 9);
  reply(p1, mum(3), "Small fish like mukene, cooked well, are cheap and good. I eat them with posho.", 26, 6);
  reply(p1, nurse, "Good question. Beans, green leaves, groundnuts and small fish all help. Take your iron tablets with something sour and not with tea. If tablets upset your stomach, tell us at your next visit, there are other ways to take them.", 22, 18);
  reply(p1, mum(1), "Thank you all, I will try the mukene this week.", 20, 2, r1);
  const p2 = post("pregnancy", mum(4), "Feeling tired all the time in the second trimester", "I thought the tiredness would go after the first months but I still fall asleep in the afternoon. Is this normal for others?", 52, 8);
  reply(p2, mum(5), "Same for me until about week 24. Short rests helped, and sleeping on my left side.", 50, 5);
  reply(p2, nurse2, "Tiredness is very common. Rest when you can, eat regular meals and drink water. If you also feel dizzy, short of breath or look pale, please come to the clinic so we can check your blood.", 47, 11);
  const p3 = post("ask-a-nurse", mum(6), "How many antenatal visits should I attend?", "I am at 16 weeks and I have been to two visits. Someone told me I only need to come when I feel sick. Is that right?", 40, 12);
  reply(p3, nurse, "No, please keep coming even when you feel well. Many problems have no signs at first. Your nurse will give you your next date. Mama Care will remind you before each visit.", 38, 21);
  reply(p3, mum(7), "I came to every visit and it caught my low blood early. Worth it!", 36, 7);
  post("ask-a-nurse", mum(8), "Baby not moving as usual since this morning", "I am 32 weeks. The baby moved a lot yesterday but today I have hardly felt anything. Should I wait until tomorrow?", 3, 1, true);
  const p5 = post("postnatal", mum(9), "Breastfeeding in the first week: tips?", "My baby is five days old and feeding hurts a little. How did you get through the first week?", 70, 10);
  reply(p5, mum(10), "Check the baby is taking a big mouthful, not just the tip. It hurt less after day 7.", 66, 6);
  reply(p5, doctor, "Pain in the first days is common but should settle. A good latch matters most, and any nurse at your clinic can watch a feed and show you. Please come if the skin cracks or bleeds, or you have a fever.", 60, 15);
  post("clinic", mum(11), "What should I bring on my first antenatal visit?", "I am registering next week at the health centre. What do I need to carry?", 90, 5);
  const p7 = post("clinic", mum(12), "Does Mama Care send reminders to my husband too?", "I would like my husband to remember the dates but I do not want him to see everything.", 110, 9);
  reply(p7, nurse, "Yes, if you agree. In your Mama Care app you choose what he sees: visit reminders, referral updates, or nothing. You can change it at any time.", 100, 13);
  const p8 = post("pregnancy", mum(13), "Herbal mix that fixes everything", "Boil these leaves and drink three cups a day, no need for clinic or tablets. Message me on this number for the bottle.", 6, -4);
  s.posts.find((p) => p.id === p8)!.status = "COLLAPSED";
  for (const [i, reason] of (["SPAM", "MEDICAL_ADVICE", "SPAM"] as const).entries()) s.reports.push({ target: p8, type: "POST", by: `M:seed-${i}`, reason });
  return s;
}

const ago = (ms: number) => new Date(ms).toISOString();
const handleOf = (s: MemCommunity, motherId: string) => (s.handles[motherId] ??= `Mama-${1000 + (seedNumber(motherId) * 37) % 6000}`);
const author = (a: Author) => ({ kind: a.kind, name: a.name, ...(a.facility ? { facilityName: a.facility } : {}), verified: a.kind === "NURSING" || a.kind === "CLINICAL" });
const canPost = (w: Who) => w.kind === "MOTHER" || w.kind === "NURSING" || w.kind === "CLINICAL";
const canModerate = (w: Who) => w.kind === "NURSING" || w.kind === "CLINICAL" || w.kind === "ADMIN";
const mineOf = (w: Who, a: Author) => a.by !== null && a.by === w.key;
const fail = (m: string): never => { throw new Error(m); };

function postWire(s: MemCommunity, w: Who, p: MPost): CommunityPostWire {
  const mine = mineOf(w, p.author);
  const hid = p.status === "HIDDEN" && !canModerate(w) && !mine;
  return {
    id: p.id, roomId: p.roomId, title: hid ? "Hidden by a moderator" : p.title, body: hid ? "" : p.body, author: author(p.author), createdAt: ago(p.at),
    score: p.score, myVote: s.votes[`${w.key}|P|${p.id}`] ?? 0, replyCount: p.replyCount, answeredByStaff: p.answeredByStaff, dangerSign: p.dangerSign, status: p.status, mine,
    hiddenReason: p.status === "HIDDEN" && (canModerate(w) || mine) ? p.hiddenReason : null,
    ...(canModerate(w) ? { reportCount: s.reports.filter((r) => r.type === "POST" && r.target === p.id).length } : {}),
  };
}
function replyWire(s: MemCommunity, w: Who, r: MReply): CommunityReplyWire {
  const mine = mineOf(w, r.author);
  const hid = r.status === "HIDDEN" && !canModerate(w) && !mine;
  return {
    id: r.id, postId: r.postId, parentId: r.parentId, body: hid ? "" : r.body, author: author(r.author), createdAt: ago(r.at), score: r.score,
    myVote: s.votes[`${w.key}|R|${r.id}`] ?? 0, dangerSign: r.dangerSign, status: r.status, mine, hiddenReason: r.status === "HIDDEN" && (canModerate(w) || mine) ? r.hiddenReason : null,
    ...(canModerate(w) ? { reportCount: s.reports.filter((x) => x.type === "REPLY" && x.target === r.id).length } : {}),
  };
}
const live = (s: MemCommunity, id: string) => s.posts.find((p) => p.id === id && !p.deleted) ?? fail("Post not found");

export function cMe(s: MemCommunity, w: Who): CommunityMeWire {
  return { kind: w.kind, handle: w.motherId && w.kind === "MOTHER" ? handleOf(s, w.motherId) : null, canPost: canPost(w), canModerate: canModerate(w), unreadNotices: w.motherId ? s.notices.filter((n) => n.motherId === w.motherId && !n.read).length : 0 };
}
export function cRooms(s: MemCommunity): CommunityRoomWire[] {
  return ROOMS.map((r) => ({ ...r, postCount: s.posts.filter((p) => p.roomId === r.id && !p.deleted && p.status !== "HIDDEN").length }));
}
export function cPosts(s: MemCommunity, w: Who, q: { room?: string; q?: string; sort?: string; cursor?: string }): CommunityPostPageWire {
  let list = s.posts.filter((p) => !p.deleted);
  if (q.room) { const room = ROOMS.find((r) => r.slug === q.room || r.id === q.room) ?? fail("Room not found"); list = list.filter((p) => p.roomId === room.id); }
  const needle = (q.q ?? "").trim().toLowerCase();
  if (needle) list = list.filter((p) => `${p.title} ${p.body}`.toLowerCase().includes(needle));
  if (!canModerate(w)) list = list.filter((p) => p.status !== "HIDDEN" || mineOf(w, p.author));
  if (q.sort === "unanswered") list = list.filter((p) => p.replyCount === 0);
  list = [...list].sort(q.sort === "top" ? (a, b) => b.score - a.score || b.at - a.at : (a, b) => b.at - a.at);
  const skip = Math.max(0, parseInt(q.cursor ?? "0", 10) || 0);
  const page = list.slice(skip, skip + COMMUNITY_LIMITS.pageSize);
  return { items: page.map((p) => postWire(s, w, p)), nextCursor: list.length > skip + COMMUNITY_LIMITS.pageSize ? String(skip + COMMUNITY_LIMITS.pageSize) : null };
}
export function cThread(s: MemCommunity, w: Who, id: string): CommunityThreadWire {
  const p = live(s, id);
  if (p.status === "HIDDEN" && !canModerate(w) && !mineOf(w, p.author)) fail("Post not found");
  const room = ROOMS.find((r) => r.id === p.roomId)!;
  const pinned = (r: MReply) => (room.hostRole && (r.author.kind === "NURSING" || r.author.kind === "CLINICAL") ? 0 : 1);
  const replies = s.replies.filter((r) => r.postId === id && !r.deleted && (r.status !== "HIDDEN" || canModerate(w) || mineOf(w, r.author)))
    .sort((a, b) => pinned(a) - pinned(b) || b.score - a.score || a.at - b.at);
  return { post: postWire(s, w, p), replies: replies.map((r) => replyWire(s, w, r)) };
}
export function cCheck(text: string): CommunityCheckResponse {
  const codes = detectDangerSigns(text); const c = findContactDetails(text);
  return { dangerSign: codes.length > 0, labels: DANGER_SIGNS.filter((d) => codes.includes(d.code)).map((d) => d.label), blocked: c ? CONTACT_MESSAGE[c] : null };
}
function authorFor(s: MemCommunity, w: Who): Author {
  return w.kind === "MOTHER" ? { kind: "MOTHER", name: handleOf(s, w.motherId!), by: w.key } : { kind: w.kind as Author["kind"], name: w.name, facility: w.facility ?? undefined, by: w.key };
}
function guardWrite(s: MemCommunity, w: Who, text: string, now: number) {
  if (!canPost(w)) fail(w.kind === "KIN" ? "Next of kin can read the community, but only the mother writes in it" : "This account cannot write in the community");
  const c = findContactDetails(text); if (c) fail(CONTACT_MESSAGE[c]);
  const recent = [...s.posts, ...s.replies].filter((r) => r.author.by === w.key && r.at > now - H).length;
  if (recent >= COMMUNITY_LIMITS.perHour) fail("You are writing very fast. Please wait a little before posting again.");
}
export function cCreatePost(s: MemCommunity, w: Who, req: CreatePostRequest, now: number): CommunityPostWire {
  const dup = s.posts.find((p) => p.idem === req.idemKey); if (dup) return postWire(s, w, dup);
  guardWrite(s, w, `${req.title}\n${req.body}`, now);
  if (!ROOMS.some((r) => r.id === req.roomId)) fail("Room not found");
  const p: MPost = { id: uid("c", 1000 + ++s.n), roomId: req.roomId, title: req.title.trim(), body: req.body.trim(), author: authorFor(s, w), status: "VISIBLE", hiddenReason: null, dangerSign: detectDangerSigns(`${req.title} ${req.body}`).length > 0, score: 0, at: now, replyCount: 0, answeredByStaff: false, idem: req.idemKey };
  s.posts.push(p); return postWire(s, w, p);
}
export function cReply(s: MemCommunity, w: Who, postId: string, req: CreateReplyRequest, now: number): CommunityReplyWire {
  const dup = s.replies.find((r) => r.idem === req.idemKey); if (dup) return replyWire(s, w, dup);
  const p = live(s, postId); if (p.status === "HIDDEN") fail("Post not found");
  let parent: MReply | undefined;
  if (req.parentId) { parent = s.replies.find((r) => r.id === req.parentId && r.postId === postId && !r.deleted && r.status !== "HIDDEN") ?? fail("The reply you answered is gone"); if (parent.parentId) fail("Replies go one level deep. Reply to the first comment instead."); }
  guardWrite(s, w, req.body, now);
  const r: MReply = { id: uid("c", 1000 + ++s.n), postId, parentId: req.parentId ?? null, author: authorFor(s, w), body: req.body.trim(), status: "VISIBLE", hiddenReason: null, dangerSign: detectDangerSigns(req.body).length > 0, score: 0, at: now, idem: req.idemKey };
  s.replies.push(r); p.replyCount++;
  const staff = w.kind === "NURSING" || w.kind === "CLINICAL"; if (staff) p.answeredByStaff = true;
  const who = staff ? (w.kind === "CLINICAL" ? "A doctor" : "A nurse") : "Another mother";
  for (const [mid, isPost] of [[p.author.by?.slice(2), true], [parent?.author.by?.slice(2), false]] as const) {
    if (!mid || p.author.kind !== "MOTHER" && isPost || mid === w.motherId) continue;
    s.notices.push({ id: uid("c", 1000 + ++s.n), motherId: mid, kind: staff ? "STAFF_REPLY" : "REPLY", postId, text: `${who} replied ${isPost ? "to your question" : "to your comment"}: “${p.title.slice(0, 80)}”`, read: false, at: now });
  }
  return replyWire(s, w, r);
}
export function cRemove(s: MemCommunity, w: Who, type: "POST" | "REPLY", id: string) {
  if (!canPost(w)) fail("This account cannot write in the community");
  if (type === "POST") { const p = live(s, id); if (!mineOf(w, p.author)) fail("You can only delete your own post"); p.deleted = true; return; }
  const r = s.replies.find((x) => x.id === id && !x.deleted) ?? fail("Reply not found");
  if (!mineOf(w, r.author)) fail("You can only delete your own reply");
  r.deleted = true; live(s, r.postId).replyCount--;
}
export function cVote<T extends "POST" | "REPLY">(s: MemCommunity, w: Who, type: T, id: string, value: -1 | 0 | 1): T extends "POST" ? CommunityPostWire : CommunityReplyWire;
export function cVote(s: MemCommunity, w: Who, type: "POST" | "REPLY", id: string, value: -1 | 0 | 1): CommunityPostWire | CommunityReplyWire {
  if (!canPost(w)) fail("This account cannot vote in the community");
  const t: MPost | MReply = type === "POST" ? live(s, id) : (s.replies.find((x) => x.id === id && !x.deleted) ?? fail("Reply not found"));
  if (t.status === "HIDDEN") fail("Not found");
  if (mineOf(w, t.author)) fail("You cannot vote on your own words");
  const k = `${w.key}|${type === "POST" ? "P" : "R"}|${id}`; const before = s.votes[k] ?? 0;
  if (value === 0) delete s.votes[k]; else s.votes[k] = value;
  t.score += value - before;
  return type === "POST" ? postWire(s, w, t as MPost) : replyWire(s, w, t as MReply);
}
export function cReport(s: MemCommunity, w: Who, type: "POST" | "REPLY", id: string, req: ReportRequest) {
  if (!canPost(w)) fail("This account cannot report in the community");
  const t: MPost | MReply = type === "POST" ? live(s, id) : (s.replies.find((x) => x.id === id && !x.deleted) ?? fail("Reply not found"));
  if (mineOf(w, t.author)) fail("You cannot report your own words. Delete them instead.");
  if (s.reports.some((r) => r.target === id && r.by === w.key)) return;
  s.reports.push({ target: id, type, by: w.key, reason: req.reason });
  if (s.reports.filter((r) => r.target === id).length >= COMMUNITY_LIMITS.collapseAt && t.status === "VISIBLE") t.status = "COLLAPSED";
}
export function cNotices(s: MemCommunity, w: Who): CommunityNoticesWire {
  if (!w.motherId) return { unread: 0, items: [] };
  const mine = s.notices.filter((n) => n.motherId === w.motherId).sort((a, b) => b.at - a.at).slice(0, 30);
  return { unread: mine.filter((n) => !n.read).length, items: mine.map((n) => ({ id: n.id, kind: n.kind, postId: n.postId, postTitle: s.posts.find((p) => p.id === n.postId)?.title ?? "A post", text: n.text, read: n.read, at: ago(n.at) })) };
}
export function cReadNotices(s: MemCommunity, w: Who) { for (const n of s.notices) if (n.motherId === w.motherId) n.read = true; }
export function cReports(s: MemCommunity, w: Who): CommunityReportItemWire[] {
  if (!canModerate(w)) fail("Staff only");
  const by = new Map<string, MemCommunity["reports"]>();
  for (const r of s.reports) by.set(r.target, [...(by.get(r.target) ?? []), r]);
  const out: CommunityReportItemWire[] = [];
  for (const [target, g] of by) {
    const type = g[0]!.type;
    const t = type === "POST" ? s.posts.find((p) => p.id === target && !p.deleted) : s.replies.find((r) => r.id === target && !r.deleted);
    if (!t) continue;
    const postId = type === "POST" ? target : (t as MReply).postId;
    out.push({ targetType: type, targetId: target, postId, postTitle: s.posts.find((p) => p.id === postId)?.title ?? "", body: t.body, author: author(t.author), status: t.status, hiddenReason: t.hiddenReason, reportCount: g.length, reasons: [...new Set(g.map((x) => x.reason))], firstReportedAt: ago(0) });
  }
  return out.sort((a, b) => b.reportCount - a.reportCount);
}
export function cModerate(s: MemCommunity, w: Who, type: "POST" | "REPLY", id: string, req: ModerateRequest, now: number) {
  if (!canModerate(w)) fail("Staff only");
  const t: MPost | MReply = type === "POST" ? live(s, id) : (s.replies.find((x) => x.id === id && !x.deleted) ?? fail("Reply not found"));
  if (req.action === "HIDE" && !req.reason) fail("Say why it is hidden");
  t.status = req.action === "HIDE" ? "HIDDEN" : "VISIBLE"; t.hiddenReason = req.action === "HIDE" ? req.reason!.trim() : null;
  s.reports = s.reports.filter((r) => r.target !== id);
  const postId = type === "POST" ? id : (t as MReply).postId;
  const motherId = t.author.by?.startsWith("M:") ? t.author.by.slice(2) : null;
  if (req.action === "HIDE" && motherId) s.notices.push({ id: uid("c", 1000 + ++s.n), motherId, kind: "HIDDEN", postId, text: `A moderator hid your ${type === "POST" ? "post" : "comment"} on “${(s.posts.find((p) => p.id === postId)?.title ?? "").slice(0, 80)}”. Reason: ${req.reason}`, read: false, at: now });
}
export { staffDisplayName };
