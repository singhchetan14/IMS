import { Body, Controller, Headers, HttpCode, Post, Res } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import {
  importCommitSchema,
  type ImportCommitInput,
  importPreviewSchema,
  type ImportPreviewInput,
} from '@ims/shared';
import type { Response } from 'express';
import {
  type AuthUser,
  CurrentUser,
  Meta,
  type RequestMeta,
  RequirePermissions,
} from '../../common/auth-context';
import { markReplay, requireIdempotencyKey } from '../../common/idempotency';
import { ZodValidationPipe } from '../../common/zod-validation.pipe';
import { CatalogImportService } from './catalog-import.service';

@Controller('v1/catalog/import')
export class CatalogImportController {
  constructor(private readonly imports: CatalogImportService) {}

  /** Parses the file, suggests a column mapping and reports problems per line. Saves nothing. */
  // Heavy or sensitive writes get a tighter per-client limit than the default.
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post('preview')
  @HttpCode(200)
  @RequirePermissions('catalog:write')
  preview(
    @CurrentUser() user: AuthUser,
    @Body(new ZodValidationPipe(importPreviewSchema)) body: ImportPreviewInput,
  ) {
    return this.imports.preview(user, body);
  }

  /** Imports the file in one transaction. Requires an Idempotency-Key header. */
  // Heavy or sensitive writes get a tighter per-client limit than the default.
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post('commit')
  @HttpCode(201)
  @RequirePermissions('catalog:write')
  async commit(
    @CurrentUser() user: AuthUser,
    @Body(new ZodValidationPipe(importCommitSchema)) body: ImportCommitInput,
    @Headers('idempotency-key') rawKey: string | undefined,
    @Meta() meta: RequestMeta,
    @Res({ passthrough: true }) res: Response,
  ) {
    const key = requireIdempotencyKey(rawKey);
    const result = await this.imports.commit(user, body, key, meta);
    markReplay(res, result.replayed);
    return result;
  }
}
