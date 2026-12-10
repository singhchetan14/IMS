import { expect, test } from '@playwright/test';
import { createShoeViaApi, receiveViaApi, signUpViaApi, stockRow } from './helpers';

test('the owner adds a cashier, who can sell but not manage staff', async ({ page, browser }) => {
  const shop = await signUpViaApi(page);
  const email = `cashier-${Date.now()}@example.com`;
  const password = 'a long cashier passphrase';

  // A second outlet with its own stock, which the cashier (assigned to MAIN) must not see.
  const second = await page.request.post('/v1/inventory/locations', {
    headers: { 'X-Requested-With': 'ims', 'Content-Type': 'application/json' },
    data: { code: 'OUT2', name: 'Second Outlet', type: 'store' },
  });
  expect(second.ok()).toBe(true);
  const secondId = ((await second.json()) as { location: { id: string } }).location.id;
  const shoe = await createShoeViaApi(page, 'SCOPE1', 'Scope Runner');
  await receiveViaApi(page, shoe.variants[0]!.id, shop.locationId, 3);
  await receiveViaApi(page, shoe.variants[1]!.id, secondId, 4);

  await test.step('owner adds a cashier on the Staff page', async () => {
    await page.goto('/users');
    await page.getByLabel('Name').fill('Sita');
    await page.getByLabel('Email').fill(email);
    await page.getByLabel('Password').fill(password);
    await page.getByLabel('Role').selectOption({ label: 'Cashier' });
    // Store staff must be given at least one outlet before they can be added.
    await expect(page.getByRole('button', { name: 'Add staff' })).toBeDisabled();
    await page.getByRole('checkbox', { name: /MAIN/ }).check();
    await page.getByRole('button', { name: 'Add staff' }).click();
    await expect(page.getByText(email)).toBeVisible();
  });

  await test.step('the cashier signs in and has no Staff page', async () => {
    const context = await browser.newContext();
    const cashier = await context.newPage();
    await cashier.goto('/signin');
    await cashier.getByLabel('Shop ID').fill(shop.slug);
    await cashier.getByLabel('Email').fill(email);
    await cashier.getByLabel('Password').fill(password);
    await cashier.getByRole('button', { name: /sign in/i }).click();
    await expect(cashier.getByRole('link', { name: /sell/i }).first()).toBeVisible();
    await expect(cashier.getByRole('link', { name: 'Staff' })).toHaveCount(0);

    // Only MAIN's stock, and only MAIN in the location filter.
    await cashier.goto('/stock');
    await expect(stockRow(cashier, 'SCOPE1-BLK-40')).toBeVisible();
    await expect(stockRow(cashier, 'SCOPE1-BLK-41')).toHaveCount(0);
    await expect(cashier.getByText('Second Outlet')).toHaveCount(0);
    await expect(cashier.locator('#loc-filter option')).toHaveCount(2); // "All locations" + MAIN

    await test.step('the owner deactivates the cashier, who is signed out', async () => {
      await page.getByRole('button', { name: 'Manage Sita' }).click();
      await page.getByRole('button', { name: 'Deactivate' }).click();
      await expect(page.getByText('Deactivated and signed out everywhere.')).toBeVisible();
      await expect(page.getByText('Deactivated', { exact: true })).toBeVisible();
      await cashier.reload();
      await expect(cashier.getByRole('heading', { name: 'Sign in' })).toBeVisible();
    });
    await context.close();
  });
});
