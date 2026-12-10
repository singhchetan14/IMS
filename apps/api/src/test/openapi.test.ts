import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { serializeOpenApi } from '../openapi/document';
import { ROUTES } from '../openapi/routes';
import { startApp } from './harness';

interface Layer {
  route?: { path: string; methods: Record<string, boolean> };
}

describe('OpenAPI contract', () => {
  let app: INestApplication;
  beforeAll(async () => {
    app = await startApp();
  });
  afterAll(async () => {
    await app.close();
  });

  it('documents every route the API registers, and nothing else', () => {
    const express = app.getHttpAdapter().getInstance() as { router: { stack: Layer[] } };
    const registered = express.router.stack
      // Nest adds a catch-all for unknown routes (404); it is not an endpoint.
      .filter((l) => l.route && l.route.path !== '/{*splat}')
      .flatMap((l) =>
        Object.keys(l.route!.methods)
          .filter((m) => m !== '_all')
          .map((m) => `${m.toUpperCase()} ${l.route!.path}`),
      )
      .sort();
    const documented = ROUTES.map((r) => `${r.method.toUpperCase()} ${r.path}`).sort();
    expect(registered, 'Add new routes to src/openapi/routes.ts').toEqual(documented);
  });

  it('marks as public exactly the routes that need no session', async () => {
    for (const route of ROUTES.filter((r) => !r.public && r.method === 'get')) {
      const path = route.path.replace(/:([a-z]+)/gi, '00000000-0000-7000-8000-000000000000');
      const res = await request(app.getHttpServer()).get(path);
      expect(res.status, `${route.method} ${route.path}`).toBe(401);
    }
  });

  it('serves the document without signing in', async () => {
    const res = await request(app.getHttpServer()).get('/v1/openapi.json').expect(200);
    expect(res.body.openapi).toBe('3.1.0');
    expect(res.body.paths['/v1/inventory/movements'].post.parameters).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: 'Idempotency-Key', required: true }),
      ]),
    );
    expect(res.body.paths['/v1/catalog/styles/{id}'].get.parameters[0]).toMatchObject({
      in: 'path',
      name: 'id',
    });
  });

  it('matches the committed docs/openapi.json (run `pnpm --filter @ims/api openapi`)', () => {
    const committed = readFileSync(
      path.resolve(__dirname, '../../../../docs/openapi.json'),
      'utf8',
    );
    expect(committed).toBe(serializeOpenApi());
  });
});
