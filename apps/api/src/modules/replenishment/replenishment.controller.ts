import { Body, Controller, Get, HttpCode, Post, Put, Query } from '@nestjs/common';
import {
  createDraftOrdersSchema,
  type CreateDraftOrdersInput,
  defaultRuleSchema,
  type DefaultRuleInput,
  listRulesQuerySchema,
  lowStockQuerySchema,
  setRuleSchema,
  type SetRuleInput,
  setStyleRulesSchema,
  type SetStyleRulesInput,
} from '@ims/shared';
import { z } from 'zod';
import {
  type AuthUser,
  CurrentUser,
  Meta,
  type RequestMeta,
  RequirePermissions,
} from '../../common/auth-context';
import { ZodValidationPipe } from '../../common/zod-validation.pipe';
import { ReplenishmentService } from './replenishment.service';

const removeRuleSchema = z.strictObject({ variantId: z.uuid(), locationId: z.uuid() });

@Controller('v1/replenishment')
export class ReplenishmentController {
  constructor(private readonly replenishment: ReplenishmentService) {}

  @Get('default-rule')
  @RequirePermissions('replenishment:read')
  async getDefault(@CurrentUser() user: AuthUser) {
    return { rule: await this.replenishment.getDefault(user) };
  }

  @Put('default-rule')
  @RequirePermissions('replenishment:manage')
  async setDefault(
    @CurrentUser() user: AuthUser,
    @Body(new ZodValidationPipe(defaultRuleSchema)) body: DefaultRuleInput,
    @Meta() meta: RequestMeta,
  ) {
    return { rule: await this.replenishment.setDefault(user, body, meta) };
  }

  @Get('rules')
  @RequirePermissions('replenishment:read')
  async listRules(
    @CurrentUser() user: AuthUser,
    @Query(new ZodValidationPipe(listRulesQuerySchema)) q: z.infer<typeof listRulesQuerySchema>,
  ) {
    return { items: await this.replenishment.listRules(user, q) };
  }

  @Put('rules')
  @RequirePermissions('replenishment:manage')
  async setRule(
    @CurrentUser() user: AuthUser,
    @Body(new ZodValidationPipe(setRuleSchema)) body: SetRuleInput,
    @Meta() meta: RequestMeta,
  ) {
    return { rule: await this.replenishment.setRule(user, body, meta) };
  }

  @Put('rules/style')
  @RequirePermissions('replenishment:manage')
  async setStyleRules(
    @CurrentUser() user: AuthUser,
    @Body(new ZodValidationPipe(setStyleRulesSchema)) body: SetStyleRulesInput,
    @Meta() meta: RequestMeta,
  ) {
    return { items: await this.replenishment.setStyleRules(user, body, meta) };
  }

  @Post('rules/remove')
  @HttpCode(204)
  @RequirePermissions('replenishment:manage')
  async removeRule(
    @CurrentUser() user: AuthUser,
    @Body(new ZodValidationPipe(removeRuleSchema)) body: z.infer<typeof removeRuleSchema>,
    @Meta() meta: RequestMeta,
  ): Promise<void> {
    await this.replenishment.deactivateRule(user, body.variantId, body.locationId, meta);
  }

  @Get('low-stock')
  @RequirePermissions('replenishment:read', 'inventory:read')
  async lowStock(
    @CurrentUser() user: AuthUser,
    @Query(new ZodValidationPipe(lowStockQuerySchema)) q: z.infer<typeof lowStockQuerySchema>,
  ) {
    return this.replenishment.lowStock(user, q);
  }

  @Post('draft-orders')
  @RequirePermissions('replenishment:manage', 'purchasing:manage')
  async draftOrders(
    @CurrentUser() user: AuthUser,
    @Body(new ZodValidationPipe(createDraftOrdersSchema)) body: CreateDraftOrdersInput,
    @Meta() meta: RequestMeta,
  ) {
    return this.replenishment.createDraftOrders(user, body, meta);
  }
}
