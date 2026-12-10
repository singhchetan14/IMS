import { z } from 'zod';
import { ROLES } from './permissions.js';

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

export const createUserSchema = z.strictObject({
  name: z.string().trim().min(1).max(120),
  email: emailSchema,
  password: passwordSchema,
  roles: z.array(z.enum(ROLES)).min(1),
});
export type CreateUserInput = z.infer<typeof createUserSchema>;

export interface SessionUser {
  id: string;
  tenantId: string;
  tenantSlug: string;
  name: string;
  email: string;
  roles: (typeof ROLES)[number][];
}

/** Owner or admin edits a staff member. Roles replace the current set. */
export const updateUserSchema = z
  .strictObject({
    name: z.string().trim().min(1).max(120).optional(),
    roles: z.array(z.enum(ROLES)).min(1).max(ROLES.length).optional(),
  })
  .refine((v) => v.name !== undefined || v.roles !== undefined, 'Nothing to change');
export type UpdateUserInput = z.infer<typeof updateUserSchema>;

export const changePasswordSchema = z.strictObject({
  currentPassword: z.string().min(1).max(128),
  newPassword: passwordSchema,
});
export type ChangePasswordInput = z.infer<typeof changePasswordSchema>;

/** A 6-digit code from an authenticator app (spaces allowed, as apps display them). */
export const totpCodeSchema = z
  .string()
  .trim()
  .transform((v) => v.replace(/\s+/g, ''))
  .pipe(z.string().regex(/^\d{6}$/, 'Enter the 6-digit code'));

export const mfaCodeSchema = z.strictObject({ code: totpCodeSchema });
export type MfaCodeInput = z.infer<typeof mfaCodeSchema>;

/** Second sign-in step: an authenticator code or one unused recovery code. */
export const mfaVerifySchema = z.union([
  z.strictObject({ code: totpCodeSchema }),
  z.strictObject({
    recoveryCode: z
      .string()
      .trim()
      .max(40)
      .transform((v) => v.replace(/[\s-]+/g, '').toUpperCase())
      .pipe(z.string().regex(/^[A-Z2-7]{10}$/, 'Enter a recovery code')),
  }),
]);
export type MfaVerifyInput = z.infer<typeof mfaVerifySchema>;

export const MFA_ENFORCEMENT = ['off', 'warn', 'enforce'] as const;
/** Roles that must use two-factor sign-in. Finance roles may be added later (decisions log). */
export const MFA_REQUIRED_ROLES = ['owner', 'admin'] as const;

export interface MfaStatus {
  enabled: boolean;
  /** The user's role requires two-factor sign-in and it is not set up yet. */
  enrolmentRequired: boolean;
  /** The server blocks everything except setting it up (MFA_ENFORCEMENT=enforce). */
  enforced: boolean;
}
