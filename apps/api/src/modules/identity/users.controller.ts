import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import {
  createUserSchema,
  type CreateUserInput,
  updateUserSchema,
  type UpdateUserInput,
} from '@ims/shared';
import {
  type AuthUser,
  CurrentUser,
  Meta,
  type RequestMeta,
  RequirePermissions,
} from '../../common/auth-context';
import { AppError } from '../../common/errors';
import { ZodValidationPipe } from '../../common/zod-validation.pipe';
import { InventoryService } from '../inventory';
import { IdentityService } from './identity.service';

@Controller('v1/users')
export class UsersController {
  constructor(
    private readonly identity: IdentityService,
    private readonly inventory: InventoryService,
  ) {}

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
    if (body.locationIds?.length) await this.assertKnownLocations(user, body.locationIds);
    return { user: await this.identity.createUser(user, body, meta) };
  }

  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Patch(':id')
  @RequirePermissions('users:manage')
  async update(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(updateUserSchema)) body: UpdateUserInput,
    @Meta() meta: RequestMeta,
  ) {
    if (body.locationIds?.length) await this.assertKnownLocations(user, body.locationIds);
    return { user: await this.identity.updateUser(user, id, body, meta) };
  }

  @Post(':id/deactivate')
  @HttpCode(200)
  @RequirePermissions('users:manage')
  async deactivate(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Meta() meta: RequestMeta,
  ) {
    return { user: await this.identity.setActive(user, id, false, meta) };
  }

  @Post(':id/reactivate')
  @HttpCode(200)
  @RequirePermissions('users:manage')
  async reactivate(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Meta() meta: RequestMeta,
  ) {
    return { user: await this.identity.setActive(user, id, true, meta) };
  }

  /** Signs a staff member out everywhere (lost phone, shared till left signed in). */
  @Post(':id/sessions/revoke')
  @HttpCode(204)
  @RequirePermissions('users:manage')
  async revokeSessions(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Meta() meta: RequestMeta,
  ): Promise<void> {
    await this.identity.revokeSessions(user, id, meta);
  }

  /** Outlets must exist and be inside the caller's own scope. */
  private async assertKnownLocations(user: AuthUser, locationIds: string[]): Promise<void> {
    const known = new Set(await this.inventory.knownLocationIds(user, locationIds));
    const unknown = locationIds.findIndex((id) => !known.has(id));
    if (unknown >= 0) {
      throw new AppError('VALIDATION_FAILED', 'Unknown outlet', 400, [
        { path: `locationIds.${unknown}`, message: 'No such outlet' },
      ]);
    }
  }
}
