import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { createStyleSchema, type CreateStyleInput } from '@ims/shared';
import { z } from 'zod';
import {
  type AuthUser,
  CurrentUser,
  Meta,
  type RequestMeta,
  RequirePermissions,
} from '../../common/auth-context';
import { ZodValidationPipe } from '../../common/zod-validation.pipe';
import { CatalogService } from './catalog.service';

const listQuery = z.object({
  q: z.string().trim().max(100).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});

@Controller('v1/catalog')
export class CatalogController {
  constructor(private readonly catalog: CatalogService) {}

  @Post('styles')
  @RequirePermissions('catalog:write')
  async create(
    @CurrentUser() user: AuthUser,
    @Body(new ZodValidationPipe(createStyleSchema)) body: CreateStyleInput,
    @Meta() meta: RequestMeta,
  ) {
    return { style: await this.catalog.createStyle(user, body, meta) };
  }

  @Get('styles')
  @RequirePermissions('catalog:read')
  async list(
    @CurrentUser() user: AuthUser,
    @Query(new ZodValidationPipe(listQuery)) q: z.infer<typeof listQuery>,
  ) {
    return { items: await this.catalog.listStyles(user, q) };
  }

  @Get('styles/:id')
  @RequirePermissions('catalog:read')
  async get(@CurrentUser() user: AuthUser, @Param('id', new ParseUUIDPipe()) id: string) {
    return { style: await this.catalog.getStyle(user, id) };
  }

  @Get('lookup/:code')
  @RequirePermissions('catalog:read')
  async lookup(@CurrentUser() user: AuthUser, @Param('code') code: string) {
    return { variant: await this.catalog.findByBarcode(user, code.slice(0, 64)) };
  }
}
