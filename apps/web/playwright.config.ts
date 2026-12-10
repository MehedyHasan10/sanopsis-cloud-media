import { defineConfig, devices } from '@playwright/test';

/**
 * E2E tests run against `next start` (after `npm run build`) on port 3000, or against an already
 * running deployment when PLAYWRIGHT_BASE_URL is set (no server is started then).
 */
const externalBaseUrl = process.env.PLAYWRIGHT_BASE_URL;
const baseURL = externalBaseUrl ?? 'http://localhost:3000';
// Optional installed-browser channel (e.g. PLAYWRIGHT_CHANNEL=msedge or chrome) when the bundled
// Playwright browsers are not downloaded on this machine.
const channel = process.env.PLAYWRIGHT_CHANNEL || undefined;

export default defineConfig({
  testDir: './e2e',
  timeout: 90_000,
  expect: { timeout: 20_000 },
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  reporter: process.env.CI ? [['github'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'], channel } },
    { name: 'mobile', use: { ...devices['Pixel 7'], channel } },
  ],
  webServer: externalBaseUrl
    ? undefined
    : {
        command: 'npm run start',
        url: `${baseURL}/login`,
        reuseExistingServer: true,
        timeout: 120_000,
        stdout: 'pipe',
        stderr: 'pipe',
      },
});
