import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { hash } from '@node-rs/argon2';
import type { AdminDashboardWire, AdminUserWire, AuditEntryWire, ChainWire, InviteUserResponse, ResetPassphraseResponse } from '@mama-care/shared';
import { randomInt } from 'node:crypto';
import { uuidv7 } from 'uuidv7';
import { AuditService } from '../audit/audit.service';
import { facilitiesWith, requireRole, type AuthUser } from '../auth/current-user';
import { seedDemo } from '../demo/seed';
import { kampalaDate } from '../mothers/mother-view';
import { PrismaService } from '../prisma/prisma.service';

/** Twelve characters in three groups, without look-alikes (no 0/O, 1/I/L), so it can be read out over the phone. */
const TEMP_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export function newTemporaryPassphrase(): string {
  const group = () => Array.from({ length: 4 }, () => TEMP_ALPHABET[randomInt(TEMP_ALPHABET.length)]).join('');
  return `${group()}-${group()}-${group()}`;
}

const ROLE_LABEL = { NURSING: 'Nurse / midwife', CLINICAL: 'Clinician', ADMIN: 'Administrator' } as const;

@Injectable()
export class AdminService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  private scope(user: AuthUser): string[] {
    const f = facilitiesWith(user, ['ADMIN']);
    if (!f.length) throw new ForbiddenException('Requires ADMIN at a facility');
    return f;
  }

  async dashboard(user: AuthUser): Promise<AdminDashboardWire> {
    const facilities = this.scope(user);
    const inScope = { OR: [{ fromFacilityId: { in: facilities } }, { toFacilityId: { in: facilities } }] };
    const referrals = await this.prisma.referral.findMany({
      where: inScope,
      include: {
        fromFacility: true,
        toFacility: true,
        episode: { select: { mother: { select: { name: true } } } },
        escalationSteps: true,
      },
    });
    const today = kampalaDate(new Date());
    const acked = referrals.filter((r) => r.acknowledgedAt && r.dispatchedAt);
    const fast = acked.filter((r) => r.acknowledgedAt!.getTime() - r.dispatchedAt!.getTime() <= 60_000);
    const running = referrals.filter((r) => ['DISPATCHED', 'DELIVERED', 'ESCALATING'].includes(r.state));

    const hbFlags = await this.prisma.riskFlag.findMany({
      where: { facilityId: { in: facilities }, ruleCode: 'MISSING_HB', status: { in: ['OPEN', 'ACKNOWLEDGED'] } },
      select: { episodeId: true },
    });
    const facilityRows = await this.prisma.facility.findMany({ where: { id: { in: facilities } }, orderBy: { name: 'asc' } });
    const invited = await this.prisma.user.count({ where: { status: 'INVITED', roles: { some: { facilityId: { in: facilities } } } } });

    return {
      referralsSent: { total: referrals.length, today: referrals.filter((r) => r.dispatchedAt && kampalaDate(r.dispatchedAt) === today).length },
      ackUnder60s: { count: fast.length, pct: acked.length ? Math.round((fast.length / acked.length) * 100) : 0 },
      openEscalating: running.length,
      unresolvedHbFlags: { flags: hbFlags.length, mothers: new Set(hbFlags.map((f) => f.episodeId)).size },
      // The server cannot know about phone outboxes (contract v2: online-only backend).
      unsentOfflineItems: { items: 0, devices: 0 },
      escalatingNow: running.flatMap((r) => {
        const chain = r.chain as unknown as ChainWire;
        const fired = r.escalationSteps.filter((s) => s.firedAt).sort((a, b) => b.cycle - a.cycle || b.level - a.level)[0];
        const next = r.escalationSteps.filter((s) => !s.firedAt && !s.cancelledAt).sort((a, b) => a.dueAt.getTime() - b.dueAt.getTime())[0];
        if (!next) return [];
        const level = fired?.level ?? 1;
        return [{
          referralId: r.id,
          mother: r.episode.mother.name,
          from: r.fromFacility.name,
          to: r.toFacility.name,
          level,
          levelLabel: chain.levels?.find((l) => l.level === level)?.label ?? `Level ${level}`,
          nextDueAt: next.dueAt.toISOString(),
        }];
      }),
      facilityActivity: facilityRows.map((f) => ({
        facilityId: f.id,
        name: f.name,
        referrals: referrals.filter((r) => r.fromFacilityId === f.id || r.toFacilityId === f.id).length,
      })),
      needsAttention: invited ? [{ type: 'INVITED_NOT_SIGNED_IN' as const, label: `${invited} invited ${invited === 1 ? 'user has' : 'users have'} not signed in` }] : [],
    };
  }

  async users(user: AuthUser): Promise<AdminUserWire[]> {
    const facilities = this.scope(user);
    const rows = await this.prisma.userFacilityRole.findMany({
      where: { facilityId: { in: facilities } },
      include: { user: true, facility: true },
      orderBy: [{ facility: { name: 'asc' } }, { user: { name: 'asc' } }],
    });
    return rows.map((r) => ({
      id: r.userId,
      name: r.user.name,
      staffId: r.user.staffId,
      facilityId: r.facilityId,
      facilityName: r.facility.name,
      roleLabel: ROLE_LABEL[r.role],
      status: (['ACTIVE', 'INVITED', 'DISABLED'].includes(r.user.status) ? r.user.status : 'ACTIVE') as AdminUserWire['status'],
      lastActiveAt: r.user.lastActiveAt?.toISOString() ?? null,
    }));
  }

  /** Users never choose their own role or facility: an administrator invites them. */
  async invite(user: AuthUser, req: { name: string; phone: string; facilityId: string; role: 'NURSING' | 'CLINICAL' | 'ADMIN' }): Promise<InviteUserResponse> {
    requireRole(user, req.facilityId, ['ADMIN']);
    const facility = await this.prisma.facility.findUniqueOrThrow({ where: { id: req.facilityId } });
    const prefix = facility.mohFacilityCode.split('-')[1] ?? 'USR';
    const id = uuidv7();
    // A one-time temporary passphrase: shown to the administrator once, stored only as a hash, and it only
    // opens the "set your own passphrase" step (status stays INVITED until they do).
    const temporaryPassphrase = newTemporaryPassphrase();
    const passwordHash = await hash(temporaryPassphrase);
    const staffId = await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${'staff:' + prefix}))`;
      const n = await tx.user.count({ where: { staffId: { startsWith: `${prefix}-` } } });
      const sid = `${prefix}-${String(n + 1).padStart(3, '0')}`;
      await tx.user.create({ data: { id, staffId: sid, name: req.name.trim(), phone: req.phone, passwordHash, status: 'INVITED' } });
      await tx.userFacilityRole.create({ data: { userId: id, facilityId: req.facilityId, role: req.role } });
      await this.audit.append(tx, { actorId: user.id, facilityId: req.facilityId, action: 'admin.invite_user', entity: 'app_user', entityId: id, detail: { role: req.role } });
      return sid;
    });
    return {
      id, name: req.name.trim(), staffId, facilityId: facility.id, facilityName: facility.name,
      roleLabel: ROLE_LABEL[req.role], status: 'INVITED', lastActiveAt: null, temporaryPassphrase,
    };
  }

  /**
   * Forgotten passphrase: issues a new one-time temporary passphrase and puts the user back to Invited, so
   * they must choose their own again. An administrator can reset staff at their own facilities, never themselves.
   */
  async resetPassphrase(user: AuthUser, targetId: string): Promise<ResetPassphraseResponse> {
    if (targetId === user.id) throw new ForbiddenException('Use Change passphrase for your own account');
    const target = await this.prisma.user.findUnique({ where: { id: targetId }, include: { roles: true } });
    const facilities = this.scope(user);
    const shared = target?.roles.filter((r) => facilities.includes(r.facilityId)) ?? [];
    if (!target || shared.length === 0) throw new NotFoundException('User not found');
    const temporaryPassphrase = newTemporaryPassphrase();
    const passwordHash = await hash(temporaryPassphrase);
    await this.prisma.$transaction(async (tx) => {
      await tx.user.update({ where: { id: target.id }, data: { passwordHash, status: 'INVITED', locked: false } });
      await this.audit.append(tx, { actorId: user.id, facilityId: shared[0]!.facilityId, action: 'admin.reset_passphrase', entity: 'app_user', entityId: target.id });
    });
    return { ok: true, temporaryPassphrase };
  }

  async auditLog(user: AuthUser): Promise<AuditEntryWire[]> {
    const facilities = this.scope(user);
    const rows = await this.prisma.auditEntry.findMany({
      where: { OR: [{ facilityId: { in: facilities } }, { facilityId: null }] },
      orderBy: { id: 'desc' },
      take: 200,
    });
    const ids = [...new Set(rows.map((r) => r.actorId).filter((x): x is string => !!x))];
    const names = new Map((await this.prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } })).map((u) => [u.id, u.name]));
    return rows.map((r) => ({
      id: r.id.toString(),
      at: r.at.toISOString(),
      user: r.actorId ? names.get(r.actorId) ?? 'Unknown user' : 'System',
      action: r.action,
      record: r.entityId ? `${r.entity} ${r.entityId.slice(-8)}` : r.entity,
      device: r.deviceId ? r.deviceId.slice(-8) : '—',
      result: r.action.endsWith('_failed') ? 'Failed' : 'OK',
    }));
  }

  /** Restores the seeded demo state. Only where DEMO_RESET_ENABLED=true; synthetic data only (D7). */
  async reset(user: AuthUser): Promise<{ ok: true }> {
    this.scope(user);
    if (process.env.DEMO_RESET_ENABLED !== 'true') throw new ForbiddenException('Demo reset is disabled in this environment');
    await seedDemo(this.prisma);
    return { ok: true };
  }
}
