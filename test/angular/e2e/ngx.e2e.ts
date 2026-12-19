/**
 * Angular e2e suite for fetchquack/ngx.
 * Runs unchanged against every Angular test app (test/angular/vNN), built from the shared source in test/angular/app.
 */
import { test, expect, type Page } from '@playwright/test';

const mockServerUrl = process.env.MOCK_SERVER_URL ?? 'http://localhost:3000';
const angularMajor = process.env.ANGULAR_MAJOR ?? '';

async function openApp(page: Page) {
  await page.goto(`/?api=${encodeURIComponent(mockServerUrl)}`);
  await page.waitForFunction(() => (window as any).ngxHarnessReady === true || (window as any).ngxHarnessError, undefined, {
    timeout: 15_000,
  });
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

  test('reads the body as responseType', async ({ page }) => {
    expect(await harness(page, 'fetchResponseType')).toEqual({ text: 'string', bytes: 5 });
  });

  test("observe: 'response' resolves data, status and headers as a Promise", async ({ page }) => {
    const response = await harness<{ data: unknown; status: number; contentType: string }>(page, 'fetchObserveResponsePromise');
    expect(response.data).toEqual({ status: 201 });
    expect(response.status).toBe(201);
    expect(response.contentType).toContain('application/json');
  });

  test("observe: 'response' resolves data and status as an Observable", async ({ page }) => {
    expect(await harness(page, 'fetchObserveResponseObservable')).toEqual({ data: 'xxxx', status: 200 });
  });

  test("observe: 'raw' resolves the native Response (Promise and Observable)", async ({ page }) => {
    expect(await harness(page, 'fetchObserveRaw')).toEqual({ promised: 6, observed: 'xx' });
  });

  test('sends headers given as Headers or [name, value] pairs', async ({ page }) => {
    expect(await harness(page, 'fetchHeadersInit')).toEqual(['a', 'b']);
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

  test('a provideNgxHttpClient() in a lazy route (child environment injector) configures NgxHttpClient there', async ({ page }) => {
    expect(await harness(page, 'routeLevelProvider')).toEqual({
      // The route's client replaces the root one: its interceptors run, the root's global interceptors don't
      viaClient: { route: 'admin', global: null },
      viaSignal: { route: 'admin', global: null },
      // The root client is unaffected
      viaRoot: { route: null, global: 'ok' },
    });
  });

  test('passes request metadata to the interceptors', async ({ page }) => {
    expect(await harness(page, 'requestMetadata')).toEqual(['promise', 'observable', 'stream']);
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

  test('completes when the server closes the stream (autoReconnect off)', async ({ page }) => {
    expect(await harness(page, 'sseCompletes')).toBe(2);
  });

  test('keeps the Observable alive and reconnects after a transient error (autoReconnect on)', async ({ page }) => {
    expect(await harness(page, 'sseReconnectAfterError')).toEqual({ data: ['flaky 1', 'flaky 2'] });
  });

  test('errors once the retries are exhausted (autoReconnect on)', async ({ page }) => {
    const result = await harness<{ error: string | null }>(page, 'sseMaxRetriesError');
    expect(result.error).toContain('Maximum retry attempts');
  });

  test('updates the view from SSE events (change detection)', async ({ page }) => {
    await page.click('#start-sse');
    await expect(page.locator('#sse-count')).toHaveText('events: 3');
    await expect(page.locator('#sse-last')).not.toHaveText('last: ');
  });
});

test.describe('Signal helpers', () => {
  test('fetchSignal loads the body into signals', async ({ page }) => {
    expect(await harness(page, 'signalFetch')).toEqual({
      initial: { status: 'loading', isLoading: true },
      final: { status: 'resolved', isLoading: false, message: 'Hello, World!', error: null },
    });
  });

  test('fetchSignal exposes HTTP errors', async ({ page }) => {
    expect(await harness(page, 'signalFetchError')).toEqual({ status: 'error', value: null, name: 'HttpError', statusCode: 404 });
  });

  test('fetchSignal reload() re-evaluates the request function and keeps the value while loading', async ({ page }) => {
    expect(await harness(page, 'signalFetchReload')).toEqual({
      first: 201,
      duringReload: { status: 'loading', value: 201 },
      second: 202,
      third: 'string',
    });
  });

  test('fetchSignal with immediate: false waits for reload(), and abort() cancels the request', async ({ page }) => {
    expect(await harness(page, 'signalFetchIdleAbort')).toEqual({ initial: 'idle', loading: 'loading', final: 'aborted', aborted: true });
  });

  test('destroying the injection context aborts the request', async ({ page }) => {
    expect(await harness(page, 'signalDestroyAborts')).toEqual({ aborted: true, status: 'loading' });
  });

  test('throws outside an injection context without an injector', async ({ page }) => {
    const result = await harness<{ thrown: boolean; message?: string }>(page, 'signalOutsideInjectionContext');
    expect(result.thrown).toBe(true);
    expect(result.message).toContain('NG0203');
  });

  test('fetchStreamSignal accumulates the streamed text', async ({ page }) => {
    expect(await harness(page, 'signalStream')).toEqual({
      initial: 'idle',
      status: 'complete',
      value: 'Chunk 1 of 3\nChunk 2 of 3\nChunk 3 of 3\n',
    });
  });

  test('sseSignal tracks the connection status and the latest event', async ({ page }) => {
    expect(await harness(page, 'signalSse')).toEqual({
      initial: 'connecting',
      statusesInCallbacks: ['open'],
      status: 'closed',
      lastId: '3',
      error: null,
    });
  });

  test('sseSignal goes back to connecting while reconnecting, and close() closes it', async ({ page }) => {
    const result = await harness<{ statusesInRetry: string[]; beforeClose: unknown; status: string }>(page, 'signalSseReconnect');
    expect(result.statusesInRetry[0]).toBe('connecting');
    expect(result.beforeClose).toEqual({ error: null });
    expect(result.status).toBe('closed');
  });

  test('renders fetchSignal values in a template (change detection)', async ({ page }) => {
    await expect(page.locator('#greeting-status')).toHaveText('status: idle');
    await page.click('#load-greeting');
    await expect(page.locator('#greeting')).toHaveText('Hello, World!');
    await expect(page.locator('#greeting-status')).toHaveText('status: resolved');
  });
});
