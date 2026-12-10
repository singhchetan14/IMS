import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { ROLES, type Role } from '@ims/shared';
import { z } from 'zod';
import type { AuthUser } from '../../common/auth-context';
import { ENV, type Env } from '../../config/env';

const accessClaims = z.object({
  sub: z.uuid(),
  tid: z.uuid(),
  tsl: z.string(),
  roles: z.array(z.enum(ROLES)),
  /** Outlet scope; absent = every location. */
  loc: z.array(z.uuid()).max(100).optional(),
  typ: z.literal('access'),
});

export interface IssuedRefreshToken {
  /** Sent to the client only: `<tenantId>.<tokenId>.<secret>`. */
  token: string;
  tokenId: string;
  hash: string;
  expiresAt: Date;
}

@Injectable()
export class TokenService {
  constructor(
    private readonly jwt: JwtService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  signAccess(user: AuthUser): Promise<string> {
    return this.jwt.signAsync(
      {
        tid: user.tenantId,
        tsl: user.tenantSlug,
        roles: user.roles,
        ...(user.locationIds ? { loc: user.locationIds } : {}),
        typ: 'access',
      },
      {
        subject: user.id,
        expiresIn: this.env.ACCESS_TOKEN_TTL_SECONDS,
        issuer: 'ims',
        audience: 'ims-api',
        algorithm: 'HS256',
      },
    );
  }

  async verifyAccess(token: string): Promise<AuthUser | null> {
    if (!token) return null;
    try {
      const payload: unknown = await this.jwt.verifyAsync(token, {
        issuer: 'ims',
        audience: 'ims-api',
        algorithms: ['HS256'],
      });
      const claims = accessClaims.parse(payload);
      return {
        id: claims.sub,
        tenantId: claims.tid,
        tenantSlug: claims.tsl,
        roles: claims.roles as Role[],
        locationIds: claims.loc ?? null,
      };
    } catch {
      return null;
    }
  }

  /** Refresh tokens are opaque random values; only their SHA-256 hash is stored. */
  /**
   * When a sign-in must end no matter how often it is refreshed. The family id is a UUIDv7,
   * whose first 48 bits are the sign-in time in milliseconds.
   */
  sessionDeadline(familyId: string): Date {
    const startedMs = parseInt(familyId.replace(/-/g, '').slice(0, 12), 16);
    return new Date(startedMs + this.env.SESSION_MAX_DAYS * 86_400_000);
  }

  issueRefresh(tenantId: string, tokenId: string, notAfter?: Date): IssuedRefreshToken {
    const secret = randomBytes(32).toString('base64url');
    const sliding = Date.now() + this.env.REFRESH_TOKEN_TTL_DAYS * 86_400_000;
    const expiresAt = new Date(notAfter ? Math.min(sliding, notAfter.getTime()) : sliding);
    return { token: `${tenantId}.${tokenId}.${secret}`, tokenId, hash: sha256(secret), expiresAt };
  }

  parseRefresh(token: string): { tenantId: string; tokenId: string; secret: string } | null {
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    const [tenantId, tokenId, secret] = parts as [string, string, string];
    const uuid = z.uuid();
    if (
      !uuid.safeParse(tenantId).success ||
      !uuid.safeParse(tokenId).success ||
      secret.length < 32
    ) {
      return null;
    }
    return { tenantId, tokenId, secret };
  }

  matches(secret: string, storedHash: string): boolean {
    const a = Buffer.from(sha256(secret), 'hex');
    const b = Buffer.from(storedHash, 'hex');
    return a.length === b.length && timingSafeEqual(a, b);
  }
}

function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}
