/**
 * Writes audit anchors now, for every shop, instead of waiting for the hourly run.
 * Useful before a backup or right after an upgrade.
 *
 *   pnpm --filter @ims/api audit:anchor            # from a checkout
 *   node dist/modules/audit/anchor-cli.js          # inside the API container
 *
 * After restoring the database from a backup, record the backup's time so anchors written
 * after it (for events the restore removed) are set aside instead of failing verification:
 *
 *   node dist/modules/audit/anchor-cli.js --restored-from 2026-12-10T18:00:00Z
 */
import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { AppModule } from '../../app.module';
import { loadEnv } from '../../config/env';
import { AuditAnchorService } from './audit-anchor.service';

async function main(): Promise<void> {
  const env = loadEnv();
  const ctx = await NestFactory.createApplicationContext(AppModule.forRoot(env), {
    logger: ['error', 'warn'],
  });
  try {
    const anchors = ctx.get(AuditAnchorService);
    if (!anchors.enabled) {
      console.error('Audit anchoring is off: set AUDIT_ANCHOR_DIR and AUDIT_ANCHOR_KEY.');
      process.exitCode = 1;
      return;
    }
    const flag = process.argv.indexOf('--restored-from');
    if (flag >= 0) {
      const from = new Date(process.argv[flag + 1] ?? '');
      if (Number.isNaN(from.getTime())) {
        console.error('Give the backup time, e.g. --restored-from 2026-12-10T18:00:00Z');
        process.exitCode = 1;
        return;
      }
      const marker = await anchors.recordRestore(from);
      process.stdout.write(
        `Recorded a restore from ${marker.from}; anchors after it are set aside.\n`,
      );
    }
    const result = await anchors.anchorNow();
    process.stdout.write(
      result.ran
        ? `Wrote ${result.written} audit anchor(s) to ${env.AUDIT_ANCHOR_DIR}`
        : 'Another API process is anchoring right now; try again in a minute.',
    );
    process.stdout.write('\n');
  } finally {
    await ctx.close();
  }
}

main().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
