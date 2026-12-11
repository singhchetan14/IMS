import { Body, Controller, HttpCode, Inject, Post, Req, Res } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import {
  mfaCodeSchema,
  type MfaCodeInput,
  mfaVerifySchema,
  type MfaVerifyInput,
  type SessionUser,
} from '@ims/shared';
import type { Response } from 'express';
import {
  AllowDuringMfaEnrolment,
  type AuthedRequest,
  type AuthUser,
  CurrentUser,
  Meta,
  Public,
  type RequestMeta,
} from '../../common/auth-context';
import { ZodValidationPipe } from '../../common/zod-validation.pipe';
import { ENV, type Env } from '../../config/env';
import { AUTH_LIMIT, clearMfaCookie, MFA_COOKIE, setSessionCookies } from './auth.controller';
import { MfaService, type TotpSetup } from './mfa.service';

/** Two-factor sign-in: set-up and removal for the signed-in user, and the second sign-in step. */
@Controller('v1/auth/mfa')
@AllowDuringMfaEnrolment()
export class MfaController {
  constructor(
    private readonly mfa: MfaService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  @Throttle(AUTH_LIMIT)
  @Post('totp/setup')
  @HttpCode(200)
  setup(@CurrentUser() user: AuthUser, @Meta() meta: RequestMeta): Promise<TotpSetup> {
    return this.mfa.setup(user, meta);
  }

  @Throttle(AUTH_LIMIT)
  @Post('totp/confirm')
  @HttpCode(200)
  confirm(
    @CurrentUser() user: AuthUser,
    @Body(new ZodValidationPipe(mfaCodeSchema)) body: MfaCodeInput,
    @Meta() meta: RequestMeta,
  ): Promise<{ recoveryCodes: string[] }> {
    return this.mfa.confirm(user, body.code, meta);
  }

  @Throttle(AUTH_LIMIT)
  @Post('disable')
  @HttpCode(204)
  async disable(
    @CurrentUser() user: AuthUser,
    @Body(new ZodValidationPipe(mfaCodeSchema)) body: MfaCodeInput,
    @Meta() meta: RequestMeta,
  ): Promise<void> {
    await this.mfa.disable(user, body.code, meta);
  }

  /** Completes sign-in with an authenticator code or a recovery code. */
  @Public()
  @Throttle(AUTH_LIMIT)
  @Post('verify')
  @HttpCode(200)
  async verify(
    @Req() req: AuthedRequest,
    @Body(new ZodValidationPipe(mfaVerifySchema)) body: MfaVerifyInput,
    @Meta() meta: RequestMeta,
    @Res({ passthrough: true }) res: Response,
  ): Promise<{ user: SessionUser }> {
    const session = await this.mfa.verify(
      req.cookies?.[MFA_COOKIE] as string | undefined,
      body,
      meta,
    );
    clearMfaCookie(res, this.env);
    setSessionCookies(res, session, this.env);
    return { user: session.user };
  }
}
