import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { hasPermission, type Permission } from '@ims/shared';
import { type AuthedRequest, IS_PUBLIC, REQUIRED_PERMISSIONS } from '../../common/auth-context';
import { forbidden, unauthenticated } from '../../common/errors';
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
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const targets = [context.getHandler(), context.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, targets)) return true;

    const req = context.switchToHttp().getRequest<AuthedRequest>();
    const token = bearer(req) ?? (req.cookies?.[ACCESS_COOKIE] as string | undefined);
    // verifyAccess rejects empty, malformed, expired or forged tokens by returning null.
    const user = await this.tokens.verifyAccess(token ?? '');
    if (!user) throw unauthenticated();
    req.user = user;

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
