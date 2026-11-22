import { defineConfig, devices } from '@playwright/test';

const PORT = 5173;

/**
 * Phase 0 e2e smoke runs against the Vite dev server only (no API needed: the shell shows the server as
 * "Not working" and the test asserts exactly that). Full-stack journeys (docs/09 §3) are added per phase
 * and will start the API, worker and containers as well.
 */
export default defineConfig({
  testDir: './e2e',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['github'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: `http://localhost:${PORT}`,
    trace: 'retain-on-failure',
    locale: 'en-NG',
    timezoneId: 'Africa/Lagos',
  },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'] } },
    // Phones and tablets are first-class (docs/07 §1): bottom tab bar on small screens.
    { name: 'phone', use: { ...devices['Pixel 7'] } },
  ],
  webServer: {
    command: 'pnpm --filter @gdas/web dev --port 5173 --strictPort',
    url: `http://localhost:${PORT}`,
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
  },
});
