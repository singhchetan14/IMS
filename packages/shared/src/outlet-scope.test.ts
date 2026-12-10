import { describe, expect, it } from 'vitest';
import { createUserSchema } from './auth';
import { locationAllowed, requiresLocationScope } from './permissions';

const A = '0190a1b2-0000-7000-8000-000000000001';
const base = { name: 'Sita', email: 's@example.com', password: 'long enough passphrase' };

describe('outlet scope (#27)', () => {
  it('applies only to users whose every role is a store role', () => {
    expect(requiresLocationScope(['cashier'])).toBe(true);
    expect(requiresLocationScope(['store_manager', 'cashier'])).toBe(true);
    expect(requiresLocationScope(['cashier', 'warehouse'])).toBe(false);
    expect(requiresLocationScope(['owner'])).toBe(false);
  });

  it('treats a null scope as every location', () => {
    expect(locationAllowed(null, A)).toBe(true);
    expect(locationAllowed([A], A)).toBe(true);
    expect(locationAllowed([], A)).toBe(false);
  });

  it('requires a distinct, non-empty outlet list for store staff', () => {
    expect(createUserSchema.safeParse({ ...base, roles: ['cashier'] }).success).toBe(false);
    expect(
      createUserSchema.safeParse({ ...base, roles: ['cashier'], locationIds: [] }).success,
    ).toBe(false);
    expect(
      createUserSchema.safeParse({ ...base, roles: ['cashier'], locationIds: [A, A] }).success,
    ).toBe(false);
    expect(
      createUserSchema.safeParse({ ...base, roles: ['cashier'], locationIds: [A] }).success,
    ).toBe(true);
    expect(createUserSchema.safeParse({ ...base, roles: ['buyer'] }).success).toBe(true);
  });
});
