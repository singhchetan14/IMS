import { defineConfig, devices } from '@playwright/test';

const apiPort = process.env.E2E_API_PORT ?? '3401';
const webPort = Number(process.env.E2E_WEB_PORT ?? 4173);

/**
 * End-to-end tests run the production builds: the API (node dist/main.js) on a fresh,
 * migrated database, and the web app through `vite preview`, which proxies /v1 to the API
 * so cookies are same-origin. Build first: `pnpm build`.
 */
export default defineConfig({
  testDir: './tests',
  fullyParallel: false,
  workers: 1,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : [['list']],
  use: {
    baseURL: `http://localhost:${webPort}`,
    trace: process.env.CI ? 'retain-on-failure' : 'off',
    screenshot: 'only-on-failure',
    // Chromium is preinstalled in some environments; point at it with PW_CHROMIUM_PATH.
    launchOptions: process.env.PW_CHROMIUM_PATH
      ? { executablePath: process.env.PW_CHROMIUM_PATH }
      : {},
  },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'] } },
    { name: 'phone', use: { ...devices['Pixel 7'] } },
  ],
  webServer: [
    {
      command: 'node scripts/start-api.mjs',
      url: `http://localhost:${apiPort}/health/ready`,
      env: {
        E2E_API_PORT: apiPort,
        E2E_DATABASE_NAME: process.env.E2E_DATABASE_NAME ?? 'ims_e2e',
      },
      reuseExistingServer: false,
      timeout: 60_000,
      stdout: 'pipe',
    },
    {
      command: `pnpm --filter @ims/web exec vite preview --port ${webPort} --strictPort`,
      url: `http://localhost:${webPort}`,
      env: { IMS_API_PROXY: `http://localhost:${apiPort}` },
      reuseExistingServer: false,
      timeout: 60_000,
    },
  ],
});
