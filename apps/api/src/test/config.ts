/**
 * Test database settings. Locally and in CI a Postgres server must be running; the tests
 * create a fresh `ims_test` database, migrate it, and connect as the least-privileged
 * ims_app role, exactly as production does.
 */
export const ADMIN_URL =
  process.env.TEST_ADMIN_DATABASE_URL ?? 'postgres://postgres:postgres@localhost:5432/postgres';
export const TEST_DB = process.env.TEST_DATABASE_NAME ?? 'ims_test';
// Roles are shared by the whole Postgres server, so tests use the same ims_app password as local dev.
export const APP_PASSWORD = process.env.APP_DATABASE_PASSWORD ?? 'ims_app_dev';

export function urlFor(base: string, database: string, user?: string, password?: string): string {
  const url = new URL(base);
  url.pathname = `/${database}`;
  if (user) url.username = user;
  if (password) url.password = password;
  return url.toString();
}
