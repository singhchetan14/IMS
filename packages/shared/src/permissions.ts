/**
 * Roles and permissions for the IMS platform.
 *
 * Access is denied unless a role grants the permission (deny by default).
 * Store-level roles are additionally scoped to their outlets by the core.
 */
export const ROLES = [
  'owner',
  'admin',
  'buyer',
  'warehouse',
  'store_manager',
  'cashier',
  'accountant',
  'auditor',
] as const;
export type Role = (typeof ROLES)[number];

export const PERMISSIONS = [
  'tenant:manage',
  'users:read',
  'users:manage',
  'locations:read',
  'locations:manage',
  'catalog:read',
  'catalog:write',
  'inventory:read',
  'inventory:adjust',
  'inventory:receive',
  'inventory:sell',
  'sales:read',
  'sales:create',
  'sales:return',
  'sales:discount',
  'customers:read',
  'customers:manage',
  'purchasing:read',
  'purchasing:manage',
  'replenishment:read',
  'replenishment:manage',
  'counts:count',
  'counts:manage',
  'transfers:manage',
  'audit:read',
  'reports:read',
] as const;
export type Permission = (typeof PERMISSIONS)[number];

const READ_ALL: Permission[] = ['locations:read', 'catalog:read', 'inventory:read'];

export const ROLE_PERMISSIONS: Record<Role, readonly Permission[]> = {
  owner: PERMISSIONS,
  admin: PERMISSIONS.filter((p) => p !== 'tenant:manage'),
  buyer: [
    ...READ_ALL,
    'catalog:write',
    'inventory:receive',
    'purchasing:read',
    'purchasing:manage',
    'replenishment:read',
    'replenishment:manage',
    'reports:read',
  ],
  warehouse: [
    ...READ_ALL,
    'inventory:receive',
    'inventory:adjust',
    'purchasing:read',
    'replenishment:read',
    'counts:count',
    'counts:manage',
    'transfers:manage',
  ],
  store_manager: [
    ...READ_ALL,
    'users:read',
    'replenishment:read',
    'inventory:adjust',
    'inventory:receive',
    'inventory:sell',
    'sales:read',
    'sales:create',
    'sales:return',
    'sales:discount',
    'customers:read',
    'customers:manage',
    'counts:count',
    'counts:manage',
    'transfers:manage',
    'reports:read',
  ],
  cashier: [
    ...READ_ALL,
    'inventory:sell',
    'counts:count',
    'sales:read',
    'sales:create',
    'customers:read',
    'customers:manage',
  ],
  accountant: [
    ...READ_ALL,
    'purchasing:read',
    'sales:read',
    'customers:read',
    'audit:read',
    'reports:read',
  ],
  auditor: [
    ...READ_ALL,
    'users:read',
    'purchasing:read',
    'sales:read',
    'customers:read',
    'audit:read',
    'reports:read',
  ],
};

export function hasPermission(roles: readonly Role[], permission: Permission): boolean {
  return roles.some((role) => ROLE_PERMISSIONS[role]?.includes(permission));
}

/** Roles that work at one or more outlets and are limited to them (plan: store roles). */
export const STORE_ROLES: readonly Role[] = ['store_manager', 'cashier'];

/** A user whose every role is a store role must be assigned to specific outlets. */
export function requiresLocationScope(roles: readonly Role[]): boolean {
  return roles.length > 0 && roles.every((r) => STORE_ROLES.includes(r));
}

/** Whether a location is inside a user's outlet scope (null scope = every location). */
export function locationAllowed(
  scope: readonly string[] | null | undefined,
  locationId: string,
): boolean {
  return !scope || scope.includes(locationId);
}
