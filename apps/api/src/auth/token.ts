import { createHmac, timingSafeEqual } from 'node:crypto';

/**
 * Minimal HS256 JWT (no extra dependency). The token carries only the user id; roles and
 * memberships are re-read from the database on every request so a change by an admin applies
 * at once (CLAUDE.md rule 2: roles are checked on the server).
 */
export interface TokenClaims {
  sub: string;
  iat: number;
  exp: number;
  /** 'family' for a mother or next of kin (sub is the mother id); absent for staff. */
  aud?: 'family';
  /** Family tokens only. */
  role?: 'MOTHER' | 'KIN';
  /** Family tokens only: the next-of-kin row for a KIN viewer. */
  kin?: string;
}

const b64url = (b: Buffer | string) => Buffer.from(b).toString('base64url');

function secret(): Buffer {
  const s = process.env.JWT_SECRET;
  if (!s || s.length < 32) throw new Error('JWT_SECRET must be set (at least 32 characters)');
  return Buffer.from(s, 'utf8');
}

export function ttlSeconds(): number {
  return Number(process.env.JWT_TTL_SECONDS ?? 12 * 3600);
}

export function signToken(userId: string, now = Date.now()): string {
  return sign({ sub: userId }, now);
}

/** A family token names one mother; a KIN token also names the next-of-kin row it was issued to. */
export function signFamilyToken(motherId: string, role: 'MOTHER' | 'KIN', kinId: string | null, now = Date.now()): string {
  return sign({ sub: motherId, aud: 'family', role, ...(kinId ? { kin: kinId } : {}) }, now);
}

function sign(claims: Omit<TokenClaims, 'iat' | 'exp'>, now: number): string {
  const iat = Math.floor(now / 1000);
  const header = b64url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const payload = b64url(JSON.stringify({ ...claims, iat, exp: iat + ttlSeconds() } satisfies TokenClaims));
  const sig = b64url(createHmac('sha256', secret()).update(`${header}.${payload}`).digest());
  return `${header}.${payload}.${sig}`;
}

/** Returns the claims, or null for a malformed, forged or expired token. */
export function verifyToken(token: string, now = Date.now()): TokenClaims | null {
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [header, payload, sig] = parts as [string, string, string];
  const expected = createHmac('sha256', secret()).update(`${header}.${payload}`).digest();
  const given = Buffer.from(sig, 'base64url');
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  try {
    const h = JSON.parse(Buffer.from(header, 'base64url').toString('utf8')) as { alg?: string };
    if (h.alg !== 'HS256') return null;
    const c = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as TokenClaims;
    if (typeof c.sub !== 'string' || typeof c.exp !== 'number') return null;
    if (c.exp * 1000 <= now) return null;
    return c;
  } catch {
    return null;
  }
}
