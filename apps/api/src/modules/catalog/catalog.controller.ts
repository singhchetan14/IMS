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
  addVariantsSchema,
  type AddVariantsInput,
  assignBarcodesSchema,
  type AssignBarcodesInput,
  createStyleSchema,
  type CreateStyleInput,
  labelsQuerySchema,
  type LabelsQuery,
  listStylesQuerySchema,
  updateStyleSchema,
  type UpdateStyleInput,
  updateVariantSchema,
  type UpdateVariantInput,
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
import { ZodValidationPipe } from '../../common/zod-validation.pipe';
import { CatalogService } from './catalog.service';

const listQuery = listStylesQuerySchema;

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
  async get(
    @CurrentUser() user: AuthUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    const style = await this.catalog.getStyle(user, id);
    res.setHeader('ETag', style.etag);
    return { style };
  }

  /** Edit or archive a style. Requires If-Match with the ETag from the last read. */
  @Patch('styles/:id')
  @RequirePermissions('catalog:write')
  async update(
    @CurrentUser() user: AuthUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body(new ZodValidationPipe(updateStyleSchema)) body: UpdateStyleInput,
    @Headers('if-match') ifMatch: string | undefined,
    @Meta() meta: RequestMeta,
    @Res({ passthrough: true }) res: Response,
  ) {
    const style = await this.catalog.updateStyle(user, id, body, ifMatch, meta);
    res.setHeader('ETag', style.etag);
    return { style };
  }

  @Post('styles/:id/variants')
  @RequirePermissions('catalog:write')
  async addVariants(
    @CurrentUser() user: AuthUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body(new ZodValidationPipe(addVariantsSchema)) body: AddVariantsInput,
    @Meta() meta: RequestMeta,
  ) {
    return { variants: await this.catalog.addVariants(user, id, body, meta) };
  }

  /** Edit or archive one size/colour. Requires If-Match with the variant's ETag. */
  @Patch('variants/:id')
  @RequirePermissions('catalog:write')
  async updateVariant(
    @CurrentUser() user: AuthUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body(new ZodValidationPipe(updateVariantSchema)) body: UpdateVariantInput,
    @Headers('if-match') ifMatch: string | undefined,
    @Meta() meta: RequestMeta,
    @Res({ passthrough: true }) res: Response,
  ) {
    const variant = await this.catalog.updateVariant(user, id, body, ifMatch, meta);
    res.setHeader('ETag', variant.etag);
    return { variant };
  }

  @Post('barcodes/assign')
  @HttpCode(200)
  @RequirePermissions('catalog:write')
  async assignBarcodes(
    @CurrentUser() user: AuthUser,
    @Body(new ZodValidationPipe(assignBarcodesSchema)) body: AssignBarcodesInput,
    @Meta() meta: RequestMeta,
  ) {
    return this.catalog.assignBarcodes(user, body.variantIds, meta);
  }

  @Get('labels')
  @RequirePermissions('catalog:read')
  async labels(
    @CurrentUser() user: AuthUser,
    @Query(new ZodValidationPipe(labelsQuerySchema)) q: LabelsQuery,
  ) {
    return { items: await this.catalog.labels(user, q.variantIds, q.copies) };
  }

  @Get('lookup/:code')
  @RequirePermissions('catalog:read')
  async lookup(@CurrentUser() user: AuthUser, @Param('code') code: string) {
    return { variant: await this.catalog.findByBarcode(user, code.slice(0, 64)) };
  }
}
