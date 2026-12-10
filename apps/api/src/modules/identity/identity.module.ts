import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { JwtModule } from '@nestjs/jwt';
import { ENV, type Env } from '../../config/env';
import { InventoryModule } from '../inventory';
import { AuthController } from './auth.controller';
import { AuthGuard } from './auth.guard';
import { IdentityService } from './identity.service';
import { MfaController } from './mfa.controller';
import { MfaService } from './mfa.service';
import { PasswordPolicyService } from './password-policy.service';
import { PasswordService } from './password.service';
import { SessionStateService } from './session-state.service';
import { TokenService } from './token.service';
import { UsersController } from './users.controller';
import { EmailVerificationService } from './email-verification.service';

@Module({
  imports: [
    InventoryModule,
    JwtModule.registerAsync({
      inject: [ENV],
      useFactory: (env: Env) => ({ secret: env.JWT_SECRET }),
    }),
  ],
  controllers: [AuthController, MfaController, UsersController],
  providers: [
    IdentityService,
    PasswordService,
    PasswordPolicyService,
    TokenService,
    EmailVerificationService,
    SessionStateService,
    MfaService,
    { provide: APP_GUARD, useClass: AuthGuard },
  ],
  exports: [IdentityService, EmailVerificationService],
})
export class IdentityModule {}
