import { z } from 'zod';
import { apiErrorSchema } from './responses';
import { ROUTES, type RouteDoc } from './routes';

type JsonSchema = Record<string, unknown>;

const ERROR_TEXT: Record<number, string> = {
  400: 'The request is not valid (VALIDATION_FAILED, IDEMPOTENCY_KEY_REQUIRED)',
  401: 'Not signed in or session expired (UNAUTHENTICATED)',
  403: 'Not allowed for your role, or missing anti-forgery header (FORBIDDEN)',
  404: 'Not found in your shop (NOT_FOUND)',
  409: 'Conflicts with existing data or not enough stock (CONFLICT, INSUFFICIENT_STOCK)',
  422: 'Idempotency-Key reused with a different request (IDEMPOTENCY_KEY_REUSED)',
  412: 'The item changed since you read it; reload and retry (PRECONDITION_FAILED)',
  428: 'Send If-Match with the ETag you last read (PRECONDITION_REQUIRED)',
  429: 'Too many requests (RATE_LIMITED)',
  503: 'Service unavailable',
};

function schema(s: z.ZodType, io: 'input' | 'output'): JsonSchema {
  const json = z.toJSONSchema(s, { io, unrepresentable: 'any' }) as JsonSchema;
  delete json.$schema;
  return json;
}

function toOpenApiPath(path: string): string {
  return path.replace(/:([A-Za-z0-9_]+)/g, '{$1}');
}

function operation(route: RouteDoc): JsonSchema {
  const parameters: JsonSchema[] = [];
  for (const match of route.path.matchAll(/:([A-Za-z0-9_]+)/g)) {
    parameters.push({ name: match[1], in: 'path', required: true, schema: { type: 'string' } });
  }
  if (route.query) {
    const q = schema(route.query, 'input') as {
      properties?: Record<string, JsonSchema>;
      required?: string[];
    };
    for (const [name, s] of Object.entries(q.properties ?? {})) {
      parameters.push({
        name,
        in: 'query',
        required: q.required?.includes(name) ?? false,
        schema: s,
      });
    }
  }
  if (route.idempotent) {
    parameters.push({
      name: 'Idempotency-Key',
      in: 'header',
      required: route.idempotent === true,
      description:
        route.idempotent === true
          ? 'Unique per logical request (8–100 printable characters). A retry with the same key and body returns the first result.'
          : 'Optional but recommended: unique per logical request (8–100 printable characters). A retry with the same key and body changes nothing and returns the current result.',
      schema: { type: 'string', minLength: 8, maxLength: 100 },
    });
  }
  if (
    !route.public ||
    route.path.startsWith('/v1/auth/') ||
    route.path === '/v1/onboarding/signup'
  ) {
    if (route.method !== 'get') {
      parameters.push({
        name: 'X-Requested-With',
        in: 'header',
        required: false,
        description:
          'Must be "ims" on state-changing requests that carry session cookies (CSRF defence).',
        schema: { type: 'string', enum: ['ims'] },
      });
    }
  }

  const responses: Record<string, JsonSchema> = {
    [String(route.status)]: route.response
      ? {
          description: 'Success',
          content: { 'application/json': { schema: schema(route.response, 'output') } },
        }
      : { description: 'Success' },
  };
  for (const [status, description] of Object.entries(route.alsoReturns ?? {})) {
    responses[status] = route.response
      ? {
          description,
          content: { 'application/json': { schema: schema(route.response, 'output') } },
        }
      : { description };
  }
  const errors = new Set(route.errors ?? []);
  if (!route.public) {
    errors.add(401);
    if (route.permissions?.length) errors.add(403);
  }
  for (const status of [...errors].sort()) {
    responses[String(status)] = {
      description: ERROR_TEXT[status] ?? 'Error',
      content: { 'application/json': { schema: { $ref: '#/components/schemas/ApiError' } } },
    };
  }

  const permissionNote = route.permissions?.length
    ? `\n\nRequires permission: ${route.permissions.map((p) => `\`${p}\``).join(', ')}.`
    : '';
  return {
    tags: [route.tag],
    summary: route.summary,
    ...(route.description || permissionNote
      ? { description: `${route.description ?? ''}${permissionNote}`.trim() }
      : {}),
    operationId: `${route.method}${toOpenApiPath(route.path)
      .replace(/[{}]/g, '')
      .split(/[/._-]/)
      .filter(Boolean)
      .map((p) => p[0]!.toUpperCase() + p.slice(1))
      .join('')}`,
    ...(route.permissions?.length ? { 'x-permissions': route.permissions } : {}),
    ...(parameters.length ? { parameters } : {}),
    ...(route.body
      ? {
          requestBody: {
            required: true,
            content: { 'application/json': { schema: schema(route.body, 'input') } },
          },
        }
      : {}),
    responses,
    security: route.public ? [] : [{ cookieAuth: [] }, { bearerAuth: [] }],
  };
}

/** Builds the OpenAPI 3.1 document from the route list and the shared Zod schemas. */
export function buildOpenApiDocument(): JsonSchema {
  const paths: Record<string, Record<string, JsonSchema>> = {};
  for (const route of ROUTES) {
    const p = toOpenApiPath(route.path);
    paths[p] ??= {};
    paths[p][route.method] = operation(route);
  }
  return {
    openapi: '3.1.0',
    info: {
      title: 'IMS inventory core API',
      version: '0.1.0',
      description:
        'Multi-tenant inventory management. Money is in paisa (NPR minor units). Every write is scoped to the signed-in shop by row-level security.',
    },
    servers: [{ url: '/' }],
    tags: [...new Set(ROUTES.map((r) => r.tag))].map((name) => ({ name })),
    paths,
    components: {
      securitySchemes: {
        cookieAuth: { type: 'apiKey', in: 'cookie', name: 'ims_access' },
        bearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' },
      },
      schemas: { ApiError: schema(apiErrorSchema, 'output') },
    },
  };
}

export function serializeOpenApi(): string {
  return `${JSON.stringify(buildOpenApiDocument(), null, 2)}\n`;
}
