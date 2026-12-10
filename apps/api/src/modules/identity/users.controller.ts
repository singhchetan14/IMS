import { Body, Controller, Get, Post } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { createUserSchema, type CreateUserInput } from '@ims/shared';
import {
  type AuthUser,
  CurrentUser,
  Meta,
  type RequestMeta,
  RequirePermissions,
} from '../../common/auth-context';
import { ZodValidationPipe } from '../../common/zod-validation.pipe';
import { IdentityService } from './identity.service';

@Controller('v1/users')
export class UsersController {
  constructor(private readonly identity: IdentityService) {}

  @Get()
  @RequirePermissions('users:read')
  async list(@CurrentUser() user: AuthUser) {
    return { items: await this.identity.listUsers(user) };
  }

  // Heavy or sensitive writes get a tighter per-client limit than the default.
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post()
  @RequirePermissions('users:manage')
  async create(
    @CurrentUser() user: AuthUser,
    @Body(new ZodValidationPipe(createUserSchema)) body: CreateUserInput,
    @Meta() meta: RequestMeta,
  ) {
    return { user: await this.identity.createUser(user, body, meta) };
  }
}
