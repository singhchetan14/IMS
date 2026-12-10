/**
 * Applies database migrations as the owner role, then (optionally) enables the application
 * role's login. Run as a separate deploy step, before new app containers start
 * (expand, then contract).
 *
 *   MIGRATION_DATABASE_URL=postgres://owner:...@host/db APP_DATABASE_PASSWORD=... pnpm db:migrate
 */
import path from 'node:path';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { Client } from 'pg';

export async function runMigrations(url: string, appPassword?: string): Promise<void> {
  const client = new Client({ connectionString: url, application_name: 'ims-migrate' });
  await client.connect();
  try {
    // Serialise concurrent deploys.
    await client.query('select pg_advisory_lock(727274)');
    await migrate(drizzle(client), {
      migrationsFolder: path.resolve(__dirname, '../../drizzle'),
      migrationsSchema: 'drizzle',
    });
    if (appPassword) {
      await client.query(
        `alter role ims_app with login password ${client.escapeLiteral(appPassword)}`,
      );
    }
    await client.query('select pg_advisory_unlock(727274)');
  } finally {
    await client.end();
  }
}

if (require.main === module) {
  const url = process.env.MIGRATION_DATABASE_URL;
  if (!url) {
    console.error('MIGRATION_DATABASE_URL is required');
    process.exit(1);
  }
  runMigrations(url, process.env.APP_DATABASE_PASSWORD)
    .then(() => console.warn('Migrations applied'))
    .catch((err: unknown) => {
      console.error(err);
      process.exit(1);
    });
}
