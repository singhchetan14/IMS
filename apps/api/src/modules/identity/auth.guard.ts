import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { hasPermission, type Permission } from '@ims/shared';
import {
  ALLOW_DURING_MFA_ENROLMENT,
  type AuthedRequest,
  IS_PUBLIC,
  REQUIRED_PERMISSIONS,
} from '../../common/auth-context';
import { AppError, forbidden, unauthenticated } from '../../common/errors';
import { SessionStateService } from './session-state.service';
import { TokenService } from './token.service';

export const ACCESS_COOKIE = 'ims_access';
export const REFRESH_COOKIE = 'ims_refresh';

/**
 * Global guard: every route needs a valid access token unless marked @Public(), and every
 * permission listed with @RequirePermissions() (deny by default).
 */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly tokens: TokenService,
    private readonly sessions: SessionStateService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const targets = [context.getHandler(), context.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, targets)) return true;

    const req = context.switchToHttp().getRequest<AuthedRequest>();
    const token = bearer(req) ?? (req.cookies?.[ACCESS_COOKIE] as string | undefined);
    // verifyAccess rejects empty, malformed, expired or forged tokens by returning null.
    const user = await this.tokens.verifyAccess(token ?? '');
    if (!user) throw unauthenticated();

    // Deactivated users and revoked sessions (sign out everywhere, role change, password
    // change) are refused even while their short-lived access token has not expired yet.
    const state = await this.sessions.get(user.tenantId, user.id);
    if (!state.active || (user.sessionVersion ?? 0) < state.sessionVersion) {
      throw unauthenticated('Session ended');
    }
    req.user = user;

    if (
      this.sessions.enforced &&
      this.sessions.enrolmentRequired(user.roles, state.mfaEnabled) &&
      !this.reflector.getAllAndOverride<boolean>(ALLOW_DURING_MFA_ENROLMENT, targets)
    ) {
      throw new AppError('MFA_ENROLMENT_REQUIRED', 'Set up two-factor sign-in to continue', 403);
    }

    const required =
      this.reflector.getAllAndOverride<Permission[]>(REQUIRED_PERMISSIONS, targets) ?? [];
    for (const permission of required) {
      if (!hasPermission(user.roles, permission)) throw forbidden();
    }
    return true;
  }
}

function bearer(req: AuthedRequest): string | undefined {
  const header = req.headers.authorization;
  if (!header?.startsWith('Bearer ')) return undefined;
  return header.slice(7).trim() || undefined;
}
