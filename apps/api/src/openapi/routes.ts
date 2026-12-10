import {
  createLocationSchema,
  createStyleSchema,
  createUserSchema,
  listAuditEventsQuerySchema,
  listBalancesQuerySchema,
  listMovementsQuerySchema,
  listStylesQuerySchema,
  loginSchema,
  type Permission,
  recordMovementSchema,
  registerTenantSchema,
} from '@ims/shared';
import { z } from 'zod';
import {
  auditEventSchema,
  items,
  locationSchema,
  stockBalanceSchema,
  stockMovementSchema,
  styleSchema,
  userEnvelope,
  variantSummarySchema,
} from './responses';

export type Method = 'get' | 'post' | 'put' | 'patch' | 'delete';

export interface RouteDoc {
  method: Method;
  /** Express-style path, e.g. /v1/catalog/styles/:id */
  path: string;
  tag: string;
  summary: string;
  description?: string;
  /** Reachable without signing in. */
  public?: boolean;
  permissions?: Permission[];
  idempotent?: boolean;
  query?: z.ZodObject;
  body?: z.ZodType;
  status: number;
  response?: z.ZodType;
  /** Extra non-error statuses, e.g. 200 for an idempotent replay. */
  alsoReturns?: Record<number, string>;
  errors?: number[];
}

const balanceRow = stockBalanceSchema.extend({ variant: variantSummarySchema.nullable() });
const movementResult = z.object({
  movement: stockMovementSchema,
  balance: stockBalanceSchema,
  replayed: z.boolean(),
});

/**
 * Every HTTP route of the inventory core. A test checks this list against the routes Nest
 * actually registers, so a new endpoint cannot ship without a contract.
 */
