import { expect, type APIResponse, type Page } from '@playwright/test';

export const PASSWORD = 'correct horse battery staple';
const WRITE_HEADERS = { 'X-Requested-With': 'ims', 'Content-Type': 'application/json' };

let counter = 0;
/** A shop ID that is unique across runs and projects. */
export function uniqueSlug(prefix: string): string {
  counter += 1;
  return `${prefix}-${Date.now().toString(36)}-${counter}-${Math.random().toString(36).slice(2, 6)}`;
}

export interface ShopSession {
  slug: string;
  userId: string;
  locationId: string;
}

async function json<T>(res: APIResponse): Promise<T> {
  if (!res.ok()) throw new Error(`${res.status()} ${res.url()}: ${await res.text()}`);
  return (await res.json()) as T;
}

/**
 * Signs up a shop through the API using the page's own cookie jar, so the browser is then
 * signed in as the owner. Used to set up scenarios that are not about sign-up itself.
 */
export async function signUpViaApi(page: Page, name = 'E2E Shoes'): Promise<ShopSession> {
  const slug = uniqueSlug('e2e');
  const body = await json<{ user: { id: string }; location: { id: string } }>(
    await page.request.post('/v1/onboarding/signup', {
      headers: WRITE_HEADERS,
      data: {
        businessName: name,
        tenantSlug: slug,
        ownerName: 'Asha',
        email: 'asha@example.com',
        password: PASSWORD,
      },
    }),
  );
  return { slug, userId: body.user.id, locationId: body.location.id };
}

export interface Shoe {
  id: string;
  code: string;
  name: string;
  variants: { id: string; sku: string; size: string; color: string }[];
}

/** Creates a shoe style (Black, EU 40–42) priced at Rs 2,500 through the API. */
export async function createShoeViaApi(page: Page, code: string, name: string): Promise<Shoe> {
  const variants = ['40', '41', '42'].map((size) => ({
    sku: `${code}-BLK-${size}`,
    color: 'Black',
    size,
  }));
  const { style } = await json<{ style: Shoe }>(
    await page.request.post('/v1/catalog/styles', {
      headers: WRITE_HEADERS,
      data: { code, name, category: 'Running', priceMinor: 250_000, variants },
    }),
  );
  return style;
}

export async function receiveViaApi(
  page: Page,
  variantId: string,
  locationId: string,
  quantity: number,
) {
  await json(
    await page.request.post('/v1/inventory/movements', {
      headers: { ...WRITE_HEADERS, 'Idempotency-Key': `e2e-${uniqueSlug('k')}` },
      data: { variantId, locationId, quantity, reason: 'receipt' },
    }),
  );
}

export async function onHand(page: Page, variantId: string): Promise<number> {
  const { items } = await json<{ items: { onHand: number }[] }>(
    await page.request.get(`/v1/inventory/balances?variantId=${variantId}`),
  );
  return items.reduce((sum, b) => sum + b.onHand, 0);
}

/** The stock table row (or phone card) for one item, matched by its visible text. */
export function stockRow(page: Page, text: string) {
  return page.getByRole('row').filter({ hasText: text });
}

export async function expectOnHand(page: Page, variantId: string, expected: number) {
  await expect.poll(() => onHand(page, variantId)).toBe(expected);
}
