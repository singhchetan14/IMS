import { createParamDecorator, ExecutionContext, SetMetadata } from '@nestjs/common';
import type { Permission, Role } from '@ims/shared';
import type { Request } from 'express';

export interface AuthUser {
  id: string;
  tenantId: string;
  tenantSlug: string;
  roles: Role[];
  /** Outlets this user may work in; null = every location. */
  locationIds: string[] | null;
  /** Session version the access token was issued for; older tokens are rejected. */
  sessionVersion?: number;
}

/** Request metadata recorded with every audit event. */
export interface RequestMeta {
  ip: string | null;
  userAgent: string | null;
  requestId: string | null;
}

export type AuthedRequest = Request & { user?: AuthUser; id?: string };

export const IS_PUBLIC = 'ims:isPublic';
/** Marks a route as reachable without signing in. Everything else requires a session. */
export const Public = () => SetMetadata(IS_PUBLIC, true);

export const ALLOW_DURING_MFA_ENROLMENT = 'ims:allowDuringMfaEnrolment';
/**
 * Routes a signed-in owner or admin may still use before setting up two-factor sign-in when
 * MFA_ENFORCEMENT=enforce (their own profile, sign-out, password and two-factor set-up).
 */
export const AllowDuringMfaEnrolment = () => SetMetadata(ALLOW_DURING_MFA_ENROLMENT, true);

export const REQUIRED_PERMISSIONS = 'ims:permissions';
/** The signed-in user needs every listed permission (deny by default). */
export const RequirePermissions = (...permissions: Permission[]) =>
  SetMetadata(REQUIRED_PERMISSIONS, permissions);

export const CurrentUser = createParamDecorator((_data: unknown, ctx: ExecutionContext) => {
  const req = ctx.switchToHttp().getRequest<AuthedRequest>();
  return req.user;
});

export function requestMeta(req: AuthedRequest): RequestMeta {
  const ua = req.headers['user-agent'];
  return {
    ip: req.ip ?? null,
    userAgent: typeof ua === 'string' ? ua.slice(0, 300) : null,
    requestId: typeof req.id === 'string' ? req.id : null,
  };
}

export const Meta = createParamDecorator((_data: unknown, ctx: ExecutionContext) =>
  requestMeta(ctx.switchToHttp().getRequest<AuthedRequest>()),
);
