import { defineConfig, devices } from '@playwright/test';

const { defaultBrowserType: _iphone15BrowserType, ...iphone15ChromiumUse } =
  devices['iPhone 15'];

export default defineConfig({
  testDir: './tests/e2e',
  timeout: 45_000,
  expect: {
    timeout: 10_000,
  },
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: [['list']],
  use: {
    baseURL: 'http://127.0.0.1:4173',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    {
      name: 'webkit-iphone-15',
      use: {
        ...devices['iPhone 15'],
        browserName: 'webkit',
      },
    },
    {
      name: 'chromium-iphone-15',
      use: {
        ...iphone15ChromiumUse,
        browserName: 'chromium',
      },
    },
    {
      name: 'webkit-iphone-se',
      use: {
        ...devices['iPhone SE (3rd gen)'],
        browserName: 'webkit',
      },
    },
    {
      name: 'webkit-iphone-15-landscape',
      use: {
        ...devices['iPhone 15 landscape'],
        browserName: 'webkit',
      },
    },
  ],
  webServer: {
    command: 'npm run preview -- --host 127.0.0.1 --port 4173 --strictPort',
    url: 'http://127.0.0.1:4173',
    reuseExistingServer: !process.env.CI,
    timeout: 30_000,
  },
});
