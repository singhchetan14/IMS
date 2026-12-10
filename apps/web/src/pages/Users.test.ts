import { describe, expect, it } from 'vitest';
import { assignableRoles } from './Users';

describe('assignableRoles', () => {
  it('lets only owners hand out the owner role', () => {
    expect(assignableRoles(['owner'])).toContain('owner');
    expect(assignableRoles(['admin'])).not.toContain('owner');
    expect(assignableRoles(['admin'])).toContain('cashier');
  });
});
