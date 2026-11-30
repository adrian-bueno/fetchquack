import { defineConfig } from 'vitest/config';
import { playwright } from '@vitest/browser-playwright';

/** Mock server URL, set by test/run-tests.ts. */
const mockServerUrl = process.env.MOCK_SERVER_URL ?? 'http://localhost:3000';

/** Browsers for the browser project (comma separated), e.g. TEST_BROWSERS=chromium,firefox. */
const browsers = (process.env.TEST_BROWSERS ?? 'chromium,firefox,webkit')
  .split(',')
  .map((name) => name.trim())
  .filter(Boolean) as Array<'chromium' | 'firefox' | 'webkit'>;

/**
 * Optional branded browser channel for the chromium instance, e.g. TEST_BROWSER_CHANNEL=chrome or msedge
 * (uses the browser installed on the machine instead of Playwright's Chromium build).
 */
const channel = process.env.TEST_BROWSER_CHANNEL || undefined;

export default defineConfig({
  define: {
    __MOCK_SERVER_URL__: JSON.stringify(mockServerUrl),
  },
  test: {
    include: ['specs/**/*.test.ts'],
    projects: [
      {
        extends: true,
        test: {
          name: 'node',
          environment: 'node',
        },
      },
      {
        extends: true,
        test: {
          name: 'browser',
          browser: {
            enabled: true,
            headless: true,
            provider: playwright(channel ? { launchOptions: { channel } } : {}),
            instances: browsers.map((browser) => ({ browser })),
          },
        },
      },
    ],
  },
});
