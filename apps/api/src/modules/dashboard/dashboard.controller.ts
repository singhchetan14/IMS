import { Controller, Get, Query } from '@nestjs/common';
import { dashboardQuerySchema } from '@ims/shared';
import type { z } from 'zod';
import { type AuthUser, CurrentUser, RequirePermissions } from '../../common/auth-context';
import { ZodValidationPipe } from '../../common/zod-validation.pipe';
import { DashboardService } from './dashboard.service';

@Controller('v1/dashboard')
export class DashboardController {
  constructor(private readonly dashboard: DashboardService) {}

  /** Cards for the owner's home screen. Sales and purchasing cards need their read permissions. */
  @Get('today')
  @RequirePermissions('inventory:read')
  today(
    @CurrentUser() user: AuthUser,
    @Query(new ZodValidationPipe(dashboardQuerySchema)) q: z.infer<typeof dashboardQuerySchema>,
  ) {
    return this.dashboard.today(user, q);
  }
}
