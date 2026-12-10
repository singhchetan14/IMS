/**
 * Writes docs/openapi.json from the route list. CI regenerates it and fails if the committed
 * file differs, so the published contract always matches the code.
 *
 *   pnpm --filter @ims/api openapi
 */
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { serializeOpenApi } from './document';

const out = path.resolve(__dirname, '../../../../docs/openapi.json');
writeFileSync(out, serializeOpenApi());
console.warn(`Wrote ${path.relative(process.cwd(), out)}`);
