import { expect, test } from '@playwright/test';
import { createShoeViaApi, expectOnHand, receiveViaApi, signUpViaApi } from './helpers';

/**
 * The till keeps selling with no internet: sales are saved on the device with their own id and
 * sent when the connection returns. Sending one again never records it twice.
 */
test('sells offline, syncs when back online, and never double-counts', async ({
  page,
  context,
}) => {
  const shop = await signUpViaApi(page, 'Offline Shoes');
  const code = `OFL${Date.now().toString(36).slice(-4).toUpperCase()}`;
  const shoe = await createShoeViaApi(page, code, 'Pokhara Walker');
  const size40 = shoe.variants.find((v) => v.size === '40')!;
  await receiveViaApi(page, size40.id, shop.locationId, 5);

  await test.step('open the till online so the device keeps a copy', async () => {
    await page.goto('/sell');
    await expect(page.getByTestId('device-copy')).toContainText('1 styles');
    // Let the service worker take control, then load once more so it caches the till's data.
    await page.evaluate(async () => {
      await navigator.serviceWorker.ready;
    });
    await page.reload();
    await expect(page.getByTestId('device-copy')).toBeVisible();
    await expect
      .poll(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller)))
      .toBe(true);
  });

  await test.step('lose the internet and reopen the till', async () => {
    await context.setOffline(true);
    await page.reload();
    await expect(page.getByRole('status', { name: 'Connection status' })).toContainText('Offline');
    await expect(page.getByRole('heading', { name: 'Sell' })).toBeVisible();
  });

  for (const n of [1, 2]) {
    await test.step(`sell pair ${n} while offline`, async () => {
      const scan = page.getByPlaceholder('Scan barcode or type SKU');
      await scan.fill(size40.sku);
      await scan.press('Enter');
      const basket = page.getByLabel('Basket');
      await expect(basket).toContainText('Pokhara Walker');
      await basket.getByRole('button', { name: /^Complete sale/ }).click();
      const receipt = page.getByRole('dialog', { name: 'Receipt' });
      await expect(receipt).toContainText('Saved on this device, will sync');
      await expect(receipt).toContainText('PROVISIONAL');
      // Rs 2,500 including 13% VAT: VAT Rs 287.61, as on the server.
      await expect(receipt).toContainText('287.61');
      await receipt.getByRole('button', { name: 'New sale' }).click();
      await expect(page.getByRole('status', { name: 'Connection status' })).toContainText(
        `${n} to sync`,
      );
    });
  }

  await test.step('nothing reached the server yet', async () => {
    await expectOnHand(page, size40.id, 5);
  });

  await test.step('back online: the queue syncs', async () => {
    await context.setOffline(false);
    const status = page.getByRole('status', { name: 'Connection status' });
    await expect(status).toContainText('Online');
    const sync = status.getByRole('button', { name: 'Sync now' });
    if (await sync.isVisible()) await sync.click();
    await expect(status).not.toContainText('to sync', { timeout: 20_000 });
    await expectOnHand(page, size40.id, 3);
    const sales = await (await page.request.get('/v1/sales?limit=10')).json();
    expect(sales.items).toHaveLength(2);
  });

  await test.step('sending a synced sale again does not count it twice', async () => {
    const synced = await page.evaluate(
      () =>
        new Promise<{ id: string; body: unknown }[]>((resolve, reject) => {
          const open = indexedDB.open('ims-offline');
          open.onerror = () => reject(open.error);
          open.onsuccess = () => {
            const req = open.result.transaction('sales').objectStore('sales').getAll();
            req.onsuccess = () =>
              resolve(
                (req.result as { id: string; body: unknown; status: string }[]).filter(
                  (s) => s.status === 'synced',
                ),
              );
            req.onerror = () => reject(req.error);
          };
        }),
    );
    expect(synced).toHaveLength(2);
    const replay = await page.request.post('/v1/sales', {
      headers: {
        'X-Requested-With': 'ims',
        'Content-Type': 'application/json',
        'Idempotency-Key': synced[0]!.id,
      },
      data: synced[0]!.body,
    });
    expect(replay.status()).toBe(200);
    expect(replay.headers()['idempotent-replayed']).toBe('true');
    await expectOnHand(page, size40.id, 3);
    const sales = await (await page.request.get('/v1/sales?limit=10')).json();
    expect(sales.items).toHaveLength(2);
  });
});
