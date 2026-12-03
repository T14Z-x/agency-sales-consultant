import { defineConfig, devices } from '@playwright/test';

const FRONTEND_PORT = 3002;
const BASE_URL = `http://127.0.0.1:${FRONTEND_PORT}`;
const API_URL = process.env.E2E_LIVE_API_URL ?? 'http://127.0.0.1:8001';

export default defineConfig({
  testDir: './tests/e2e-live',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [
    ['list'],
    ['html', { open: 'never', outputFolder: 'playwright-report-live' }],
  ],
  use: {
    baseURL: BASE_URL,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    video: 'off',
  },
  projects: [
    {
      name: 'live-desktop-chromium',
      use: {
        ...devices['Desktop Chrome'],
        viewport: { width: 1280, height: 800 },
      },
    },
  ],
  webServer: {
    command: `npx next dev --hostname 127.0.0.1 --port ${FRONTEND_PORT}`,
    url: BASE_URL,
    reuseExistingServer: false,
    timeout: 120_000,
    env: {
      ...process.env,
      NEXT_DIST_DIR: '.next-e2e-live',
      NEXT_PUBLIC_API_URL: API_URL,
    },
  },
});
