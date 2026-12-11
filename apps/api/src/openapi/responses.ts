import { ERROR_CODES, LOCATION_TYPES, MOVEMENT_REASON_KEYS, ROLES } from '@ims/shared';
import { z } from 'zod';

/** Response shapes for the OpenAPI contract. Request shapes come from @ims/shared. */
const id = z.uuid();
const timestamp = z.iso.datetime();

export const apiErrorSchema = z.object({
  error: z.object({
    code: z.enum(ERROR_CODES),
    message: z.string(),
    requestId: z.string().optional(),
    details: z.unknown().optional(),
  }),
});

export const sessionUserSchema = z.object({
  id,
  tenantId: id,
  tenantSlug: z.string(),
  name: z.string(),
  email: z.email(),
  roles: z.array(z.enum(ROLES)),
  /** Outlets the user is limited to; null means every location. */
  locationIds: z.array(id).nullable(),
});

export const locationSchema = z.object({
  id,
  tenantId: id,
  code: z.string(),
  name: z.string(),
  type: z.enum(LOCATION_TYPES),
  createdAt: timestamp,
  updatedAt: timestamp,
});

export const variantSchema = z.object({
  id,
  tenantId: id,
  styleId: id,
  sku: z.string(),
  color: z.string(),
  size: z.string(),
  width: z.string().nullable(),
  barcode: z.string().nullable(),
  active: z.boolean(),
  createdAt: timestamp,
  updatedAt: timestamp,
  etag: z.string().describe('Send as If-Match when editing'),
});

export const variantSummarySchema = z.object({
  id,
  styleId: id,
  styleName: z.string(),
  sku: z.string(),
  color: z.string(),
  size: z.string(),
  width: z.string().nullable(),
  barcode: z.string().nullable(),
  active: z.boolean(),
});

export const styleSchema = z.object({
  id,
  tenantId: id,
  code: z.string(),
  name: z.string(),
  brand: z.string().nullable(),
  category: z.string().nullable(),
  sizeSystem: z.string(),
  priceMinor: z.number().int().nullable().describe('Price in paisa (minor units)'),
  currency: z.string(),
  active: z.boolean(),
  createdAt: timestamp,
  updatedAt: timestamp,
  etag: z.string().describe('Send as If-Match when editing'),
  variants: z.array(variantSchema),
});

export const labelSchema = z.object({
  variantId: id,
  styleName: z.string(),
  brand: z.string().nullable(),
  sku: z.string(),
  color: z.string(),
  size: z.string(),
  width: z.string().nullable(),
  barcode: z.string().nullable(),
  priceMinor: z.number().int().nullable(),
  currency: z.string(),
});

export const stockBalanceSchema = z.object({
  variantId: id,
  locationId: id,
  onHand: z.number().int(),
  reserved: z.number().int(),
  available: z.number().int(),
});

export const stockMovementSchema = z.object({
  id,
  tenantId: id,
  seq: z.number().int(),
  variantId: id,
  locationId: id,
  quantity: z.number().int(),
  reason: z.enum(MOVEMENT_REASON_KEYS),
  note: z.string().nullable(),
  referenceType: z.string().nullable(),
  referenceId: z.string().nullable(),
  balanceAfter: z.number().int(),
  createdBy: id,
  createdAt: timestamp,
});

export const auditEventSchema = z.object({
  id,
  tenantId: id,
  seq: z.number().int(),
  actorId: id.nullable(),
  action: z.string(),
  entityType: z.string(),
  entityId: z.string().nullable(),
  before: z.unknown().nullable(),
  after: z.unknown().nullable(),
  ip: z.string().nullable(),
  userAgent: z.string().nullable(),
  requestId: z.string().nullable(),
  prevHash: z.string(),
  hash: z.string(),
  createdAt: timestamp,
});

export const userEnvelope = z.object({ user: sessionUserSchema });
export const staffMemberSchema = sessionUserSchema.extend({
  active: z.boolean(),
  mfaEnabled: z.boolean(),
  lastLoginAt: z.string().nullable(),
});
export const staffEnvelope = z.object({ user: staffMemberSchema });
export const mfaStatusSchema = z.object({
  enabled: z.boolean(),
  enrolmentRequired: z.boolean().describe('Owners and admins must set up two-factor sign-in'),
  enforced: z.boolean().describe('MFA_ENFORCEMENT=enforce: other routes answer 403 until set up'),
});
export const items = <T extends z.ZodType>(schema: T) => z.object({ items: z.array(schema) });
