import { defineConfig, devices } from '@playwright/test';

const PORT = 4321;
// Set only by `make smoke`: run against the deployed site instead of a local preview server.
const smokeSiteUrl = process.env['SMOKE_SITE_URL'];

export default defineConfig({
  forbidOnly: Boolean(process.env['CI']),
  retries: 0,
  // In GitHub Actions, failures also become check annotations next to the code.
  reporter: process.env['CI'] ? [['github'], ['list'], ['html', { open: 'never' }]] : [['list'], ['html', { open: 'never' }]],
  use: {
    baseURL: smokeSiteUrl ?? `http://localhost:${PORT}`,
    trace: 'retain-on-failure',
  },
  ...(smokeSiteUrl
    ? {}
    : {
        webServer: {
          // Each test run is a throwaway container; a lock left by an interrupted run must not block it.
          command: `npm run preview -- --host 0.0.0.0 --port ${PORT} --ignore-lock`,
          url: `http://localhost:${PORT}`,
          reuseExistingServer: false,
          timeout: 30_000,
        },
      }),
  projects: [
    { name: 'mocked', testDir: './tests/mocked', use: { ...devices['Desktop Chrome'] } },
    { name: 'integration', testDir: './tests/integration', use: { ...devices['Desktop Chrome'] } },
    { name: 'smoke', testDir: './tests/smoke', use: { ...devices['Desktop Chrome'] } },
  ],
});
