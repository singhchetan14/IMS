import { Controller, Get, HttpCode, ServiceUnavailableException } from '@nestjs/common';
import { SkipThrottle } from '@nestjs/throttler';
import { Public } from '../../common/auth-context';
import { DatabaseService } from '../../db/database.service';

/** Liveness and readiness probes for Docker, Kubernetes or a cloud load balancer. */
@Controller('health')
@Public()
@SkipThrottle()
export class HealthController {
  constructor(private readonly db: DatabaseService) {}

  @Get('live')
  @HttpCode(200)
  live() {
    return { status: 'ok' };
  }

  @Get('ready')
  async ready() {
    try {
      await this.db.ping();
      return { status: 'ok', database: 'up' };
    } catch {
      throw new ServiceUnavailableException('Database unavailable');
    }
  }
}
