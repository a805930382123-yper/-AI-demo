import { defineConfig, devices } from '@playwright/test';

const origin = 'http://127.0.0.1:4199';
const executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE;

export default defineConfig({
  testDir: './tests/e2e',
  use: {
    ...devices['Desktop Chrome'],
    baseURL: origin,
    launchOptions: executablePath ? { executablePath } : {},
  },
  webServer: {
    command: 'npm run dev -- --host 127.0.0.1 --port 4199 --strictPort',
    url: origin,
    reuseExistingServer: false,
  },
});
