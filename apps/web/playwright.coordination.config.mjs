import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './tests/coordination',
  timeout: 45000,
  workers: 2,
  reporter: 'list',
  use: { baseURL: 'http://localhost:8173', channel: process.env.PLAYWRIGHT_CHANNEL || undefined, screenshot: 'only-on-failure' },
  webServer: { command: 'node ../../scripts/serve-coordination.mjs 8173', url: 'http://localhost:8173', reuseExistingServer: !process.env.CI },
});
