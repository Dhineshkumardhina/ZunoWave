import { defineConfig, devices } from '@playwright/test';

const E2E_PORT = 3198;
const E2E_ORIGIN = `http://127.0.0.1:${E2E_PORT}`;

export default defineConfig({
  testDir: './e2e',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 45_000,
  use: {
    baseURL: E2E_ORIGIN,
    trace: 'on-first-retry',
  },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
    },
  ],
  webServer: {
    command: 'node dist-server/server.js',
    url: `${E2E_ORIGIN}/api/health`,
    reuseExistingServer: false,
    timeout: 30_000,
    env: {
      NODE_ENV: 'production',
      PORT: String(E2E_PORT),
      BETTER_AUTH_URL: E2E_ORIGIN,
      APP_URL: E2E_ORIGIN,
    },
  },
});
