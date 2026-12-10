import { expect, test } from '@playwright/test';
import { signUpViaApi } from './helpers';

test('a visitor without a session is sent to sign in', async ({ page }) => {
  await page.goto('/stock');
  await expect(page).toHaveURL(/\/signin$/);
  await expect(page.getByLabel('Shop ID')).toBeVisible();
});

test('a signed-in write without the anti-forgery header is refused', async ({ page }) => {
  await signUpViaApi(page);
  const res = await page.request.post('/v1/inventory/locations', {
    headers: { 'Content-Type': 'application/json' },
    data: { code: 'WH', name: 'Warehouse', type: 'warehouse' },
  });
  expect(res.status()).toBe(403);
  const withHeader = await page.request.post('/v1/inventory/locations', {
    headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'ims' },
    data: { code: 'WH', name: 'Warehouse', type: 'warehouse' },
  });
  expect(withHeader.status()).toBe(201);
});

test('the API does not leak errors or accept unknown fields', async ({ page }) => {
  await signUpViaApi(page);
  const res = await page.request.post('/v1/inventory/locations', {
    headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'ims' },
    data: {
      code: 'X1',
      name: 'X',
      type: 'store',
      tenantId: '00000000-0000-0000-0000-000000000000',
    },
  });
  expect(res.status()).toBe(400);
  const body = await res.json();
  expect(body.error.code).toBe('VALIDATION_FAILED');
  expect(JSON.stringify(body)).not.toMatch(/stack|at Object|SELECT/i);
});
