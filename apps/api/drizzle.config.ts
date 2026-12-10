import { defineConfig } from 'drizzle-kit';

export default defineConfig({
  dialect: 'postgresql',
  schema: './src/db/schema.ts',
  out: './drizzle',
  schemaFilter: [
    'identity',
    'catalog',
    'inventory',
    'audit',
    'platform',
    'purchasing',
    'sales',
    'replenishment',
    'counts',
    'transfers',
  ],
  dbCredentials: {
    url: process.env.MIGRATION_DATABASE_URL ?? 'postgres://ims:ims@localhost:5432/ims',
  },
  strict: true,
  verbose: true,
});
