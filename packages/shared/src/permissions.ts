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
  'purchasing:read',
  'purchasing:manage',
  'audit:read',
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
  ],
  warehouse: [...READ_ALL, 'inventory:receive', 'inventory:adjust', 'purchasing:read'],
  store_manager: [
    ...READ_ALL,
    'users:read',
    'inventory:adjust',
    'inventory:receive',
    'inventory:sell',
  ],
  cashier: [...READ_ALL, 'inventory:sell'],
  accountant: [...READ_ALL, 'purchasing:read', 'audit:read'],
  auditor: [...READ_ALL, 'users:read', 'purchasing:read', 'audit:read'],
};

export function hasPermission(roles: readonly Role[], permission: Permission): boolean {
  return roles.some((role) => ROLE_PERMISSIONS[role]?.includes(permission));
}
