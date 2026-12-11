import { describe, expect, it } from 'vitest';
import { assignableRoles, staffActions } from './Users';

describe('assignableRoles', () => {
  it('lets only owners hand out the owner role', () => {
    expect(assignableRoles(['owner'])).toContain('owner');
    expect(assignableRoles(['admin'])).not.toContain('owner');
    expect(assignableRoles(['admin'])).toContain('cashier');
  });
});

describe('staffActions', () => {
  const owner = { id: 'o', roles: ['owner'] as const };
  const admin = { id: 'a', roles: ['admin'] as const };
  const cashier = { id: 'c', roles: ['cashier'] as const };

  it('never lets you change your own roles or deactivate yourself', () => {
    expect(staffActions(owner, owner)).toEqual({
      editRoles: false,
      deactivate: false,
      signOutEverywhere: false,
    });
  });

  it('lets only owners act on owners', () => {
    expect(staffActions(admin, owner).deactivate).toBe(false);
    expect(staffActions(admin, owner).editRoles).toBe(false);
    expect(staffActions(owner, { id: 'o2', roles: ['owner'] }).deactivate).toBe(true);
    expect(staffActions(admin, cashier)).toEqual({
      editRoles: true,
      deactivate: true,
      signOutEverywhere: true,
    });
  });
});
