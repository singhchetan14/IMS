import { Controller, Get, Query } from '@nestjs/common';
import { z } from 'zod';
import { type AuthUser, CurrentUser, RequirePermissions } from '../../common/auth-context';
import { ZodValidationPipe } from '../../common/zod-validation.pipe';
import { AuditService } from './audit.service';

const listQuery = z.object({
  limit: z.coerce.number().int().min(1).max(200).default(50),
  afterSeq: z.coerce.number().int().min(0).optional(),
});

@Controller('v1/audit')
export class AuditController {
  constructor(private readonly audit: AuditService) {}

  @Get('events')
  @RequirePermissions('audit:read')
  async list(
    @CurrentUser() user: AuthUser,
    @Query(new ZodValidationPipe(listQuery)) query: z.infer<typeof listQuery>,
  ) {
    const items = await this.audit.list(user.tenantId, query);
    const last = items.at(-1);
    return { items, nextAfterSeq: items.length === query.limit && last ? last.seq : null };
  }

  @Get('verify')
  @RequirePermissions('audit:read')
  verify(@CurrentUser() user: AuthUser) {
    return this.audit.verify(user.tenantId);
  }
}
