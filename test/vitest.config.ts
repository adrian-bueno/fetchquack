import { defineConfig } from 'vitest/config';
import { playwright } from '@vitest/browser-playwright';
import { msw } from 'msw/vite';
import { fileURLToPath } from 'node:url';

const srcDir = fileURLToPath(new URL('../src', import.meta.url));

/**
 * TEST_COVERAGE=1 (bun run test:coverage): run the Node.js project against the sources instead of dist/
 * and measure coverage of src/ (v8). `fetchquack` and `fetchquack/interceptors/*` are aliased to the source entry files.
 */
const coverage = Boolean(process.env.TEST_COVERAGE);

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
  // Serves MSW's service worker script for the MSW specs in browser mode (#msw → runtimes/msw/browser.ts)
  plugins: [msw({ mode: 'worker-only' })],
  define: {
    __MOCK_SERVER_URL__: JSON.stringify(mockServerUrl),
  },
  resolve: coverage
    ? {
        alias: [
          { find: /^fetchquack\/interceptors\/(.*)$/, replacement: `${srcDir}/interceptors/$1-interceptor.ts` },
          { find: /^fetchquack$/, replacement: `${srcDir}/server/index.ts` },
        ],
      }
    : undefined,
  test: {
    include: ['specs/**/*.test.ts'],
    coverage: {
      provider: 'v8',
      allowExternal: true,
      include: [`${srcDir}/**/*.ts`],
      // The browser strategy (XMLHttpRequest) is covered by the browser project, which runs against dist/
      exclude: [`${srcDir}/browser/**`],
      reporter: ['text-summary', 'text', 'html', 'json-summary'],
      reportsDirectory: './.work/coverage',
      thresholds: {
        '../src/common/**': { lines: 90 },
      },
    },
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
