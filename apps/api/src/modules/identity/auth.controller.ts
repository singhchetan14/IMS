import { Body, Controller, Get, HttpCode, Inject, Post, Req, Res } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { loginSchema, type LoginInput, type SessionUser } from '@ims/shared';
import type { CookieOptions, Response } from 'express';
import {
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
import { IdentityService, type Session } from './identity.service';

/** Sign-in endpoints get a much tighter rate limit than the rest of the API. */
const AUTH_LIMIT = { default: { limit: 10, ttl: 60_000 } };

@Controller('v1/auth')
export class AuthController {
  constructor(
    private readonly identity: IdentityService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  @Public()
  @Throttle(AUTH_LIMIT)
  @Post('login')
  @HttpCode(200)
  async login(
    @Body(new ZodValidationPipe(loginSchema)) body: LoginInput,
    @Meta() meta: RequestMeta,
    @Res({ passthrough: true }) res: Response,
  ): Promise<{ user: SessionUser }> {
    const session = await this.identity.login(body.tenantSlug, body.email, body.password, meta);
    setSessionCookies(res, session, this.env);
    return { user: session.user };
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
  async me(@CurrentUser() user: AuthUser): Promise<{ user: SessionUser }> {
    return { user: await this.identity.me(user) };
  }
}

function cookieBase(env: Env): CookieOptions {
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
