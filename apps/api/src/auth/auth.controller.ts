import { Body, Controller, Get, HttpCode, HttpException, Post, UnauthorizedException } from '@nestjs/common';
import { hash, verify } from '@node-rs/argon2';
import type { SessionWire } from '@mama-care/shared';
import { loginRequest } from '@mama-care/shared';

import { AuditService } from '../audit/audit.service';
import { ContractBody } from '../common/zod.pipe';
import { PrismaService } from '../prisma/prisma.service';
import { loadUser } from './auth.guard';
import { AllowFirstLogin, CurrentUser, Public, type AuthUser } from './current-user';
import { signToken } from './token';

type LoginBody = ReturnType<typeof loginRequest.parse>;
type ChangeBody = { currentPassphrase: string; newPassphrase: string };

/** Five failed attempts per identifier lock it out for 5 minutes (SDD 8.4 rate limiting). */
const MAX_FAILS = 5;
const LOCK_MS = 5 * 60_000;
const failures = new Map<string, { count: number; until: number }>();

export function toSession(u: AuthUser): SessionWire {
  return {
    user: { id: u.id, staffId: u.staffId, name: u.name },
    memberships: u.memberships,
  };
}

@Controller()
export class AuthController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  @Public()
  @Post('auth/login')
  @HttpCode(200)
  async login(@Body(new ContractBody('POST /auth/login')) body: LoginBody) {
    const key = body.identifier.trim().toLowerCase();
    const f = failures.get(key);
    if (f && f.until > Date.now()) throw new HttpException('Too many attempts. Try again in a few minutes', 429);

    const found = await this.prisma.user.findFirst({
      where: { OR: [{ staffId: { equals: body.identifier.trim(), mode: 'insensitive' } }, { phone: body.identifier.trim() }] },
    });
    const ok = found ? await verify(found.passwordHash, body.passphrase).catch(() => false) : false;
    const user = ok && found ? await loadUser(this.prisma, found.id) : null;

    if (!user) {
      const n = (f && f.until <= Date.now() ? 0 : f?.count ?? 0) + 1;
      failures.set(key, { count: n, until: n >= MAX_FAILS ? Date.now() + LOCK_MS : 0 });
      await this.prisma.$transaction((tx) =>
        this.audit.append(tx, { actorId: found?.id, action: 'auth.login_failed', entity: 'app_user', entityId: found?.id }),
      );
      // Same message whether the identifier exists or not.
      throw new UnauthorizedException('Staff ID or passphrase is not correct');
    }

    failures.delete(key);
    await this.prisma.$transaction(async (tx) => {
      // Status is NOT touched here: an invited user stays Invited until they set their own passphrase.
      await tx.user.update({ where: { id: user.id }, data: { lastActiveAt: new Date() } });
      await this.audit.append(tx, { actorId: user.id, action: 'auth.login', entity: 'app_user', entityId: user.id });
    });
    return {
      accessToken: signToken(user.id),
      session: toSession(user),
      ...(user.mustChangePassphrase ? { mustChangePassphrase: true } : {}),
    };
  }

  /**
   * Set your own passphrase: required after an invite or an administrator reset, and open to anyone who
   * wants to change theirs. The current passphrase must be right (wrong guesses share the sign-in lockout).
   */
  @AllowFirstLogin()
  @Post('auth/passphrase')
  @HttpCode(200)
  async changePassphrase(@CurrentUser() user: AuthUser, @Body(new ContractBody('POST /auth/passphrase')) body: ChangeBody) {
    const key = user.staffId.toLowerCase();
    const f = failures.get(key);
    if (f && f.until > Date.now()) throw new HttpException('Too many attempts. Try again in a few minutes', 429);
    const row = await this.prisma.user.findUniqueOrThrow({ where: { id: user.id }, select: { passwordHash: true } });
    const ok = await verify(row.passwordHash, body.currentPassphrase).catch(() => false);
    if (!ok) {
      const n = (f && f.until <= Date.now() ? 0 : f?.count ?? 0) + 1;
      failures.set(key, { count: n, until: n >= MAX_FAILS ? Date.now() + LOCK_MS : 0 });
      throw new UnauthorizedException('The current passphrase is not correct');
    }
    failures.delete(key);
    const passwordHash = await hash(body.newPassphrase);
    await this.prisma.$transaction(async (tx) => {
      await tx.user.update({ where: { id: user.id }, data: { passwordHash, status: 'ACTIVE' } });
      await this.audit.append(tx, { actorId: user.id, action: 'auth.passphrase_changed', entity: 'app_user', entityId: user.id });
    });
    return { ok: true as const };
  }

  @AllowFirstLogin()
  @Get('me')
  me(@CurrentUser() user: AuthUser): SessionWire {
    return toSession(user);
  }

  /** Tokens are short-lived and held in memory by the client; logout is recorded for the audit. */
  @AllowFirstLogin()
  @Post('auth/logout')
  @HttpCode(200)
  async logout(@CurrentUser() user: AuthUser) {
    await this.prisma.$transaction((tx) =>
      this.audit.append(tx, { actorId: user.id, action: 'auth.logout', entity: 'app_user', entityId: user.id }),
    );
    return { ok: true as const };
  }
}
