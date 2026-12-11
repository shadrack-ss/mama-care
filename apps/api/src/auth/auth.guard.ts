import { CanActivate, ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Role } from '@mama-care/shared';
import { PrismaService } from '../prisma/prisma.service';
import { IS_PUBLIC, type AuthUser } from './current-user';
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

    const req = ctx.switchToHttp().getRequest<{ headers: Record<string, string | undefined>; user?: AuthUser }>();
    const header = req.headers['authorization'] ?? '';
    const token = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
    const claims = token ? verifyToken(token) : null;
    if (!claims) throw new UnauthorizedException('Sign in again');

    const user = await loadUser(this.prisma, claims.sub);
    if (!user) throw new UnauthorizedException('Sign in again');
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
  };
}
