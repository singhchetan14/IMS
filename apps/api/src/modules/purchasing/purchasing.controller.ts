import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Res,
} from '@nestjs/common';
import {
  createPurchaseOrderSchema,
  type CreatePurchaseOrderInput,
  createSupplierSchema,
  type CreateSupplierInput,
  idempotencyKeySchema,
  PURCHASE_ORDER_STATUSES,
  receivePurchaseOrderSchema,
  type ReceivePurchaseOrderInput,
  updateSupplierSchema,
  type UpdateSupplierInput,
} from '@ims/shared';
import type { Response } from 'express';
import { z } from 'zod';
import {
  type AuthUser,
  CurrentUser,
  Meta,
  type RequestMeta,
  RequirePermissions,
} from '../../common/auth-context';
import { AppError } from '../../common/errors';
import { ZodValidationPipe } from '../../common/zod-validation.pipe';
import { PurchasingService } from './purchasing.service';

const supplierQuery = z.object({
  q: z.string().trim().max(100).optional(),
  includeInactive: z
    .enum(['true', 'false'])
    .default('false')
    .transform((v) => v === 'true'),
  limit: z.coerce.number().int().min(1).max(200).default(100),
});

const orderQuery = z.object({
  status: z.enum(PURCHASE_ORDER_STATUSES).optional(),
  supplierId: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});

const uuid = new ParseUUIDPipe();

@Controller('v1/purchasing')
export class PurchasingController {
  constructor(private readonly purchasing: PurchasingService) {}

  @Get('suppliers')
  @RequirePermissions('purchasing:read')
  async suppliers(
    @CurrentUser() user: AuthUser,
    @Query(new ZodValidationPipe(supplierQuery)) q: z.infer<typeof supplierQuery>,
  ) {
    return { items: await this.purchasing.listSuppliers(user, q) };
  }

  @Post('suppliers')
  @RequirePermissions('purchasing:manage')
  async createSupplier(
    @CurrentUser() user: AuthUser,
    @Body(new ZodValidationPipe(createSupplierSchema)) body: CreateSupplierInput,
    @Meta() meta: RequestMeta,
  ) {
    return { supplier: await this.purchasing.createSupplier(user, body, meta) };
  }

  @Get('suppliers/:id')
  @RequirePermissions('purchasing:read')
  async supplier(@CurrentUser() user: AuthUser, @Param('id', uuid) id: string) {
    return { supplier: await this.purchasing.getSupplier(user, id) };
  }

  @Patch('suppliers/:id')
  @RequirePermissions('purchasing:manage')
  async updateSupplier(
    @CurrentUser() user: AuthUser,
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(updateSupplierSchema)) body: UpdateSupplierInput,
    @Meta() meta: RequestMeta,
  ) {
    return { supplier: await this.purchasing.updateSupplier(user, id, body, meta) };
  }

  @Post('suppliers/:id/deactivate')
  @HttpCode(200)
  @RequirePermissions('purchasing:manage')
  async deactivateSupplier(
    @CurrentUser() user: AuthUser,
    @Param('id', uuid) id: string,
    @Meta() meta: RequestMeta,
  ) {
    return { supplier: await this.purchasing.updateSupplier(user, id, { active: false }, meta) };
  }

  @Get('orders')
  @RequirePermissions('purchasing:read')
  async orders(
    @CurrentUser() user: AuthUser,
    @Query(new ZodValidationPipe(orderQuery)) q: z.infer<typeof orderQuery>,
  ) {
    return { items: await this.purchasing.listOrders(user, q) };
  }

  @Post('orders')
  @RequirePermissions('purchasing:manage')
  async createOrder(
    @CurrentUser() user: AuthUser,
    @Body(new ZodValidationPipe(createPurchaseOrderSchema)) body: CreatePurchaseOrderInput,
    @Meta() meta: RequestMeta,
  ) {
    return { order: await this.purchasing.createOrder(user, body, meta) };
  }

  @Get('orders/:id')
  @RequirePermissions('purchasing:read')
  async order(@CurrentUser() user: AuthUser, @Param('id', uuid) id: string) {
    return { order: await this.purchasing.getOrder(user, id) };
  }

  @Post('orders/:id/place')
  @HttpCode(200)
  @RequirePermissions('purchasing:manage')
  async place(
    @CurrentUser() user: AuthUser,
    @Param('id', uuid) id: string,
    @Meta() meta: RequestMeta,
  ) {
    return { order: await this.purchasing.markOrdered(user, id, meta) };
  }

  @Post('orders/:id/cancel')
  @HttpCode(200)
  @RequirePermissions('purchasing:manage')
  async cancel(
    @CurrentUser() user: AuthUser,
    @Param('id', uuid) id: string,
    @Meta() meta: RequestMeta,
  ) {
    return { order: await this.purchasing.cancel(user, id, meta) };
  }

  /**
   * Receives a delivery against the order. Requires an Idempotency-Key header, so a retry
   * after a timeout never adds the stock twice.
   */
  @Post('orders/:id/receipts')
  @HttpCode(201)
  @RequirePermissions('inventory:receive')
  async receive(
    @CurrentUser() user: AuthUser,
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(receivePurchaseOrderSchema)) body: ReceivePurchaseOrderInput,
    @Headers('idempotency-key') rawKey: string | undefined,
    @Meta() meta: RequestMeta,
    @Res({ passthrough: true }) res: Response,
  ) {
    const key = idempotencyKeySchema.safeParse(rawKey);
    if (!key.success) {
      throw new AppError(
        'IDEMPOTENCY_KEY_REQUIRED',
        'Send an Idempotency-Key header (8–100 characters)',
        400,
      );
    }
    const result = await this.purchasing.receive(user, id, body, key.data, meta);
    if (result.replayed) {
      res.status(200);
      res.setHeader('Idempotent-Replayed', 'true');
    }
    return result;
  }
}
