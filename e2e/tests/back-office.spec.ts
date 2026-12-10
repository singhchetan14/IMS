import { expect, test } from '@playwright/test';
import { createShoeViaApi, expectOnHand, receiveViaApi, signUpViaApi } from './helpers';

test('a purchase order is created, placed and partly received into stock', async ({ page }) => {
  await signUpViaApi(page);
  const code = `PO${Date.now().toString(36).slice(-4).toUpperCase()}`;
  const shoe = await createShoeViaApi(page, code, 'Everest Trekker');

  await test.step('add a supplier', async () => {
    await page.goto('/purchasing?tab=suppliers');
    await page.getByLabel('Name', { exact: true }).fill('Kathmandu Shoe Traders');
    await page.getByLabel('Code').fill('KST');
    await page.getByRole('button', { name: 'Add supplier' }).click();
    await expect(page.getByText('Kathmandu Shoe Traders').first()).toBeVisible();
  });

  await test.step('create a draft order for sizes 40 and 41, 4 pairs each', async () => {
    await page.goto('/purchasing');
    await page.getByRole('button', { name: 'New order' }).click();
    const dialog = page.getByRole('dialog', { name: 'New purchase order' });
    await dialog.getByLabel('Product').selectOption({ label: `Everest Trekker (${code})` });
    const sizes = dialog.getByRole('group', { name: 'Sizes' });
    for (const size of ['40', '41']) {
      const chip = sizes.getByRole('button', { name: size, exact: true });
      if ((await chip.getAttribute('aria-pressed')) !== 'true') await chip.click();
    }
    const size42 = sizes.getByRole('button', { name: '42', exact: true });
    if ((await size42.getAttribute('aria-pressed')) === 'true') await size42.click();
    await dialog.getByLabel('Pairs per size').fill('4');
    await dialog.getByLabel('Cost per pair (Rs, before VAT)').fill('1500');
    await dialog.getByRole('button', { name: 'Add to order' }).click();
    await dialog.getByRole('button', { name: 'Save draft order' }).click();
  });

  const order = page.getByRole('dialog', { name: 'Purchase order' });
  await test.step('mark it as ordered', async () => {
    await expect(order).toBeVisible();
    await order.getByRole('button', { name: 'Mark as ordered' }).click();
    await expect(order.getByRole('button', { name: 'Receive delivery' })).toBeVisible();
  });

  await test.step('receive 3 of the 4 pairs of size 40', async () => {
    await order.getByRole('button', { name: 'Receive delivery' }).click();
    await order.getByLabel(/Black 40/).fill('3');
    // Size 41 did not come with this delivery.
    await order.getByLabel(/Black 41/).fill('');
    await order.getByRole('button', { name: 'Receive into stock' }).click();
    await expect(order.getByRole('button', { name: 'Receive into stock' })).toBeHidden();
  });

  const size40 = shoe.variants.find((v) => v.size === '40')!;
  const size41 = shoe.variants.find((v) => v.size === '41')!;
  await expectOnHand(page, size40.id, 3);
  await expectOnHand(page, size41.id, 0);
});

test('a stock count that finds fewer pairs sets the balance to what was counted', async ({
  page,
}) => {
  const shop = await signUpViaApi(page);
  const code = `CNT${Date.now().toString(36).slice(-4).toUpperCase()}`;
  const shoe = await createShoeViaApi(page, code, 'Pokhara Sandal');
  const variant = shoe.variants[0]!;
  await receiveViaApi(page, variant.id, shop.locationId, 6);

  await page.goto('/counts');
  await page.getByRole('button', { name: 'New count' }).click();
  const create = page.getByRole('dialog', { name: 'New count' });
  await create.getByRole('button', { name: 'Start counting' }).click();

  const count = page.getByRole('dialog', { name: 'Count' });
  await expect(count.getByLabel('Scan barcode or type SKU')).toBeVisible();
  await count.getByLabel('Scan barcode or type SKU').fill(variant.sku);
  await count.getByLabel('Pairs').fill('4');
  await count.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(count.getByRole('row').filter({ hasText: variant.sku })).toContainText('4');
  await count.getByRole('button', { name: 'Finish counting' }).click();
  await count.getByRole('button', { name: 'Post to stock' }).click();
  await expect(count.getByRole('button', { name: 'Post to stock' })).toBeHidden();

  await expectOnHand(page, variant.id, 4);
});

test('the audit log verifies, and the app switches to Nepali', async ({ page }) => {
  await signUpViaApi(page);
  await page.goto('/audit');
  await page.getByRole('button', { name: 'Verify chain' }).click();
  await expect(page.getByText(/All \d+ events check out/)).toBeVisible();

  await page.goto('/');
  await page.getByLabel('Language').filter({ visible: true }).first().selectOption('ne');
  const nav = page.getByRole('navigation', { name: 'Main' });
  await expect(nav.getByText('मौज्दात')).toBeVisible();
  await page.getByLabel('भाषा').filter({ visible: true }).first().selectOption('en');
  await expect(nav.getByText('Stock')).toBeVisible();
});
