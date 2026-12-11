import { Body, Controller, Get, HttpCode, Inject, Post, Req, Res } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import {
  changePasswordSchema,
  type ChangePasswordInput,
  loginSchema,
  type LoginInput,
  type MfaStatus,
  resendVerificationSchema,
  type ResendVerificationInput,
  verifyEmailSchema,
  type VerifyEmailInput,
  type SessionUser,
} from '@ims/shared';
import type { CookieOptions, Response } from 'express';
import {
  AllowDuringMfaEnrolment,
  type AuthedRequest,
  type AuthUser,
  CurrentUser,
  Meta,
  Public,
  type RequestMeta,
} from '../../common/auth-context';
import { unauthenticated } from '../../common/errors';
import { ZodValidationPipe } from '../../common/zod-validation.pipe';
import { ENV, type Env } from '../../config/env';
import { ACCESS_COOKIE, REFRESH_COOKIE } from './auth.guard';
import { EmailVerificationService } from './email-verification.service';
import { IdentityService, type Session } from './identity.service';
import { MFA_CHALLENGE_TTL_SECONDS } from './token.service';

/** Short-lived cookie holding the signed "password was right" challenge for the code step. */
export const MFA_COOKIE = 'ims_mfa';
const MFA_COOKIE_PATH = '/v1/auth/mfa';

/** Sign-in endpoints get a much tighter rate limit than the rest of the API. */
export const AUTH_LIMIT = { default: { limit: 10, ttl: 60_000 } };

@Controller('v1/auth')
@AllowDuringMfaEnrolment()
export class AuthController {
  constructor(
    private readonly identity: IdentityService,
    private readonly emailVerification: EmailVerificationService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  /** Opens an email-verification link (EMAIL_VERIFICATION=on). Then the owner signs in. */
  @Public()
  @Throttle(AUTH_LIMIT)
  @Post('email/verify')
  @HttpCode(200)
  async verifyEmail(
    @Body(new ZodValidationPipe(verifyEmailSchema)) body: VerifyEmailInput,
    @Meta() meta: RequestMeta,
  ): Promise<{ verified: true; tenantSlug: string }> {
    const { tenantSlug } = await this.emailVerification.verify(body.token, meta);
    return { verified: true, tenantSlug };
  }

  /** Sends a new verification link. Always 202, whether or not the account exists. */
  @Public()
  @Throttle({ default: { limit: 3, ttl: 60_000 } })
  @Post('email/resend')
  @HttpCode(202)
  async resendVerification(
    @Body(new ZodValidationPipe(resendVerificationSchema)) body: ResendVerificationInput,
    @Meta() meta: RequestMeta,
  ): Promise<{ accepted: true }> {
    await this.emailVerification.resend(body.tenantSlug, body.email, meta);
    return { accepted: true };
  }

  @Public()
  @Throttle(AUTH_LIMIT)
  @Post('login')
  @HttpCode(200)
  async login(
    @Body(new ZodValidationPipe(loginSchema)) body: LoginInput,
    @Meta() meta: RequestMeta,
    @Res({ passthrough: true }) res: Response,
  ): Promise<{ user: SessionUser } | { mfaRequired: true }> {
    const result = await this.identity.login(body.tenantSlug, body.email, body.password, meta);
    if (result.kind === 'mfa') {
      res.cookie(MFA_COOKIE, result.challenge, {
        httpOnly: true,
        sameSite: 'strict',
        secure: this.env.COOKIE_SECURE,
        path: MFA_COOKIE_PATH,
        maxAge: MFA_CHALLENGE_TTL_SECONDS * 1000,
      });
      return { mfaRequired: true };
    }
    setSessionCookies(res, result.session, this.env);
    return { user: result.session.user };
  }

  @Public()
  @Throttle(AUTH_LIMIT)
  @Post('refresh')
  @HttpCode(200)
  async refresh(
    @Req() req: AuthedRequest,
    @Meta() meta: RequestMeta,
    @Res({ passthrough: true }) res: Response,
  ): Promise<{ user: SessionUser }> {
    const token = req.cookies?.[REFRESH_COOKIE] as string | undefined;
    if (!token) throw unauthenticated('Session expired');
    try {
      const session = await this.identity.refresh(token, meta);
      setSessionCookies(res, session, this.env);
      return { user: session.user };
    } catch (err) {
      clearSessionCookies(res, this.env);
      throw err;
    }
  }

  @Public()
  @Post('logout')
  @HttpCode(204)
  async logout(
    @Req() req: AuthedRequest,
    @Meta() meta: RequestMeta,
    @Res({ passthrough: true }) res: Response,
  ): Promise<void> {
    await this.identity.logout(req.cookies?.[REFRESH_COOKIE] as string | undefined, meta);
    clearSessionCookies(res, this.env);
  }

  @Get('me')
  async me(@CurrentUser() user: AuthUser): Promise<{ user: SessionUser; mfa: MfaStatus }> {
    return this.identity.me(user);
  }

  /** Changes your own password; other devices are signed out, this one gets a new session. */
  @Throttle(AUTH_LIMIT)
  @Post('password')
  @HttpCode(200)
  async changePassword(
    @CurrentUser() user: AuthUser,
    @Body(new ZodValidationPipe(changePasswordSchema)) body: ChangePasswordInput,
    @Meta() meta: RequestMeta,
    @Res({ passthrough: true }) res: Response,
  ): Promise<{ user: SessionUser }> {
    await this.identity.changePassword(user, body, meta);
    // Every session ended with the old password; this device gets a new one.
    const session = await this.identity.renewSession(user, meta);
    setSessionCookies(res, session, this.env);
    return { user: session.user };
  }
}

export function cookieBase(env: Env): CookieOptions {
  return { httpOnly: true, secure: env.COOKIE_SECURE, sameSite: 'strict' };
}

/** Tokens live only in HttpOnly cookies, never in browser storage (ASVS V7). */
export function setSessionCookies(res: Response, session: Session, env: Env): void {
  res.cookie(ACCESS_COOKIE, session.accessToken, {
    ...cookieBase(env),
    path: '/',
    maxAge: env.ACCESS_TOKEN_TTL_SECONDS * 1000,
  });
  res.cookie(REFRESH_COOKIE, session.refreshToken, {
    ...cookieBase(env),
    path: '/v1/auth',
    expires: session.refreshExpiresAt,
  });
}

export function clearSessionCookies(res: Response, env: Env): void {
  res.clearCookie(ACCESS_COOKIE, { ...cookieBase(env), path: '/' });
  res.clearCookie(REFRESH_COOKIE, { ...cookieBase(env), path: '/v1/auth' });
}

export function clearMfaCookie(res: Response, env: Env): void {
  res.clearCookie(MFA_COOKIE, { ...cookieBase(env), path: MFA_COOKIE_PATH });
}
