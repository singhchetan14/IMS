// Starts the built API for the end-to-end tests against a fresh, migrated database.
// Run `pnpm build` first. Used as a Playwright webServer command.
import { randomBytes } from 'node:crypto';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

const adminUrl =
  process.env.E2E_ADMIN_DATABASE_URL ?? 'postgres://postgres:postgres@localhost:5432/postgres';
const dbName = process.env.E2E_DATABASE_NAME ?? 'ims_e2e';
if (!/^ims_e2e\w*$/.test(dbName)) throw new Error('E2E_DATABASE_NAME must start with ims_e2e');
// Postgres roles are server-wide: use the same ims_app password as local development.
const appPassword = process.env.APP_DATABASE_PASSWORD ?? 'ims_app_dev';

function urlFor(database, user, password) {
  const url = new URL(adminUrl);
  url.pathname = `/${database}`;
  if (user) url.username = user;
  if (password) url.password = password;
  return url.toString();
}

const admin = new pg.Client({ connectionString: adminUrl });
await admin.connect();
await admin.query(`drop database if exists ${dbName} with (force)`);
await admin.query(`create database ${dbName}`);
await admin.end();

const { runMigrations } = require(path.join(root, 'apps/api/dist/db/migrate.js'));
await runMigrations(urlFor(dbName), appPassword);

Object.assign(process.env, {
  // "test" turns off rate limits: the suite signs up many shops from one address.
  NODE_ENV: 'test',
  PORT: process.env.E2E_API_PORT ?? '3401',
  DATABASE_URL: urlFor(dbName, 'ims_app', appPassword),
  JWT_SECRET: randomBytes(32).toString('hex'),
  MFA_ENCRYPTION_KEY: randomBytes(32).toString('base64'),
  CORS_ORIGINS: 'http://localhost:4173',
});
require(path.join(root, 'apps/api/dist/main.js'));
