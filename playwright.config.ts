import { defineConfig, devices } from '@playwright/test';

// Expects the app on http://localhost:5173 (`npm run dev`). CHANNEL=chrome uses the installed browser.
export default defineConfig({
  testDir: './e2e',
  timeout: 60_000,
  workers: 3,
  fullyParallel: true,
  reporter: [['list']],
  use: {
    baseURL: process.env.BASE_URL ?? 'http://localhost:5173',
    channel: process.env.CHANNEL,
    screenshot: 'only-on-failure',
    launchOptions: { args: ['--enable-unsafe-swiftshader'] },
  },
  projects: [{ name: 'desktop', use: { ...devices['Desktop Chrome'], channel: process.env.CHANNEL } }],
});
