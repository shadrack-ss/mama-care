import { ConflictException, ForbiddenException, HttpException, Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  COMMUNITY_LIMITS, CONTACT_MESSAGE, DANGER_SIGNS, detectDangerSigns, findContactDetails, staffDisplayName,
  type CommunityAuthorWire, type CommunityCheckResponse, type CommunityMeWire, type CommunityNoticesWire, type CommunityPostPageWire,
  type CommunityPostWire, type CommunityReplyWire, type CommunityReportItemWire, type CommunityRoomWire, type CommunityThreadWire,
  type CreatePostRequest, type CreateReplyRequest, type ModerateRequest, type ReportRequest,
} from '@mama-care/shared';
import { uuidv7 } from 'uuidv7';
import type { Caller } from '../auth/current-user';
import { AuditService } from '../audit/audit.service';
import { PrismaService } from '../prisma/prisma.service';

type Kind = 'MOTHER' | 'KIN' | 'NURSING' | 'CLINICAL' | 'ADMIN';
type TargetType = 'POST' | 'REPLY';

/** Who is calling, reduced to what the community needs. Built on the server from the token's person, never from the request body. */
interface Actor {
  kind: Kind;
  /** M:<motherId> or U:<userId>: the voter and reporter identity. */
  key: string;
  motherId: string | null;
  userId: string | null;
  facilityId: string | null;
  facilityName: string | null;
  /** The staff name as others see it ("Nurse Prossy"). Mothers get their handle instead. */
  staffName: string | null;
  canPost: boolean;
  canModerate: boolean;
  verified: boolean;
}

const STAFF_KINDS: Kind[] = ['NURSING', 'CLINICAL'];

@Injectable()
export class CommunityService {
  constructor(private readonly prisma: PrismaService, private readonly audit: AuditService) {}

  /* ------------------------------------------------------------------ who is calling */

  async actor(caller: Caller): Promise<Actor> {
    if (caller.family) {
      const f = caller.family;
      return {
        kind: f.role, key: `M:${f.motherId}`, motherId: f.motherId, userId: null, facilityId: null, facilityName: null, staffName: null,
        // Her family may read the community; only she writes in it.
        canPost: f.role === 'MOTHER', canModerate: false, verified: false,
      };
    }
    const u = caller.user!;
    const kind: Kind = u.memberships.some((m) => m.role === 'CLINICAL') ? 'CLINICAL' : u.memberships.some((m) => m.role === 'NURSING') ? 'NURSING' : 'ADMIN';
    const at = u.memberships.find((m) => m.role === kind) ?? u.memberships[0]!;
    return {
      kind, key: `U:${u.id}`, motherId: null, userId: u.id, facilityId: at.facilityId, facilityName: at.facilityName,
      staffName: staffDisplayName(kind, u.name),
      // An administrator keeps the place tidy; the badge is for people who can answer clinical questions.
      canPost: kind !== 'ADMIN', canModerate: true, verified: STAFF_KINDS.includes(kind),
    };
  }

