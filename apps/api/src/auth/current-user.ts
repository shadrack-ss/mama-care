import { ForbiddenException, SetMetadata, createParamDecorator, type ExecutionContext } from '@nestjs/common';
import type { Role } from '@mama-care/shared';

export interface Membership {
  facilityId: string;
  facilityName: string;
  role: Role;
}

/** The signed-in user, loaded from the database by the auth guard on every request. */
export interface AuthUser {
  id: string;
  staffId: string;
  name: string;
  memberships: Membership[];
}

export const IS_PUBLIC = 'isPublic';
/** Marks a route that needs no token (login, health). Everything else requires one. */
export const Public = () => SetMetadata(IS_PUBLIC, true);

export const CurrentUser = createParamDecorator((_: unknown, ctx: ExecutionContext): AuthUser => {
  return ctx.switchToHttp().getRequest<{ user: AuthUser }>().user;
});

/** Facilities where the user holds any of the given roles. */
export function facilitiesWith(user: AuthUser, roles: readonly Role[]): string[] {
  return [...new Set(user.memberships.filter((m) => roles.includes(m.role)).map((m) => m.facilityId))];
}

export function hasRole(user: AuthUser, facilityId: string, roles: readonly Role[]): boolean {
  return user.memberships.some((m) => m.facilityId === facilityId && roles.includes(m.role));
}

/** Throws 403 unless the user holds one of the roles at that facility. */
export function requireRole(user: AuthUser, facilityId: string, roles: readonly Role[]): void {
  if (!hasRole(user, facilityId, roles)) {
    throw new ForbiddenException(`Requires ${roles.join(' or ')} at this facility`);
  }
}

export const CARE_ROLES: readonly Role[] = ['NURSING', 'CLINICAL'];
