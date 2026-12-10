import 'reflect-metadata';
import { INestApplication } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import cookieParser from 'cookie-parser';
import { json } from 'express';
import helmet from 'helmet';
import { Logger } from 'nestjs-pino';
import { AppModule } from './app.module';
import { CSRF_HEADER } from './common/csrf.middleware';
import type { Env } from './config/env';

/** Builds the HTTP app with its security middleware. Shared by main.ts and the tests. */
export async function createApp(env: Env): Promise<INestApplication> {
  const app = await NestFactory.create<NestExpressApplication>(AppModule.forRoot(env), {
    bufferLogs: true,
  });
  app.useLogger(app.get(Logger));
  app.set('trust proxy', env.TRUST_PROXY_HOPS);
  app.disable('x-powered-by');
  app.use(helmet());
  app.use(cookieParser());
  // Spreadsheet imports carry up to 2 MB of CSV text; every other route stays at 1 MB.
  app.use('/v1/catalog/import', json({ limit: '3mb' }));
  app.useBodyParser('json', { limit: '1mb' });
  app.enableCors({
    origin: env.CORS_ORIGINS,
    credentials: true,
    allowedHeaders: ['content-type', 'idempotency-key', 'if-match', 'x-request-id', CSRF_HEADER],
    exposedHeaders: ['x-request-id', 'idempotent-replayed', 'etag'],
    maxAge: 600,
  });
  app.enableShutdownHooks();
  return app;
}
