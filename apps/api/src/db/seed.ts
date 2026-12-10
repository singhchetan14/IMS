/**
 * Demo data: a Kathmandu shoe shop with a store, a warehouse, ten styles in EU sizes 38–44
 * and opening stock. Everything goes through the real services, so the audit chain and the
 * stock ledger stay valid. Safe to run twice: if the demo shop exists, it does nothing.
 *
 *   SEED_OWNER_PASSWORD='a long passphrase' pnpm db:seed
 */
import 'reflect-metadata';
import type { INestApplicationContext } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { expandSizeGrid, type Role } from '@ims/shared';
import { uuidv7 } from 'uuidv7';
import { AppModule } from '../app.module';
import type { AuthUser, RequestMeta } from '../common/auth-context';
import { loadEnv } from '../config/env';
import { CatalogService } from '../modules/catalog';
import { IdentityService } from '../modules/identity';
import { InventoryService } from '../modules/inventory';
import { DatabaseService } from './database.service';

export const DEMO_SLUG = 'demo-shoes';
export const DEMO_EMAIL = 'demo@example.com';

const SIZES = ['38', '39', '40', '41', '42', '43', '44'];

/** Made-up brands and styles; prices are in paisa (Rs 1 = 100 paisa), VAT inclusive. */
export const DEMO_STYLES = [
  {
    code: 'HT-TRAIL',
    name: 'Trail Walker',
    brand: 'Himal Trek',
    category: 'Hiking',
    price: 649_900,
    colors: ['Brown', 'Grey'],
  },
  {
    code: 'HT-SUMMIT',
    name: 'Summit Mid',
    brand: 'Himal Trek',
    category: 'Hiking',
    price: 899_900,
    colors: ['Black'],
  },
  {
    code: 'KR-DAILY',
    name: 'Daily Runner',
    brand: 'Kathmandu Runner',
    category: 'Running',
    price: 459_900,
    colors: ['Black', 'White', 'Blue'],
  },
  {
    code: 'KR-RACE',
    name: 'Race Light',
    brand: 'Kathmandu Runner',
    category: 'Running',
    price: 749_900,
    colors: ['Red'],
  },
  {
    code: 'PB-CANVAS',
    name: 'Canvas Low',
    brand: 'Patan Basics',
    category: 'Casual',
    price: 189_900,
    colors: ['White', 'Navy'],
  },
  {
    code: 'PB-SLIP',
    name: 'Easy Slip-On',
    brand: 'Patan Basics',
    category: 'Casual',
    price: 159_900,
    colors: ['Black'],
  },
  {
    code: 'TS-OXF',
    name: 'Oxford Classic',
    brand: 'Thamel Studio',
    category: 'Formal',
    price: 599_900,
    colors: ['Black', 'Tan'],
  },
  {
    code: 'TS-LOAF',
    name: 'Penny Loafer',
    brand: 'Thamel Studio',
    category: 'Formal',
    price: 549_900,
    colors: ['Brown'],
  },
  {
    code: 'PK-SCHOOL',
    name: 'School Shoe',
    brand: 'Pokhara Kids',
    category: 'School',
    price: 129_900,
    colors: ['Black'],
  },
  {
    code: 'LK-SANDAL',
    name: 'Monsoon Sandal',
    brand: 'Lakeside',
    category: 'Sandals',
    price: 99_900,
    colors: ['Black', 'Olive'],
  },
] as const;

export interface SeedResult {
  created: boolean;
  tenantId: string;
  styles: number;
  variants: number;
}

/** Opening stock pattern: more pairs in the middle sizes, the way a shoe shop buys. */
function openingQuantity(size: string, location: 'store' | 'warehouse'): number {
  const middle: Record<string, number> = {
    '38': 1,
    '39': 2,
    '40': 3,
    '41': 4,
    '42': 4,
    '43': 2,
    '44': 1,
  };
  const base = middle[size] ?? 1;
  return location === 'store' ? base : base * 2;
}

export async function seedDemo(
  app: INestApplicationContext,
  ownerPassword: string,
): Promise<SeedResult> {
  const db = app.get(DatabaseService);
  const existing = await db.tenantIdBySlug(DEMO_SLUG);
  if (existing) return { created: false, tenantId: existing, styles: 0, variants: 0 };

  const identity = app.get(IdentityService);
  const inventory = app.get(InventoryService);
  const catalog = app.get(CatalogService);
  const meta: RequestMeta = { ip: null, userAgent: 'ims-seed', requestId: null };
  const tenantId = uuidv7();

  const { owner, store, warehouse } = await db.withTenant(tenantId, async (tx) => {
    const owner = await identity.createTenantWithOwner(
      tx,
      {
        tenantId,
        businessName: 'Demo Shoes Kathmandu',
        tenantSlug: DEMO_SLUG,
        ownerName: 'Demo Owner',
        email: DEMO_EMAIL,
        password: ownerPassword,
      },
      meta,
    );
    const ctx = { id: owner.id, tenantId };
    const store = await inventory.createLocationInTx(
      tx,
      ctx,
      { code: 'MAIN', name: 'New Road Store', type: 'store' },
      meta,
    );
    const warehouse = await inventory.createLocationInTx(
      tx,
      ctx,
      { code: 'WH', name: 'Balaju Warehouse', type: 'warehouse' },
      meta,
    );
    return { owner, store, warehouse };
  });

  const auth: AuthUser = {
    id: owner.id,
    tenantId,
    tenantSlug: DEMO_SLUG,
    roles: owner.roles as Role[],
    locationIds: null,
  };
  let variants = 0;
  for (const s of DEMO_STYLES) {
    const style = await catalog.createStyle(
      auth,
      {
        code: s.code,
        name: s.name,
        brand: s.brand,
        category: s.category,
        sizeSystem: 'EU',
        priceMinor: s.price,
        currency: 'NPR',
        variants: expandSizeGrid({ styleCode: s.code, colors: [...s.colors], sizes: SIZES }),
      },
      meta,
    );
    for (const v of style.variants) {
      variants += 1;
      for (const [loc, kind] of [
        [store, 'store'],
        [warehouse, 'warehouse'],
      ] as const) {
        await inventory.recordMovement(
          auth,
          {
            variantId: v.id,
            locationId: loc.id,
            quantity: openingQuantity(v.size, kind),
            reason: 'receipt',
            note: 'Opening stock',
          },
          `seed:${v.sku}:${loc.code}`,
          meta,
        );
      }
    }
  }
  return { created: true, tenantId, styles: DEMO_STYLES.length, variants };
}

async function main(): Promise<void> {
  const password = process.env.SEED_OWNER_PASSWORD;
  if (!password) {
    console.error('Set SEED_OWNER_PASSWORD (at least 12 characters) for the demo owner account.');
    process.exit(1);
  }
  const app = await NestFactory.createApplicationContext(AppModule.forRoot(loadEnv()), {
    logger: ['error', 'warn'],
  });
  try {
    const result = await seedDemo(app, password);
    console.warn(
      result.created
        ? `Demo shop "${DEMO_SLUG}" created: ${result.styles} styles, ${result.variants} variants. Sign in as ${DEMO_EMAIL}.`
        : `Demo shop "${DEMO_SLUG}" already exists; nothing to do.`,
    );
  } finally {
    await app.close();
  }
}

if (require.main === module) {
  main().catch((err: unknown) => {
    console.error(err);
    process.exit(1);
  });
}
