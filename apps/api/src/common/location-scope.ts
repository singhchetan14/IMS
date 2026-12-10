import { locationAllowed } from '@ims/shared';
import { inArray, sql, type AnyColumn, type SQL } from 'drizzle-orm';
import type { AuthUser } from './auth-context';
import { notFound } from './errors';

/**
 * Outlet scoping (issue #27). Store staff (store managers, cashiers) are assigned to outlets
 * and may only see and change data at those outlets. Everyone else has a null scope, meaning
 * every location of their shop. Tenant isolation is still enforced by row-level security;
 * this narrows access further inside one shop.
 *
 * Objects at other outlets answer 404, never 403, so their existence is not revealed.
 */
type Scoped = Pick<AuthUser, 'locationIds'>;

export function isLocationAllowed(auth: Scoped, locationId: string): boolean {
  return locationAllowed(auth.locationIds, locationId);
}

export function assertLocationAllowed(auth: Scoped, locationId: string, what = 'Location'): void {
  if (!isLocationAllowed(auth, locationId)) throw notFound(what);
}

/** The outlet ids the user is limited to, or null for every location. */
export function locationScope(auth: Scoped): string[] | null {
  return auth.locationIds;
}

/**
 * A WHERE condition limiting `column` to the user's outlets, or undefined for unscoped users.
 * An empty scope matches nothing.
 */
export function scopeCondition(auth: Scoped, column: AnyColumn): SQL | undefined {
  if (!auth.locationIds) return undefined;
  if (auth.locationIds.length === 0) return sql`false`;
  return inArray(column, auth.locationIds);
}

/** Keeps only rows whose location is in scope (for results assembled in memory). */
export function filterByScope<T>(auth: Scoped, rows: T[], locationOf: (row: T) => string): T[] {
  if (!auth.locationIds) return rows;
  return rows.filter((r) => isLocationAllowed(auth, locationOf(r)));
}
