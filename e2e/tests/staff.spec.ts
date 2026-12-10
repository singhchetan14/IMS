import { expect, test } from '@playwright/test';
import { signUpViaApi } from './helpers';

test('the owner adds a cashier, who can sell but not manage staff', async ({ page, browser }) => {
  const shop = await signUpViaApi(page);
  const email = `cashier-${Date.now()}@example.com`;
  const password = 'a long cashier passphrase';

  await test.step('owner adds a cashier on the Staff page', async () => {
    await page.goto('/users');
    await page.getByLabel('Name').fill('Sita');
    await page.getByLabel('Email').fill(email);
    await page.getByLabel('Password').fill(password);
    await page.getByLabel('Role').selectOption({ label: 'Cashier' });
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
