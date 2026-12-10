import { z } from 'zod';

/** Query strings for list endpoints. Shared so clients and the OpenAPI contract agree. */
export const listStylesQuerySchema = z.object({
  q: z.string().trim().max(100).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});

export const listBalancesQuerySchema = z.object({
  locationId: z.uuid().optional(),
  variantId: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(500).default(100),
});

export const listMovementsQuerySchema = listBalancesQuerySchema.extend({
  beforeSeq: z.coerce.number().int().min(1).optional(),
});

export const listAuditEventsQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(200).default(50),
  afterSeq: z.coerce.number().int().min(0).optional(),
});
