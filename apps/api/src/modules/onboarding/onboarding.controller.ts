import { Body, Controller, Inject, Post, Res } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { registerTenantSchema, type RegisterTenantInput, type SessionUser } from '@ims/shared';
import type { Response } from 'express';
import { uuidv7 } from 'uuidv7';
import { Meta, Public, type RequestMeta } from '../../common/auth-context';
import { ZodValidationPipe } from '../../common/zod-validation.pipe';
import { ENV, type Env } from '../../config/env';
import { DatabaseService } from '../../db/database.service';
import { EmailVerificationService, IdentityService, setSessionCookies } from '../identity';
import { InventoryService, type Location } from '../inventory';

/**
 * Sign-up: creates the shop (tenant), its owner and a first store in one transaction,
 * then signs the owner in. Goal from the plan: selling within 15 minutes of sign-up.
 * With EMAIL_VERIFICATION=on the owner is emailed a link instead, and signs in after opening it.
 */
@Controller('v1/onboarding')
export class OnboardingController {
  constructor(
    private readonly db: DatabaseService,
    private readonly identity: IdentityService,
    private readonly inventory: InventoryService,
    private readonly emailVerification: EmailVerificationService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  @Public()
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @Post('signup')
  async signup(
    @Body(new ZodValidationPipe(registerTenantSchema)) body: RegisterTenantInput,
    @Meta() meta: RequestMeta,
    @Res({ passthrough: true }) res: Response,
  ): Promise<
    | { user: SessionUser; location: Location }
    | { verificationRequired: true; email: string; tenantSlug: string }
  > {
    const tenantId = uuidv7();
    if (this.emailVerification.required) {
      const message = await this.db.withTenant(tenantId, async (tx) => {
        const owner = await this.identity.createTenantWithOwner(tx, { tenantId, ...body }, meta);
        await this.inventory.createLocationInTx(
          tx,
          { id: owner.id, tenantId },
          { code: 'MAIN', name: body.businessName, type: 'store' },
          meta,
        );
        return this.emailVerification.issueInTx(
          tx,
          { id: owner.id, tenantId, email: body.email, name: body.ownerName },
          meta,
        );
      });
      await this.emailVerification.deliver(message);
      return { verificationRequired: true, email: body.email, tenantSlug: body.tenantSlug };
    }
    const { session, location } = await this.db.withTenant(tenantId, async (tx) => {
      const owner = await this.identity.createTenantWithOwner(tx, { tenantId, ...body }, meta);
      const location = await this.inventory.createLocationInTx(
        tx,
        { id: owner.id, tenantId },
        { code: 'MAIN', name: body.businessName, type: 'store' },
        meta,
      );
      const session = await this.identity.startSession(tx, owner, meta);
      return { session, location };
    });
    setSessionCookies(res, session, this.env);
    return { user: session.user, location };
  }
}
