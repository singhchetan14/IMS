import { expect, test } from '@playwright/test';
import { base32Decode, totp } from '../../apps/api/src/modules/identity/totp';
import { PASSWORD, signUpViaApi } from './helpers';

/** A code for `offset` 30-second steps from now; the server accepts the neighbouring steps. */
function codeFor(secret: string, offset = 0): string {
  return totp(base32Decode(secret.replace(/\s+/g, '')), Date.now() + offset * 30_000);
}

test('the owner turns on two-factor sign-in and signs back in with a code', async ({ page }) => {
  const shop = await signUpViaApi(page);
  let secret = '';

  await test.step('owners are reminded to set it up', async () => {
    await page.goto('/');
    await expect(page.getByText('Owners and admins must use two-factor sign-in')).toBeVisible();
    await page.getByRole('link', { name: 'Set it up now' }).click();
    await expect(page.getByRole('heading', { name: 'My account' })).toBeVisible();
  });

  await test.step('scan the QR code, confirm a code, see the recovery codes once', async () => {
    await page.getByRole('button', { name: 'Set up two-factor sign-in' }).click();
    await expect(page.getByRole('img', { name: /QR code/ })).toBeVisible();
    secret = (await page.getByTestId('totp-secret').textContent()) ?? '';
    expect(secret.replace(/\s+/g, '')).toMatch(/^[A-Z2-7]{32}$/);
    await page.getByLabel('Code from the app').fill(codeFor(secret, -1));
    await page.getByRole('button', { name: 'Turn on' }).click();
    const codes = page.getByRole('list', { name: 'Recovery codes' }).getByRole('listitem');
    await expect(codes).toHaveCount(10);
    await page.getByRole('button', { name: 'I have saved them' }).click();
    await expect(codes).toHaveCount(0);
    await expect(page.getByText('Owners and admins must use two-factor sign-in')).toHaveCount(0);
  });

  await test.step('sign out and back in with password and code', async () => {
    await page.getByRole('main').getByRole('button', { name: 'Sign out' }).click();
    await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
    await page.getByLabel('Shop ID').fill(shop.slug);
    await page.getByLabel('Email').fill('asha@example.com');
    await page.getByLabel('Password').fill(PASSWORD);
    await page.getByRole('button', { name: 'Sign in' }).click();

    const code = page.getByLabel('Code from your authenticator app');
    await expect(code).toBeVisible();
    await code.fill('000000');
    await page.getByRole('button', { name: 'Verify' }).click();
    await expect(page.getByRole('alert')).toContainText('That code is not right');

    await code.fill(codeFor(secret));
    await page.getByRole('button', { name: 'Verify' }).click();
    await expect(page.getByRole('link', { name: /home/i }).first()).toBeVisible();
    await page.goto('/account');
    await expect(page.getByText('You enter a code from your authenticator app')).toBeVisible();
  });
});
