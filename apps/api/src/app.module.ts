import { DynamicModule, MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { LoggerModule } from 'nestjs-pino';
import { randomUUID } from 'node:crypto';
import { CsrfMiddleware } from './common/csrf.middleware';
import { HttpExceptionFilter } from './common/http-exception.filter';
import { ENV, type Env } from './config/env';
import { DatabaseModule } from './db/database.module';
import { AuditModule } from './modules/audit';
import { CatalogModule } from './modules/catalog';
import { CatalogImportModule } from './modules/catalog-import';
import { HealthModule } from './modules/health/health.module';
import { IdentityModule } from './modules/identity';
import { InventoryModule } from './modules/inventory';
import { MailModule } from './modules/mail';
import { OnboardingModule } from './modules/onboarding/onboarding.module';
import { PlatformModule } from './modules/platform';
import { PurchasingModule } from './modules/purchasing';
import { ReportsModule } from './modules/reports';
import { OpenApiController } from './openapi/openapi.controller';
import { SalesModule } from './modules/sales';
import { ReplenishmentModule } from './modules/replenishment';
import { DashboardModule } from './modules/dashboard/dashboard.module';
import { CountsModule } from './modules/counts';
import { TransfersModule } from './modules/transfers';

@Module({})
export class AppModule implements NestModule {
  static forRoot(env: Env): DynamicModule {
    return {
      module: AppModule,
      global: true,
      imports: [
        LoggerModule.forRoot({
          pinoHttp: {
            level: env.NODE_ENV === 'test' ? 'silent' : env.LOG_LEVEL,
            genReqId: (req, res) => {
              const incoming = req.headers['x-request-id'];
              const id =
                typeof incoming === 'string' && /^[\w-]{8,64}$/.test(incoming)
                  ? incoming
                  : randomUUID();
              res.setHeader('x-request-id', id);
              return id;
            },
            // Query strings can carry personal data (for example a customer search by phone),
            // so request logs keep only the path (ASVS V16.2).
            serializers: {
              req: (req: { url?: string; query?: unknown; params?: unknown }) => ({
                ...req,
                url: typeof req.url === 'string' ? req.url.split('?')[0] : req.url,
                query: undefined,
                params: undefined,
              }),
            },
            // Never log credentials, tokens or cookies.
            redact: {
              paths: [
                'req.headers.authorization',
                'req.headers.cookie',
                'res.headers["set-cookie"]',
                '*.password',
                '*.newPassword',
                '*.token',
                '*.refreshToken',
                '*.accessToken',
                'req.headers["idempotency-key"]',
              ],
              censor: '[redacted]',
            },
            transport:
              env.NODE_ENV === 'development'
                ? { target: 'pino-pretty', options: { singleLine: true } }
                : undefined,
          },
        }),
        ThrottlerModule.forRoot({
          throttlers: [{ name: 'default', ttl: 60_000, limit: 300 }],
          // Integration tests sign up many shops from one address.
          skipIf: () => env.NODE_ENV === 'test',
        }),
        DatabaseModule,
        PlatformModule,
        AuditModule,
        MailModule,
        IdentityModule,
        CatalogModule,
        CatalogImportModule,
        InventoryModule,
        OnboardingModule,
        PurchasingModule,
        ReportsModule,
        SalesModule,
        ReplenishmentModule,
        DashboardModule,
        CountsModule,
        TransfersModule,
        HealthModule,
      ],
      controllers: [OpenApiController],
      providers: [
        { provide: ENV, useValue: env },
        { provide: APP_GUARD, useClass: ThrottlerGuard },
        { provide: APP_FILTER, useClass: HttpExceptionFilter },
      ],
      exports: [ENV],
    };
  }

  configure(consumer: MiddlewareConsumer): void {
    consumer.apply(CsrfMiddleware).forRoutes('*path');
  }
}
