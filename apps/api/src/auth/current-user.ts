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
  /** Signed in with a temporary passphrase (invited, or reset by an administrator): may only set their own. */
  mustChangePassphrase: boolean;
}

export const ALLOW_FIRST_LOGIN = 'allowFirstLogin';
/** The only routes a user on a temporary passphrase may call: who am I, set my passphrase, sign out. */
export const AllowFirstLogin = () => SetMetadata(ALLOW_FIRST_LOGIN, true);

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

/** A signed-in mother or next of kin. Re-checked against the database on every request. */
export interface FamilyViewer {
  motherId: string;
  facilityId: string;
  role: 'MOTHER' | 'KIN';
  /** Set for KIN: the next-of-kin row the token was issued to. */
  kinId: string | null;
  viewerName: string;
}

export const IS_FAMILY = 'isFamily';
/** Marks a route that only a family token (mother or next of kin) may call; staff tokens get 401. */
export const FamilyOnly = () => SetMetadata(IS_FAMILY, true);

export const IS_ANY = 'isAnyUser';
/** A route open to either kind of signed-in person: a mother or next of kin (family token) or staff. The handler sees which. */
export const AnyUser = () => SetMetadata(IS_ANY, true);

/** Whoever is calling an AnyUser route: exactly one of the two is set. */
export interface Caller { user?: AuthUser; family?: FamilyViewer }
export const CurrentCaller = createParamDecorator((_: unknown, ctx: ExecutionContext): Caller => {
  const req = ctx.switchToHttp().getRequest<{ user?: AuthUser; family?: FamilyViewer }>();
  return { user: req.user, family: req.family };
});

export const CurrentFamily = createParamDecorator((_: unknown, ctx: ExecutionContext): FamilyViewer => {
  return ctx.switchToHttp().getRequest<{ family: FamilyViewer }>().family;
});
