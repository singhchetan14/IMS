import { expect, test } from '@playwright/test';
import {
  createShoeViaApi,
  expectOnHand,
  PASSWORD,
  receiveViaApi,
  signUpViaApi,
  stockRow,
  uniqueSlug,
} from './helpers';

test('a new shop signs up, adds a product, receives stock and sells a pair', async ({ page }) => {
  const slug = uniqueSlug('shop');
  const code = `TRK${Date.now().toString(36).slice(-4).toUpperCase()}`;

  await test.step('sign up', async () => {
    await page.goto('/signup');
    await page.getByLabel('Business name').fill('Himal Footwear');
    await page.getByLabel('Shop ID').fill(slug);
    await page.getByLabel('Your name').fill('Asha Gurung');
    await page.getByLabel('Email').fill('asha@example.com');
    await page.getByLabel('Password').fill(PASSWORD);
    await page.getByRole('button', { name: /create/i }).click();
    await expect(page).toHaveURL(/\/$/);
  });

  await test.step('add a product with a size grid', async () => {
    await page.goto('/products');
    await page.getByRole('button', { name: 'Add product' }).click();
    const dialog = page.getByRole('dialog', { name: 'Add product' });
    await dialog.getByLabel('Name', { exact: true }).fill('Trail Runner');
    await dialog.getByLabel('Code').fill(code);
    await dialog.getByLabel('Price (Rs)').fill('2500');
    await dialog.getByLabel('Colours').fill('Black');
    for (const size of ['40', '41']) {
      const chip = dialog.getByRole('button', { name: size, exact: true });
      if ((await chip.getAttribute('aria-pressed')) !== 'true') await chip.click();
    }
    await dialog.getByRole('button', { name: 'Save product' }).click();
    await expect(dialog).toBeHidden();
    await expect(page.getByText('Trail Runner').first()).toBeVisible();
  });

  await test.step('receive 5 pairs of size 40', async () => {
    await page.goto('/stock');
    await page.getByRole('button', { name: 'Receive stock' }).first().click();
    const dialog = page.getByRole('dialog', { name: 'Receive stock' });
    await dialog.getByLabel('Item').selectOption({ label: `Black 40 (${code}-BLA-40)` });
    await dialog.getByLabel('Quantity').fill('5');
    await dialog.getByRole('button', { name: 'Save' }).click();
    await expect(dialog).toBeHidden();
    await expect(stockRow(page, `${code}-BLA-40`).or(stockRow(page, 'Trail Runner'))).toContainText(
      '5',
    );
  });

  await test.step('sell one pair at the till for cash', async () => {
    await page.goto('/sell');
    await page.getByPlaceholder('Scan barcode or type SKU').fill(`${code}-BLA-40`);
    await page.getByPlaceholder('Scan barcode or type SKU').press('Enter');
    const basket = page.getByLabel('Basket');
    await expect(basket).toContainText('Trail Runner');
    await expect(basket).toContainText('VAT 13%');
    await basket.getByRole('button', { name: /^Complete sale/ }).click();
    const receipt = page.getByRole('dialog', { name: 'Receipt' });
    await expect(receipt).toBeVisible();
    await expect(receipt).toContainText('VAT 13%');
    // Rs 2,500 including 13% VAT: VAT = 2500 × 13 / 113 = Rs 287.61.
    await expect(receipt).toContainText('287.61');
    await receipt.getByRole('button', { name: 'New sale' }).click();
  });

  await test.step('stock went down by one', async () => {
    await page.goto('/stock');
    const row = stockRow(page, 'Trail Runner');
    await expect(row).toHaveCount(1);
    await expect(row).toContainText('4');
  });
});

test('selling more than is in stock is refused with a clear message', async ({ page }) => {
  const shop = await signUpViaApi(page);
  const shoe = await createShoeViaApi(
    page,
    `OVR${Date.now().toString(36).slice(-4).toUpperCase()}`,
    'City Walker',
  );
  const variant = shoe.variants[0]!;
  await receiveViaApi(page, variant.id, shop.locationId, 2);

  await page.goto('/stock');
  const row = stockRow(page, 'City Walker');
  await row.getByRole('button', { name: 'Sell' }).click();
  const dialog = page.getByRole('dialog', { name: 'Record a sale' });
  await dialog.getByLabel('Quantity').fill('3');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog.getByRole('alert')).toHaveText('Not enough stock: only 2 available.');
  await expectOnHand(page, variant.id, 2);
});