export const ROUTES: RouteDoc[] = [
  {
    method: 'get',
    path: '/health/live',
    tag: 'Health',
    summary: 'Liveness probe',
    public: true,
    status: 200,
    response: z.object({ status: z.literal('ok') }),
  },
  {
    method: 'get',
    path: '/health/ready',
    tag: 'Health',
    summary: 'Readiness probe (database reachable)',
    public: true,
    status: 200,
    response: z.object({ status: z.literal('ok'), database: z.literal('up') }),
    errors: [503],
  },
  {
    method: 'get',
    path: '/v1/openapi.json',
    tag: 'Meta',
    summary: 'This OpenAPI document',
    public: true,
    status: 200,
  },
  {
    method: 'post',
    path: '/v1/onboarding/signup',
    tag: 'Onboarding',
    summary: 'Sign up a shop',
    description:
      'Creates the shop (tenant), its owner and a first store in one transaction, then signs the owner in with session cookies.',
    public: true,
    body: registerTenantSchema,
    status: 201,
    response: userEnvelope.extend({ location: locationSchema }),
    errors: [400, 409, 429],
  },
  {
    method: 'post',
    path: '/v1/auth/login',
    tag: 'Auth',
    summary: 'Sign in',
    description: 'Sets the ims_access and ims_refresh HttpOnly cookies.',
    public: true,
    body: loginSchema,
    status: 200,
    response: userEnvelope,
    errors: [400, 401, 429],
  },
  {
    method: 'post',
    path: '/v1/auth/refresh',
    tag: 'Auth',
    summary: 'Rotate the session',
    description:
      'Uses the ims_refresh cookie once and issues new cookies. Reusing an old refresh token signs out every device of that sign-in.',
    public: true,
    status: 200,
    response: userEnvelope,
    errors: [401, 429],
  },
  {
    method: 'post',
    path: '/v1/auth/logout',
    tag: 'Auth',
    summary: 'Sign out',
    public: true,
    status: 204,
  },
  {
    method: 'get',
    path: '/v1/auth/me',
    tag: 'Auth',
    summary: 'The signed-in user',
    status: 200,
    response: userEnvelope,
    errors: [401],
  },
  {
    method: 'get',
    path: '/v1/users',
    tag: 'Users',
    summary: 'List staff accounts',
    permissions: ['users:read'],
    status: 200,
    response: items(userEnvelope.shape.user),
  },
  {
    method: 'post',
    path: '/v1/users',
    tag: 'Users',
    summary: 'Add a staff account',
    description: 'Only an owner can add another owner.',
    permissions: ['users:manage'],
    body: createUserSchema,
    status: 201,
    response: userEnvelope,
    errors: [400, 403, 409],
  },
  {
    method: 'post',
    path: '/v1/catalog/styles',
    tag: 'Catalog',
    summary: 'Create a style with its variants',
    permissions: ['catalog:write'],
    body: createStyleSchema,
    status: 201,
    response: z.object({ style: styleSchema }),
    errors: [400, 403, 409],
  },
  {
    method: 'get',
    path: '/v1/catalog/styles',
    tag: 'Catalog',
    summary: 'List or search styles',
    permissions: ['catalog:read'],
    query: listStylesQuerySchema,
    status: 200,
    response: items(styleSchema),
  },
  {
    method: 'get',
    path: '/v1/catalog/styles/:id',
    tag: 'Catalog',
    summary: 'Get one style',
    permissions: ['catalog:read'],
    status: 200,
    response: z.object({ style: styleSchema }),
    errors: [404],
  },
  {
    method: 'get',
    path: '/v1/catalog/lookup/:code',
    tag: 'Catalog',
    summary: 'Find an item by barcode or SKU',
    permissions: ['catalog:read'],
    status: 200,
    response: z.object({ variant: variantSummarySchema }),
    errors: [404],
  },
  {
    method: 'get',
    path: '/v1/inventory/locations',
    tag: 'Inventory',
    summary: 'List locations',
    permissions: ['locations:read'],
    status: 200,
    response: items(locationSchema),
  },
  {
    method: 'post',
    path: '/v1/inventory/locations',
    tag: 'Inventory',
    summary: 'Add a location',
    permissions: ['locations:manage'],
    body: createLocationSchema,
    status: 201,
    response: z.object({ location: locationSchema }),
    errors: [400, 403, 409],
  },
  {
    method: 'post',
    path: '/v1/inventory/movements',
    tag: 'Inventory',
    summary: 'Record a stock change',
    description:
      'Adds a row to the append-only stock ledger and updates the balance in the same transaction. The permission needed depends on the reason (receipt: inventory:receive; sale or return: inventory:sell; others: inventory:adjust). Stock can never go below what is reserved.',
    idempotent: true,
    body: recordMovementSchema,
    status: 201,
    response: movementResult,
    alsoReturns: { 200: 'Replay of an earlier request with the same Idempotency-Key' },
    errors: [400, 403, 404, 409, 422],
  },
  {
    method: 'get',
    path: '/v1/inventory/balances',
    tag: 'Inventory',
    summary: 'Stock balances',
    permissions: ['inventory:read'],
    query: listBalancesQuerySchema,
    status: 200,
    response: items(balanceRow),
  },
  {
    method: 'get',
    path: '/v1/inventory/movements',
    tag: 'Inventory',
    summary: 'Stock ledger, newest first',
    permissions: ['inventory:read'],
    query: listMovementsQuerySchema,
    status: 200,
    response: items(stockMovementSchema).extend({ nextBeforeSeq: z.number().int().nullable() }),
  },
  {
    method: 'get',
    path: '/v1/inventory/reconcile',
    tag: 'Inventory',
    summary: 'Check every balance against the ledger',
    permissions: ['audit:read'],
    status: 200,
    response: z.object({
      ok: z.boolean(),
      mismatches: z.array(
        z.object({
          variantId: z.uuid(),
          locationId: z.uuid(),
          balance: z.number().int(),
          ledger: z.number().int(),
        }),
      ),
    }),
  },
  {
    method: 'get',
    path: '/v1/audit/events',
    tag: 'Audit',
    summary: 'Audit log, oldest first',
    permissions: ['audit:read'],
    query: listAuditEventsQuerySchema,
    status: 200,
    response: items(auditEventSchema).extend({ nextAfterSeq: z.number().int().nullable() }),
  },
  {
    method: 'get',
    path: '/v1/audit/verify',
    tag: 'Audit',
    summary: 'Verify the audit hash chain',
    permissions: ['audit:read'],
    status: 200,
    response: z.object({
      valid: z.boolean(),
      checked: z.number().int(),
      brokenAtSeq: z.number().int().optional(),
    }),
  },
];
