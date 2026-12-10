import { z } from 'zod';
import { requiresLocationScope, ROLES } from './permissions.js';

/** Tenant slugs are used in sign-in and URLs: lowercase letters, digits and hyphens. */
export const tenantSlugSchema = z
  .string()
  .trim()
  .toLowerCase()
  .min(3)
  .max(40)
  .regex(/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/, 'Use lowercase letters, digits and hyphens');

export const emailSchema = z.string().trim().toLowerCase().email().max(254);

/**
 * ASVS 5.0 V6.2: at least 8 characters (we require 12), at most 128 so long passphrases work,
 * no composition rules. Breached-password checks run on the server.
 */
export const passwordSchema = z.string().min(12).max(128);

export const registerTenantSchema = z.strictObject({
  businessName: z.string().trim().min(2).max(120),
  tenantSlug: tenantSlugSchema,
  ownerName: z.string().trim().min(1).max(120),
  email: emailSchema,
  password: passwordSchema,
});
export type RegisterTenantInput = z.infer<typeof registerTenantSchema>;

export const loginSchema = z.strictObject({
  tenantSlug: tenantSlugSchema,
  email: emailSchema,
  password: z.string().min(1).max(128),
});
export type LoginInput = z.infer<typeof loginSchema>;

export const createUserSchema = z
  .strictObject({
    name: z.string().trim().min(1).max(120),
    email: emailSchema,
    password: passwordSchema,
    roles: z.array(z.enum(ROLES)).min(1),
    /**
     * Outlets this user may work in. Omit (or null) for access to every location. Required for
     * users whose only roles are store roles (store manager, cashier).
     */
    locationIds: z.array(z.uuid()).min(1).max(100).nullable().optional(),
  })
  .superRefine((value, ctx) => {
    if (requiresLocationScope(value.roles) && !value.locationIds?.length) {
      ctx.addIssue({
        code: 'custom',
        path: ['locationIds'],
        message: 'Choose at least one outlet for store staff',
      });
    }
    if (value.locationIds && new Set(value.locationIds).size !== value.locationIds.length) {
      ctx.addIssue({ code: 'custom', path: ['locationIds'], message: 'Duplicate outlet' });
    }
  });
export type CreateUserInput = z.infer<typeof createUserSchema>;

export interface SessionUser {
  id: string;
  tenantId: string;
  tenantSlug: string;
  name: string;
  email: string;
  roles: (typeof ROLES)[number][];
  /** Outlets this user may work in; null means every location. */
  locationIds: string[] | null;
}
