/**
 * fetchStream() and sse() return a handle: close() stops them silently, and done resolves once they have ended for good
 * (completed, failed or closed). done never rejects: errors still go to onError.
 */
import { describe, it, expect, baseUrl } from '#test-api';
import { HttpClient } from 'fetchquack';

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe('fetchStream handle', () => {
  it('done resolves after onComplete', async () => {
    const client = new HttpClient();
    const order: string[] = [];
    const handle = client.fetchStream({
      method: 'GET',
      url: `${baseUrl}/stream?chunks=3&delay=10`,
      decodeToString: true,
      onData: () => order.push('data'),
      onComplete: () => order.push('complete'),
    });
    await handle.done;
    order.push('done');
    expect(order).toEqual(['data', 'data', 'data', 'complete', 'done']);
  });

  it('done resolves after onError for an HTTP error', async () => {
    const client = new HttpClient();
    const order: string[] = [];
    const handle = client.fetchStream({
      method: 'GET',
      url: `${baseUrl}/status?code=500`,
      onError: () => order.push('error'),
    });
    await handle.done;
    order.push('done');
    expect(order).toEqual(['error', 'done']);
  });

  it('close() stops the stream silently and resolves done', async () => {
    const client = new HttpClient();
    const chunks: string[] = [];
    const errors: unknown[] = [];
    let completed = false;
    const handle = client.fetchStream({
      method: 'GET',
      url: `${baseUrl}/stream?chunks=20&delay=50`,
      decodeToString: true,
      onData: (chunk) => {
        chunks.push(chunk);
        if (chunks.length === 1) handle.close();
      },
      onError: (error) => errors.push(error),
      onComplete: () => (completed = true),
    });
    await handle.done;
    await sleep(150);
    expect(chunks.length).toBeLessThan(20);
    expect(errors).toEqual([]);
    expect(completed).toBe(false);
  });

  it('close() before the response arrives resolves done without callbacks', async () => {
    const client = new HttpClient();
    const errors: unknown[] = [];
    const handle = client.fetchStream({
      method: 'GET',
      url: `${baseUrl}/json-delayed?delay=1000`,
      onError: (error) => errors.push(error),
    });
    handle.close();
    handle.close(); // idempotent
    await handle.done;
    expect(errors).toEqual([]);
  });

  it("aborting the request's own signal also resolves done", async () => {
    const client = new HttpClient();
    const controller = new AbortController();
    const handle = client.fetchStream({ method: 'GET', url: `${baseUrl}/stream?chunks=20&delay=50`, signal: controller.signal });
    setTimeout(() => controller.abort(), 30);
    await handle.done;
  });

  it('close() after completion is a no-op', async () => {
    const client = new HttpClient();
    let completed = 0;
    const handle = client.fetchStream({ method: 'GET', url: `${baseUrl}/stream?chunks=2&delay=5`, onComplete: () => completed++ });
    await handle.done;
    handle.close();
    expect(completed).toBe(1);
  });
});

describe('sse handle', () => {
  it('done resolves after onComplete when the stream ends without autoReconnect', async () => {
    const client = new HttpClient();
    const order: string[] = [];
    const handle = client.sse({
      method: 'GET',
      url: `${baseUrl}/sse?count=2&delay=10`,
      onEvent: () => order.push('event'),
      onComplete: () => order.push('complete'),
    });
    await handle.done;
    order.push('done');
    expect(order).toEqual(['event', 'event', 'complete', 'done']);
  });

  it('done resolves after a terminal error (wrong Content-Type)', async () => {
    const client = new HttpClient();
    const order: string[] = [];
    const handle = client.sse({
      method: 'GET',
      url: `${baseUrl}/json`,
      autoReconnect: true,
      onError: () => order.push('error'),
      onComplete: () => order.push('complete'),
    });
    await handle.done;
    order.push('done');
    expect(order).toEqual(['error', 'complete', 'done']);
  });

  it('close() stops reconnecting and resolves done', async () => {
    const client = new HttpClient();
    let errors = 0;
    let completed = false;
    const handle = client.sse({
      method: 'GET',
      url: `${baseUrl}/sse-always-fail`,
      autoReconnect: true,
      retryPolicy: { initialInterval: 20, maxInterval: 20, jitterRatio: 0 },
      onError: () => {
        errors++;
        if (errors === 2) handle.close();
      },
      onComplete: () => (completed = true),
    });
    await handle.done;
    await sleep(150);
    expect(errors).toBe(2);
    expect(completed).toBe(false);
  });

  it('done resolves immediately when the signal is already aborted', async () => {
    const client = new HttpClient();
    const controller = new AbortController();
    controller.abort();
    const handle = client.sse({ method: 'GET', url: `${baseUrl}/sse`, signal: controller.signal });
    await handle.done;
  });

  it("aborting the request's own signal also resolves done", async () => {
    const client = new HttpClient();
    const controller = new AbortController();
    const handle = client.sse({ method: 'GET', url: `${baseUrl}/sse?count=50&delay=50`, autoReconnect: true, signal: controller.signal });
    setTimeout(() => controller.abort(), 60);
    await handle.done;
  });
});