  /** Her public name. Made on first use, random, never from her name, phone or ID. */
  private async handleFor(motherId: string): Promise<string> {
    const have = await this.prisma.communityProfile.findUnique({ where: { motherId } });
    if (have) return have.handle;
    for (let i = 0; i < 40; i++) {
      const handle = `Mama-${1000 + Math.floor(Math.random() * 6000)}`; // 7xxx-9xxx is for the demo's invented posters
      try {
        const row = await this.prisma.communityProfile.create({ data: { motherId, handle } });
        return row.handle;
      } catch (e) {
        if (!(e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002')) throw e;
        const raced = await this.prisma.communityProfile.findUnique({ where: { motherId } });
        if (raced) return raced.handle; // two requests made her handle at once
      }
    }
    throw new HttpException('Could not make a handle, try again', 503);
  }

  private authorOf(a: Actor, handle: string | null) {
    return a.motherId
      ? { authorKind: 'MOTHER', authorMotherId: a.motherId, authorUserId: null, authorName: handle!, authorFacility: null, facilityId: null }
      : { authorKind: a.kind as string, authorMotherId: null, authorUserId: a.userId, authorName: a.staffName!, authorFacility: a.facilityName, facilityId: a.facilityId };
  }

  async me(caller: Caller): Promise<CommunityMeWire> {
    const a = await this.actor(caller);
    const handle = a.kind === 'MOTHER' ? await this.handleFor(a.motherId!) : null;
    const unread = a.motherId ? await this.prisma.communityNotice.count({ where: { motherId: a.motherId, read: false } }) : 0;
    return { kind: a.kind, handle, canPost: a.canPost, canModerate: a.canModerate, unreadNotices: unread };
  }

  /* ------------------------------------------------------------------ mapping (never an id of a person) */

  private authorWire(r: { authorKind: string; authorName: string; authorFacility: string | null }): CommunityAuthorWire {
    const kind = r.authorKind as CommunityAuthorWire['kind'];
    return { kind, name: r.authorName, ...(r.authorFacility ? { facilityName: r.authorFacility } : {}), verified: kind === 'NURSING' || kind === 'CLINICAL' };
  }

  private async myVotes(a: Actor, type: TargetType, ids: string[]): Promise<Map<string, -1 | 0 | 1>> {
    if (ids.length === 0) return new Map();
    const rows = await this.prisma.communityVote.findMany({ where: { voterKey: a.key, targetType: type, targetId: { in: ids } } });
    return new Map(rows.map((v) => [v.targetId, v.value as -1 | 1]));
  }

  private async openReports(type: TargetType, ids: string[]): Promise<Map<string, number>> {
    if (ids.length === 0) return new Map();
    const g = await this.prisma.communityReport.groupBy({ by: ['targetId'], where: { targetType: type, targetId: { in: ids }, status: 'OPEN' }, _count: { _all: true } });
    return new Map(g.map((x) => [x.targetId, x._count._all]));
  }

  private mineP(a: Actor, r: { authorMotherId: string | null; authorUserId: string | null }) {
    return (a.motherId !== null && r.authorMotherId === a.motherId) || (a.userId !== null && r.authorUserId === a.userId);
  }

  private postWire(a: Actor, r: Prisma.CommunityPostGetPayload<object>, vote: -1 | 0 | 1, reports?: number): CommunityPostWire {
    const mine = this.mineP(a, r);
    const hiddenFromMe = r.status === 'HIDDEN' && !a.canModerate && !mine;
    return {
      id: r.id, roomId: r.roomId,
      title: hiddenFromMe ? 'Hidden by a moderator' : r.title,
      body: hiddenFromMe ? '' : r.body,
      author: this.authorWire(r), createdAt: r.createdAt.toISOString(), score: r.score, myVote: vote, replyCount: r.replyCount,
      answeredByStaff: r.answeredByStaff, dangerSign: r.dangerSign, status: r.status as CommunityPostWire['status'], mine,
      hiddenReason: r.status === 'HIDDEN' && (a.canModerate || mine) ? r.hiddenReason : null,
      ...(a.canModerate ? { reportCount: reports ?? 0 } : {}),
    };
  }

  private replyWire(a: Actor, r: Prisma.CommunityReplyGetPayload<object>, vote: -1 | 0 | 1, reports?: number): CommunityReplyWire {
    const mine = this.mineP(a, r);
    const hiddenFromMe = r.status === 'HIDDEN' && !a.canModerate && !mine;
    return {
      id: r.id, postId: r.postId, parentId: r.parentId, body: hiddenFromMe ? '' : r.body, author: this.authorWire(r),
      createdAt: r.createdAt.toISOString(), score: r.score, myVote: vote, dangerSign: r.dangerSign, status: r.status as CommunityReplyWire['status'], mine,
      hiddenReason: r.status === 'HIDDEN' && (a.canModerate || mine) ? r.hiddenReason : null,
      ...(a.canModerate ? { reportCount: reports ?? 0 } : {}),
    };
  }

  /* ------------------------------------------------------------------ reading */

  async rooms(): Promise<CommunityRoomWire[]> {
    const [rooms, counts] = await Promise.all([
      this.prisma.communityRoom.findMany({ orderBy: { sortOrder: 'asc' } }),
      this.prisma.communityPost.groupBy({ by: ['roomId'], where: { deletedAt: null, status: { not: 'HIDDEN' } }, _count: { _all: true } }),
    ]);
    const n = new Map(counts.map((c) => [c.roomId, c._count._all]));
    return rooms.map((r) => ({ id: r.id, slug: r.slug, name: r.name, description: r.description, hostRole: (r.hostRole as 'NURSING' | 'CLINICAL' | null) ?? null, postCount: n.get(r.id) ?? 0 }));
  }

  async posts(caller: Caller, q: { room?: string; q?: string; sort?: string; cursor?: string }): Promise<CommunityPostPageWire> {
    const a = await this.actor(caller);
    const where: Prisma.CommunityPostWhereInput[] = [{ deletedAt: null }];
    if (q.room) {
      const room = await this.prisma.communityRoom.findFirst({ where: { OR: [{ slug: q.room }, ...(/^[0-9a-f-]{36}$/i.test(q.room) ? [{ id: q.room }] : [])] } });
      if (!room) throw new NotFoundException('Room not found');
      where.push({ roomId: room.id });
    }
    const needle = (q.q ?? '').trim().slice(0, 80);
    if (needle) where.push({ OR: [{ title: { contains: needle, mode: 'insensitive' } }, { body: { contains: needle, mode: 'insensitive' } }] });
    // A hidden post is for staff and for the person who wrote it.
    if (!a.canModerate) where.push({ OR: [{ status: { not: 'HIDDEN' } }, ...(a.motherId ? [{ authorMotherId: a.motherId }] : [])] });
    if (q.sort === 'unanswered') where.push({ replyCount: 0 });
    const orderBy: Prisma.CommunityPostOrderByWithRelationInput[] = q.sort === 'top' ? [{ score: 'desc' }, { createdAt: 'desc' }] : [{ createdAt: 'desc' }, { id: 'desc' }];
    const skip = Math.max(0, parseInt(q.cursor ?? '0', 10) || 0);
    const rows = await this.prisma.communityPost.findMany({ where: { AND: where }, orderBy, skip, take: COMMUNITY_LIMITS.pageSize + 1 });
    const page = rows.slice(0, COMMUNITY_LIMITS.pageSize);
    const ids = page.map((p) => p.id);
    const [votes, reports] = await Promise.all([this.myVotes(a, 'POST', ids), a.canModerate ? this.openReports('POST', ids) : Promise.resolve(new Map<string, number>())]);
    return { items: page.map((p) => this.postWire(a, p, votes.get(p.id) ?? 0, reports.get(p.id))), nextCursor: rows.length > COMMUNITY_LIMITS.pageSize ? String(skip + COMMUNITY_LIMITS.pageSize) : null };
  }

  async thread(caller: Caller, postId: string): Promise<CommunityThreadWire> {
    const a = await this.actor(caller);
    const p = await this.livePost(postId);
    const mine = this.mineP(a, p);
    if (p.status === 'HIDDEN' && !a.canModerate && !mine) throw new NotFoundException('Post not found');
    const room = await this.prisma.communityRoom.findUnique({ where: { id: p.roomId } });
    const replies = await this.prisma.communityReply.findMany({ where: { postId, deletedAt: null }, orderBy: { createdAt: 'asc' } });
    const visible = replies.filter((r) => r.status !== 'HIDDEN' || a.canModerate || this.mineP(a, r));
    const ids = visible.map((r) => r.id);
    const [pv, rv, pr, rr] = await Promise.all([
      this.myVotes(a, 'POST', [postId]), this.myVotes(a, 'REPLY', ids),
      a.canModerate ? this.openReports('POST', [postId]) : Promise.resolve(new Map<string, number>()),
      a.canModerate ? this.openReports('REPLY', ids) : Promise.resolve(new Map<string, number>()),
    ]);
    // In a room hosted by nurses or doctors their answers come first.
    const pinned = (r: { authorKind: string }) => (room?.hostRole && (r.authorKind === 'NURSING' || r.authorKind === 'CLINICAL') ? 0 : 1);
    const ordered = [...visible].sort((x, y) => pinned(x) - pinned(y) || y.score - x.score || x.createdAt.getTime() - y.createdAt.getTime());
    return { post: this.postWire(a, p, pv.get(postId) ?? 0, pr.get(postId)), replies: ordered.map((r) => this.replyWire(a, r, rv.get(r.id) ?? 0, rr.get(r.id))) };
  }

  check(text: string): CommunityCheckResponse {
    const codes = detectDangerSigns(text);
    const contact = findContactDetails(text);
    return { dangerSign: codes.length > 0, labels: DANGER_SIGNS.filter((d) => codes.includes(d.code)).map((d) => d.label), blocked: contact ? CONTACT_MESSAGE[contact] : null };
  }

  /* ------------------------------------------------------------------ writing */

  private async livePost(id: string) {
    const p = await this.prisma.communityPost.findFirst({ where: { id, deletedAt: null } });
    if (!p) throw new NotFoundException('Post not found');
    return p;
  }

  private requirePost(a: Actor) {
    if (!a.canPost) throw new ForbiddenException(a.kind === 'KIN' ? 'Next of kin can read the community, but only the mother writes in it' : 'This account cannot write in the community');
  }

  private async rateLimit(a: Actor) {
    const since = new Date(Date.now() - 3_600_000);
    const who = a.motherId ? { authorMotherId: a.motherId } : { authorUserId: a.userId };
    const [p, r] = await Promise.all([this.prisma.communityPost.count({ where: { ...who, createdAt: { gte: since } } }), this.prisma.communityReply.count({ where: { ...who, createdAt: { gte: since } } })]);
    if (p + r >= COMMUNITY_LIMITS.perHour) throw new HttpException('You are writing very fast. Please wait a little before posting again.', 429);
  }

  private screen(text: string) {
    const c = findContactDetails(text);
    if (c) throw new UnprocessableEntityException(CONTACT_MESSAGE[c]);
  }

  async createPost(caller: Caller, req: CreatePostRequest): Promise<CommunityPostWire> {
    const a = await this.actor(caller);
    this.requirePost(a);
    const idemKey = `post:${req.idemKey}`;
    const again = await this.prisma.communityPost.findUnique({ where: { idemKey } });
    if (again) {
      if (!this.mineP(a, again)) throw new ConflictException('That request id is already used');
      return this.postWire(a, again, 0);
    }
    const room = await this.prisma.communityRoom.findUnique({ where: { id: req.roomId } });
    if (!room) throw new NotFoundException('Room not found');
    this.screen(`${req.title}\n${req.body}`);
    await this.rateLimit(a);
    const handle = a.motherId ? await this.handleFor(a.motherId) : null;
    const row = await this.prisma.communityPost.create({
      data: {
        id: uuidv7(), roomId: room.id, title: req.title.trim(), body: req.body.trim(), idemKey, ...this.authorOf(a, handle),
        dangerSign: detectDangerSigns(`${req.title} ${req.body}`).length > 0,
      },
    });
    return this.postWire(a, row, 0);
  }

  async createReply(caller: Caller, postId: string, req: CreateReplyRequest): Promise<CommunityReplyWire> {
    const a = await this.actor(caller);
    this.requirePost(a);
    const idemKey = `reply:${req.idemKey}`;
    const again = await this.prisma.communityReply.findUnique({ where: { idemKey } });
    if (again) {
      if (!this.mineP(a, again)) throw new ConflictException('That request id is already used');
      return this.replyWire(a, again, 0);
    }
    const post = await this.livePost(postId);
    if (post.status === 'HIDDEN') throw new NotFoundException('Post not found');
    let parent: { id: string; authorMotherId: string | null; parentId: string | null } | null = null;
    if (req.parentId) {
      parent = await this.prisma.communityReply.findFirst({ where: { id: req.parentId, postId, deletedAt: null, status: { not: 'HIDDEN' } }, select: { id: true, authorMotherId: true, parentId: true } });
      if (!parent) throw new NotFoundException('The reply you answered is gone');
      if (parent.parentId) throw new UnprocessableEntityException('Replies go one level deep. Reply to the first comment instead.');
    }
    this.screen(req.body);
    await this.rateLimit(a);
    const handle = a.motherId ? await this.handleFor(a.motherId) : null;
    const staff = a.verified;
    const whoText = staff ? (a.kind === 'CLINICAL' ? 'A doctor' : 'A nurse') : 'Another mother';
    const row = await this.prisma.$transaction(async (tx) => {
      const r = await tx.communityReply.create({
        data: { id: uuidv7(), postId, parentId: req.parentId ?? null, body: req.body.trim(), idemKey, ...this.authorOf(a, handle), dangerSign: detectDangerSigns(req.body).length > 0 },
      });
      await tx.communityPost.update({ where: { id: postId }, data: { replyCount: { increment: 1 }, ...(staff ? { answeredByStaff: true } : {}) } });
      // In-app only, and never the words of the reply: a text or push about her pregnancy could be seen by anyone holding her phone.
      const targets = new Map<string, boolean>();
      if (post.authorMotherId) targets.set(post.authorMotherId, true);
      if (parent?.authorMotherId) targets.set(parent.authorMotherId, false);
      for (const [motherId, isPost] of targets) {
        if (motherId === a.motherId) continue;
        await tx.communityNotice.create({
          data: { id: uuidv7(), motherId, kind: staff ? 'STAFF_REPLY' : 'REPLY', postId, text: `${whoText} replied ${isPost ? 'to your question' : 'to your comment'}: “${post.title.slice(0, 80)}”` },
        });
      }
      return r;
    });
    return this.replyWire(a, row, 0);
  }

  async remove(caller: Caller, type: TargetType, id: string): Promise<{ ok: true }> {
    const a = await this.actor(caller);
    this.requirePost(a);
    if (type === 'POST') {
      const p = await this.livePost(id);
      if (!this.mineP(a, p)) throw new ForbiddenException('You can only delete your own post');
      await this.prisma.communityPost.update({ where: { id }, data: { deletedAt: new Date() } });
    } else {
      const r = await this.prisma.communityReply.findFirst({ where: { id, deletedAt: null } });
      if (!r) throw new NotFoundException('Reply not found');
      if (!this.mineP(a, r)) throw new ForbiddenException('You can only delete your own reply');
      await this.prisma.$transaction([
        this.prisma.communityReply.update({ where: { id }, data: { deletedAt: new Date() } }),
        this.prisma.communityPost.update({ where: { id: r.postId }, data: { replyCount: { decrement: 1 } } }),
      ]);
    }
    return { ok: true };
  }

  async vote(caller: Caller, type: TargetType, id: string, value: -1 | 0 | 1) {
    const a = await this.actor(caller);
    this.requirePost(a);
    const target = type === 'POST' ? await this.livePost(id) : await this.prisma.communityReply.findFirst({ where: { id, deletedAt: null } });
    if (!target || target.status === 'HIDDEN') throw new NotFoundException(type === 'POST' ? 'Post not found' : 'Reply not found');
    if (this.mineP(a, target)) throw new ForbiddenException('You cannot vote on your own words');
    const updated = await this.prisma.$transaction(async (tx) => {
      const key = { voterKey: a.key, targetType: type, targetId: id };
      const old = await tx.communityVote.findUnique({ where: { voterKey_targetType_targetId: key } });
      const before = old?.value ?? 0;
      if (value === 0) { if (old) await tx.communityVote.delete({ where: { id: old.id } }); }
      else if (old) await tx.communityVote.update({ where: { id: old.id }, data: { value } });
      else await tx.communityVote.create({ data: { id: uuidv7(), ...key, value } });
      const delta = value - before;
      return type === 'POST'
        ? tx.communityPost.update({ where: { id }, data: { score: { increment: delta } } })
        : tx.communityReply.update({ where: { id }, data: { score: { increment: delta } } });
    });
    return type === 'POST' ? this.postWire(a, updated as Prisma.CommunityPostGetPayload<object>, value) : this.replyWire(a, updated as Prisma.CommunityReplyGetPayload<object>, value);
  }

  async report(caller: Caller, type: TargetType, id: string, req: ReportRequest): Promise<{ ok: true }> {
    const a = await this.actor(caller);
    this.requirePost(a);
    const target = type === 'POST' ? await this.livePost(id) : await this.prisma.communityReply.findFirst({ where: { id, deletedAt: null } });
    if (!target) throw new NotFoundException(type === 'POST' ? 'Post not found' : 'Reply not found');
    if (this.mineP(a, target)) throw new ForbiddenException('You cannot report your own words. Delete them instead.');
    await this.prisma.$transaction(async (tx) => {
      const have = await tx.communityReport.findUnique({ where: { reporterKey_targetType_targetId: { reporterKey: a.key, targetType: type, targetId: id } } });
      if (have) return; // reporting twice does not count twice
      await tx.communityReport.create({ data: { id: uuidv7(), targetType: type, targetId: id, reporterKey: a.key, reason: req.reason, note: req.note?.trim() || null } });
      const open = await tx.communityReport.count({ where: { targetType: type, targetId: id, status: 'OPEN' } });
      if (open >= COMMUNITY_LIMITS.collapseAt && target.status === 'VISIBLE') {
        if (type === 'POST') await tx.communityPost.update({ where: { id }, data: { status: 'COLLAPSED' } });
        else await tx.communityReply.update({ where: { id }, data: { status: 'COLLAPSED' } });
      }
    });
    return { ok: true };
  }

  /* ------------------------------------------------------------------ notices */

  async notices(caller: Caller): Promise<CommunityNoticesWire> {
    const a = await this.actor(caller);
    if (!a.motherId) return { unread: 0, items: [] };
    const rows = await this.prisma.communityNotice.findMany({ where: { motherId: a.motherId }, orderBy: { createdAt: 'desc' }, take: 30 });
    const posts = await this.prisma.communityPost.findMany({ where: { id: { in: rows.map((r) => r.postId) } }, select: { id: true, title: true } });
    const title = new Map(posts.map((p) => [p.id, p.title]));
    return {
      unread: rows.filter((r) => !r.read).length,
      items: rows.map((r) => ({ id: r.id, kind: r.kind as 'REPLY' | 'STAFF_REPLY' | 'HIDDEN', postId: r.postId, postTitle: title.get(r.postId) ?? 'A post', text: r.text, read: r.read, at: r.createdAt.toISOString() })),
    };
  }

  async markRead(caller: Caller): Promise<{ ok: true }> {
    const a = await this.actor(caller);
    if (a.motherId) await this.prisma.communityNotice.updateMany({ where: { motherId: a.motherId, read: false }, data: { read: true } });
    return { ok: true };
  }

  /* ------------------------------------------------------------------ moderation (staff routes only) */

  async reports(caller: Caller): Promise<CommunityReportItemWire[]> {
    const a = await this.actor(caller);
    if (!a.canModerate) throw new ForbiddenException('Staff only');
    const open = await this.prisma.communityReport.findMany({ where: { status: 'OPEN' }, orderBy: { createdAt: 'asc' } });
    const by = new Map<string, typeof open>();
    for (const r of open) by.set(`${r.targetType}:${r.targetId}`, [...(by.get(`${r.targetType}:${r.targetId}`) ?? []), r]);
    const postIds = [...by.values()].filter((g) => g[0]!.targetType === 'POST').map((g) => g[0]!.targetId);
    const replyIds = [...by.values()].filter((g) => g[0]!.targetType === 'REPLY').map((g) => g[0]!.targetId);
    const [posts, replies] = await Promise.all([
      this.prisma.communityPost.findMany({ where: { id: { in: postIds }, deletedAt: null } }),
      this.prisma.communityReply.findMany({ where: { id: { in: replyIds }, deletedAt: null } }),
    ]);
    const parents = await this.prisma.communityPost.findMany({ where: { id: { in: replies.map((r) => r.postId) } }, select: { id: true, title: true } });
    const ptitle = new Map(parents.map((p) => [p.id, p.title]));
    const items: CommunityReportItemWire[] = [];
    for (const g of by.values()) {
      const { targetType, targetId } = g[0]!;
      const base = { targetType: targetType as TargetType, targetId, reportCount: g.length, reasons: [...new Set(g.map((x) => x.reason))], firstReportedAt: g[0]!.createdAt.toISOString() };
      if (targetType === 'POST') {
        const p = posts.find((x) => x.id === targetId);
        if (p) items.push({ ...base, postId: p.id, postTitle: p.title, body: p.body, author: this.authorWire(p), status: p.status as CommunityPostWire['status'], hiddenReason: p.hiddenReason });
      } else {
        const r = replies.find((x) => x.id === targetId);
        if (r) items.push({ ...base, postId: r.postId, postTitle: ptitle.get(r.postId) ?? '', body: r.body, author: this.authorWire(r), status: r.status as CommunityPostWire['status'], hiddenReason: r.hiddenReason });
      }
    }
    return items.sort((x, y) => y.reportCount - x.reportCount || x.firstReportedAt.localeCompare(y.firstReportedAt));
  }

  async moderate(caller: Caller, type: TargetType, id: string, req: ModerateRequest): Promise<{ ok: true }> {
    const a = await this.actor(caller);
    if (!a.canModerate) throw new ForbiddenException('Staff only');
    const target = type === 'POST' ? await this.livePost(id) : await this.prisma.communityReply.findFirst({ where: { id, deletedAt: null } });
    if (!target) throw new NotFoundException(type === 'POST' ? 'Post not found' : 'Reply not found');
    const status = req.action === 'HIDE' ? 'HIDDEN' : 'VISIBLE';
    const reason = req.action === 'HIDE' ? req.reason!.trim() : null;
    const postId = type === 'POST' ? id : (target as { postId: string }).postId;
    const title = type === 'POST' ? (target as { title: string }).title : (await this.prisma.communityPost.findUnique({ where: { id: postId }, select: { title: true } }))?.title ?? '';
    await this.prisma.$transaction(async (tx) => {
      if (type === 'POST') await tx.communityPost.update({ where: { id }, data: { status, hiddenReason: reason } });
      else await tx.communityReply.update({ where: { id }, data: { status, hiddenReason: reason } });
      // Hiding settles the reports as upheld; dismissing or restoring settles them as not upheld.
      await tx.communityReport.updateMany({ where: { targetType: type, targetId: id, status: 'OPEN' }, data: { status: req.action === 'HIDE' ? 'HIDDEN' : 'DISMISSED', resolvedAt: new Date() } });
      if (req.action === 'HIDE' && target.authorMotherId) {
        await tx.communityNotice.create({
          data: { id: uuidv7(), motherId: target.authorMotherId, kind: 'HIDDEN', postId, text: `A moderator hid your ${type === 'POST' ? 'post' : 'comment'} on “${title.slice(0, 80)}”. Reason: ${reason}` },
        });
      }
      // Identifiers only: the audit log never holds what anyone wrote.
      await this.audit.append(tx, { actorId: a.userId!, facilityId: a.facilityId ?? undefined, action: `community.${req.action.toLowerCase()}`, entity: type === 'POST' ? 'community_post' : 'community_reply', entityId: id, detail: { postId } });
    });
    return { ok: true };
  }
}
