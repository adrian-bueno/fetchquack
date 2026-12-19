/**
 * Cancellation through AbortSignal, for every request kind and code path.
 */
import { describe, it, expect, baseUrl } from '#test-api';
import { HttpClient, HttpError } from 'fetchquack';

const SLOW_URL = () => `${baseUrl}/json-delayed?delay=2000`;

describe('Abort', () => {
  it('aborts a regular request', async () => {
    const client = new HttpClient();
    const controller = new AbortController();
    const start = Date.now();
    const promise = client.fetch({ method: 'GET', url: SLOW_URL(), signal: controller.signal });
    setTimeout(() => controller.abort(), 50);

    await expect(promise).rejects.toBeInstanceOf(HttpError);
    expect(Date.now() - start).toBeLessThan(1500);
  });

  it('aborts a request that has a download progress callback', async () => {
    const client = new HttpClient();
    const controller = new AbortController();
    const start = Date.now();
    const promise = client.fetch({ method: 'GET', url: SLOW_URL(), signal: controller.signal, onDownloadProgress: () => {} });
    setTimeout(() => controller.abort(), 50);

    await expect(promise).rejects.toBeInstanceOf(HttpError);
    expect(Date.now() - start).toBeLessThan(1500);
  });

  it('aborts a request that has an upload progress callback', async () => {
    const client = new HttpClient();
    const controller = new AbortController();
    const start = Date.now();
    const promise = client.fetch({
      method: 'POST',
      url: SLOW_URL(),
      body: { hello: 'world' },
      signal: controller.signal,
      onUploadProgress: () => {},
    });
    setTimeout(() => controller.abort(), 50);

    await expect(promise).rejects.toBeInstanceOf(HttpError);
    expect(Date.now() - start).toBeLessThan(1500);
  });

  it('rejects immediately when the signal is already aborted (progress path)', async () => {
    const client = new HttpClient();
    const controller = new AbortController();
    controller.abort();
    const start = Date.now();

    await expect(
      client.fetch({ method: 'GET', url: SLOW_URL(), signal: controller.signal, onDownloadProgress: () => {} })
    ).rejects.toBeInstanceOf(HttpError);
    expect(Date.now() - start).toBeLessThan(1500);
  });

  it('fetchStream stops silently when aborted mid-stream (no onError, no onComplete)', async () => {
    const client = new HttpClient();
    const controller = new AbortController();
    const chunks: string[] = [];
    const errors: unknown[] = [];
    let completed = false;
    await new Promise<void>((resolve) => {
      client.fetchStream({
        method: 'GET',
        url: `${baseUrl}/stream?chunks=10&delay=50`,
        decodeToString: true,
        signal: controller.signal,
        onData: (chunk) => {
          chunks.push(chunk);
          if (chunks.length === 1) {
            controller.abort();
            setTimeout(resolve, 300);
          }
        },
        onError: (error) => errors.push(error),
        onComplete: () => (completed = true),
      });
    });
    expect(chunks.length).toBeLessThan(10);
    expect(errors).toEqual([]);
    expect(completed).toBe(false);
  });

  it('sse does not connect when the signal is already aborted', async () => {
    const client = new HttpClient();
    const controller = new AbortController();
    controller.abort();
    let requests = 0;
    let events = 0;

    client.sse({
      method: 'GET',
      url: `${baseUrl}/sse?count=1&delay=0`,
      signal: controller.signal,
      interceptors: [
        (ctx, next) => {
          requests++;
          return next(ctx);
        },
      ],
      onEvent: () => events++,
    });

    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(requests).toBe(0);
    expect(events).toBe(0);
  });

  it('sse removes its abort listener once the connection is finished', async () => {
    const client = new HttpClient();
    const controller = new AbortController();
    const signal = controller.signal;
    let listeners = 0;
    const add = signal.addEventListener.bind(signal);
    const remove = signal.removeEventListener.bind(signal);
    signal.addEventListener = ((type: string, listener: any, options?: any) => {
      if (type === 'abort') listeners++;
      add(type, listener, options);
    }) as typeof signal.addEventListener;
    signal.removeEventListener = ((type: string, listener: any, options?: any) => {
      if (type === 'abort') listeners--;
      remove(type, listener, options);
    }) as typeof signal.removeEventListener;

    await new Promise<void>((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('onComplete was not called')), 2000);
      client.sse({
        method: 'GET',
        url: `${baseUrl}/sse?count=1&delay=0`,
        signal,
        onComplete: () => {
          clearTimeout(timeout);
          resolve();
        },
      });
    });

    expect(listeners).toBe(0);
  });
});
