/**
 * Angular e2e suite for fetchquack/ngx.
 * Runs unchanged against every Angular test app (test/angular/vNN), built from the shared source in test/angular/app.
 */
import { test, expect, type Page } from '@playwright/test';

const mockServerUrl = process.env.MOCK_SERVER_URL ?? 'http://localhost:3000';
const angularMajor = process.env.ANGULAR_MAJOR ?? '';

async function openApp(page: Page) {
  await page.goto(`/?api=${encodeURIComponent(mockServerUrl)}`);
  await page.waitForFunction(() => (window as any).ngxHarnessReady === true || (window as any).ngxHarnessError, undefined, { timeout: 15_000 });
  const bootError = await page.evaluate(() => (window as any).ngxHarnessError);
  expect(bootError, 'Angular app failed to bootstrap').toBeUndefined();
}

function harness<T>(page: Page, name: string): Promise<T> {
  return page.evaluate((fn) => (window as any).ngxHarness[fn](), name) as Promise<T>;
}

test.beforeEach(async ({ page }) => {
  await openApp(page);
});

test('runs on the expected Angular major', async ({ page }) => {
  const version = await page.evaluate(() => (window as any).ngxHarness.angularVersion as string);
  expect(version.split('.')[0]).toBe(angularMajor);
});

test.describe('NgxHttpClient.fetch', () => {
  test('returns parsed JSON as a Promise', async ({ page }) => {
    expect(await harness(page, 'fetchPromise')).toMatchObject({ message: 'Hello, World!' });
  });

  test('returns parsed JSON as an Observable', async ({ page }) => {
    expect(await harness(page, 'fetchObservable')).toMatchObject({ message: 'Hello, World!' });
  });

  test('returns text when parseJson is false', async ({ page }) => {
    const text = await harness<string>(page, 'fetchText');
    expect(typeof text).toBe('string');
    expect(JSON.parse(text).message).toBe('Hello, World!');
  });

  test('sends JSON bodies', async ({ page }) => {
    expect(await harness(page, 'fetchPost')).toEqual({ hello: 'angular' });
  });

  test('rejects with HttpError on HTTP errors', async ({ page }) => {
    expect(await harness(page, 'fetchError')).toEqual({ thrown: true, name: 'HttpError', statusCode: 404 });
  });

  test('aborts the request when the Observable is unsubscribed', async ({ page }) => {
    expect(await harness(page, 'unsubscribeAbortsFetch')).toEqual({ aborted: true, emitted: false });
  });
});

test.describe('Interceptors in the Angular injection context', () => {
  test('global interceptors from provideNgxHttpClient can use inject()', async ({ page }) => {
    const headers = await harness<Record<string, string>>(page, 'globalInterceptorInject');
    expect(headers['x-global-inject']).toBe('ok');
  });

  test('per-request interceptors can use inject()', async ({ page }) => {
    const headers = await harness<Record<string, string>>(page, 'requestInterceptorInject');
    expect(headers['x-request-inject']).toBe('ok');
    expect(headers['x-global-inject']).toBe('ok');
  });
});

test.describe('NgxHttpClient.fetchStream', () => {
  test('streams text chunks', async ({ page }) => {
    expect(await harness(page, 'streamText')).toBe('Chunk 1 of 3\nChunk 2 of 3\nChunk 3 of 3\n');
  });

  test('streams binary chunks', async ({ page }) => {
    const chunks = await harness<number[][]>(page, 'streamBinary');
    expect(chunks.flat()).toEqual([...Array(10).fill(0), ...Array(10).fill(1), ...Array(10).fill(2)]);
  });
});

test.describe('NgxHttpClient.sse', () => {
  test('emits parsed SSE events', async ({ page }) => {
    const events = await harness<Array<{ id?: string; data: { message: string } }>>(page, 'sseEvents');
    expect(events).toHaveLength(3);
    expect(events.map((e) => e.id)).toEqual(['1', '2', '3']);
  });

  test('updates the view from SSE events (change detection)', async ({ page }) => {
    await page.click('#start-sse');
    await expect(page.locator('#sse-count')).toHaveText('events: 3');
    await expect(page.locator('#sse-last')).not.toHaveText('last: ');
  });
});
