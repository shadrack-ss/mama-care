import { CanActivate, ExecutionContext, ForbiddenException, Injectable, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Role } from '@mama-care/shared';
import { PrismaService } from '../prisma/prisma.service';
import { ALLOW_FIRST_LOGIN, IS_ANY, IS_FAMILY, IS_PUBLIC, type AuthUser, type FamilyViewer } from './current-user';
import { verifyToken } from './token';

/**
 * Global guard: every route needs a valid Bearer token unless marked @Public().
 * The user and their per-facility roles are re-read from the database each time.
 */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly prisma: PrismaService,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, [ctx.getHandler(), ctx.getClass()])) return true;

    const req = ctx
      .switchToHttp()
      .getRequest<{ headers: Record<string, string | undefined>; user?: AuthUser; family?: FamilyViewer }>();
    const header = req.headers['authorization'] ?? '';
    const token = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
    const claims = token ? verifyToken(token) : null;
    if (!claims) throw new UnauthorizedException('Sign in again');

    // Family and staff tokens are not interchangeable in either direction.
    // A route marked AnyUser (the community) takes whichever kind of token arrives and loads that kind of person.
    const anyRoute = !!this.reflector.getAllAndOverride<boolean>(IS_ANY, [ctx.getHandler(), ctx.getClass()]);
    const familyRoute = anyRoute ? claims.aud === 'family' : !!this.reflector.getAllAndOverride<boolean>(IS_FAMILY, [ctx.getHandler(), ctx.getClass()]);
    if (familyRoute !== (claims.aud === 'family')) throw new UnauthorizedException('Sign in again');
    if (familyRoute) {
      const viewer = await loadFamilyViewer(this.prisma, claims.sub, claims.role, claims.kin ?? null);
      if (!viewer) throw new UnauthorizedException('Sign in again');
      req.family = viewer;
      return true;
    }

    const user = await loadUser(this.prisma, claims.sub);
    if (!user) throw new UnauthorizedException('Sign in again');
    // A temporary passphrase opens nothing but the change-passphrase flow.
    if (user.mustChangePassphrase && !this.reflector.getAllAndOverride<boolean>(ALLOW_FIRST_LOGIN, [ctx.getHandler(), ctx.getClass()])) {
      throw new ForbiddenException('Set your own passphrase first');
    }
    req.user = user;
    return true;
  }
}

/** Loads an active, unlocked user with memberships; null otherwise. */
export async function loadUser(prisma: PrismaService, userId: string): Promise<AuthUser | null> {
  const u = await prisma.user.findUnique({
    where: { id: userId },
    include: { roles: { include: { facility: { select: { name: true } } } } },
  });
  if (!u || u.locked || u.status === 'DISABLED' || u.roles.length === 0) return null;
  return {
    id: u.id,
    staffId: u.staffId,
    name: u.name,
    memberships: u.roles.map((r) => ({ facilityId: r.facilityId, facilityName: r.facility.name, role: r.role as Role })),
    mustChangePassphrase: u.status === 'INVITED',
  };
}

/**
 * Re-reads the mother (and, for KIN, the next-of-kin row) so a removed next of kin loses access at
 * once. Null if either is gone.
 */
export async function loadFamilyViewer(
  prisma: PrismaService,
  motherId: string,
  role: string | undefined,
  kinId: string | null,
): Promise<FamilyViewer | null> {
  const mother = await prisma.mother.findUnique({ where: { id: motherId }, select: { id: true, facilityId: true, name: true } });
  if (!mother) return null;
  if (role === 'MOTHER') {
    return { motherId, facilityId: mother.facilityId, role: 'MOTHER', kinId: null, viewerName: mother.name };
  }
  if (role !== 'KIN' || !kinId) return null;
  const kin = await prisma.nextOfKin.findFirst({ where: { id: kinId, motherId }, select: { name: true } });
  if (!kin) return null;
  return { motherId, facilityId: mother.facilityId, role: 'KIN', kinId, viewerName: kin.name };
}

