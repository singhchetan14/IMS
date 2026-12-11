import {
  Body,
  Controller,
  Get,
  Headers,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Res,
} from '@nestjs/common';
import {
  createCustomerSchema,
  type CreateCustomerInput,
  createReturnSchema,
  type CreateReturnInput,
  createSaleSchema,
  type CreateSaleInput,
  idempotencyKeySchema,
  updateCustomerSchema,
  type UpdateCustomerInput,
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
import { CustomersService } from './customers.service';
import { SalesService } from './sales.service';

const listSalesQuery = z.object({
  limit: z.coerce.number().int().min(1).max(200).default(50),
  beforeSeq: z.coerce.number().int().min(1).optional(),
  customerId: z.uuid().optional(),
});
const listCustomersQuery = z.object({
  q: z.string().trim().max(100).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});

function requireIdempotencyKey(raw: string | undefined): string {
  const key = idempotencyKeySchema.safeParse(raw);
  if (!key.success) {
    throw new AppError(
      'IDEMPOTENCY_KEY_REQUIRED',
      'Send an Idempotency-Key header (8–100 characters)',
      400,
    );
  }
  return key.data;
}

@Controller('v1/sales')
export class SalesController {
  constructor(private readonly sales: SalesService) {}

  /** Completes a till sale. Retrying with the same Idempotency-Key returns the same sale. */
  @Post()
  @RequirePermissions('sales:create', 'inventory:sell')
  async create(
    @CurrentUser() user: AuthUser,
    @Body(new ZodValidationPipe(createSaleSchema)) body: CreateSaleInput,
    @Headers('idempotency-key') rawKey: string | undefined,
    @Meta() meta: RequestMeta,
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.sales.createSale(user, body, requireIdempotencyKey(rawKey), meta);
    if (result.replayed) {
      res.status(200);
      res.setHeader('Idempotent-Replayed', 'true');
    }
    return result;
  }

  @Get()
  @RequirePermissions('sales:read')
  async list(
    @CurrentUser() user: AuthUser,
    @Query(new ZodValidationPipe(listSalesQuery)) q: z.infer<typeof listSalesQuery>,
  ) {
    const items = await this.sales.listSales(user, q);
    const last = items.at(-1);
    return { items, nextBeforeSeq: items.length === q.limit && last ? last.seq : null };
  }

  @Get(':id')
  @RequirePermissions('sales:read')
  async get(@CurrentUser() user: AuthUser, @Param('id', new ParseUUIDPipe()) id: string) {
    return { sale: await this.sales.getSale(user, id) };
  }

  @Get(':id/receipt')
  @RequirePermissions('sales:read')
  async receipt(@CurrentUser() user: AuthUser, @Param('id', new ParseUUIDPipe()) id: string) {
    return { receipt: await this.sales.receipt(user, id) };
  }

  /** Returns and size exchanges, settled for the difference only. */
  @Post(':id/returns')
  @RequirePermissions('sales:return')
  async createReturn(
    @CurrentUser() user: AuthUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body(new ZodValidationPipe(createReturnSchema)) body: CreateReturnInput,
    @Headers('idempotency-key') rawKey: string | undefined,
    @Meta() meta: RequestMeta,
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.sales.createReturn(
      user,
      id,
      body,
      requireIdempotencyKey(rawKey),
      meta,
    );
    if (result.replayed) {
      res.status(200);
      res.setHeader('Idempotent-Replayed', 'true');
    }
    return result;
  }
}

@Controller('v1/customers')
export class CustomersController {
  constructor(private readonly customers: CustomersService) {}

  @Post()
  @RequirePermissions('customers:manage')
  async create(
    @CurrentUser() user: AuthUser,
    @Body(new ZodValidationPipe(createCustomerSchema)) body: CreateCustomerInput,
    @Meta() meta: RequestMeta,
  ) {
    return { customer: await this.customers.create(user, body, meta) };
  }

  @Get()
  @RequirePermissions('customers:read')
  async list(
    @CurrentUser() user: AuthUser,
    @Query(new ZodValidationPipe(listCustomersQuery)) q: z.infer<typeof listCustomersQuery>,
  ) {
    return { items: await this.customers.list(user, q) };
  }

  @Get(':id')
  @RequirePermissions('customers:read')
  async get(@CurrentUser() user: AuthUser, @Param('id', new ParseUUIDPipe()) id: string) {
    return { customer: await this.customers.get(user, id) };
  }

  @Patch(':id')
  @RequirePermissions('customers:manage')
  async update(
    @CurrentUser() user: AuthUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body(new ZodValidationPipe(updateCustomerSchema)) body: UpdateCustomerInput,
    @Meta() meta: RequestMeta,
  ) {
    return { customer: await this.customers.update(user, id, body, meta) };
  }
}
