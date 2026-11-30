import { defineConfig, devices } from '@playwright/test';

/**
 * Playwright config for the Angular e2e suite.
 * test/run-tests.ts sets APP_URL (the built Angular app), MOCK_SERVER_URL and ANGULAR_MAJOR.
 */
const browsers = (process.env.TEST_BROWSERS ?? 'chromium,firefox,webkit')
  .split(',')
  .map((b) => b.trim())
  .filter(Boolean);
const deviceByBrowser: Record<string, (typeof devices)[string]> = {
  chromium: devices['Desktop Chrome'],
  firefox: devices['Desktop Firefox'],
  webkit: devices['Desktop Safari'],
};

export default defineConfig({
  testDir: '.',
  testMatch: '*.e2e.ts',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? 'github' : 'list',
  outputDir: '../.work/test-results',
  use: {
    baseURL: process.env.APP_URL,
    trace: 'retain-on-failure',
  },
  projects: browsers.map((name) => ({
    name: `angular-${process.env.ANGULAR_MAJOR ?? '?'}-${name}`,
    use: { ...deviceByBrowser[name] },
  })),
});
