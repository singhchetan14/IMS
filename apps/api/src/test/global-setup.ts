import { Client } from 'pg';
import { runMigrations } from '../db/migrate';
import { ADMIN_URL, APP_PASSWORD, TEST_DB, urlFor } from './config';

export default async function setup(): Promise<void> {
  const admin = new Client({ connectionString: ADMIN_URL });
  await admin.connect();
  try {
    await admin.query(`drop database if exists ${TEST_DB} with (force)`);
    await admin.query(`create database ${TEST_DB}`);
  } finally {
    await admin.end();
  }
  await runMigrations(urlFor(ADMIN_URL, TEST_DB), APP_PASSWORD);
}
