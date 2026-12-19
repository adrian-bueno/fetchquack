/**
 * streamIterable() and sseIterable(): async-iterator versions of fetchStream() and sse().
 * Lazy (nothing is sent until iteration starts), `break` closes the stream, and the error that ends it is thrown.
 */
import { describe, it, expect, baseUrl } from '#test-api';
import { HttpClient, HttpError, type HttpInterceptorFn, type SseEvent } from 'fetchquack';

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe('streamIterable', () => {
  it('yields text chunks until the stream ends', async () => {
    const client = new HttpClient();
    let text = '';
    for await (const chunk of client.streamIterable({ method: 'GET', url: `${baseUrl}/stream?chunks=3&delay=10`, decodeToString: true })) {
      text += chunk;
    }
    expect(text).toBe('Chunk 1 of 3\nChunk 2 of 3\nChunk 3 of 3\n');
  });

  it('yields Uint8Array chunks by default', async () => {
    const client = new HttpClient();
    let bytes = 0;
    for await (const chunk of client.streamIterable({ method: 'GET', url: `${baseUrl}/stream-binary?chunks=3&delay=10` })) {
      expect(chunk).toBeInstanceOf(Uint8Array);
      bytes += chunk.byteLength;
    }
    expect(bytes).toBeGreaterThan(0);
  });

  it('throws the HttpError that ends the stream', async () => {
    const client = new HttpClient();
    let caught: unknown;
    try {
      for await (const _chunk of client.streamIterable({ method: 'GET', url: `${baseUrl}/status?code=503` })) {
        // no chunks
      }
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(HttpError);
    expect((caught as HttpError).statusCode).toBe(503);
  });

  it('break closes the stream', async () => {
    const client = new HttpClient();
    const start = Date.now();
    // The whole stream takes 2 s
    for await (const _chunk of client.streamIterable({
      method: 'GET',
      url: `${baseUrl}/stream?chunks=40&delay=50`,
      decodeToString: true,
    })) {
      break;
    }
    expect(Date.now() - start).toBeLessThan(1500);
  });

  it('sends nothing until iteration starts', async () => {
    const client = new HttpClient();
    let requests = 0;
    const count: HttpInterceptorFn = (ctx, next) => {
      requests++;
      return next(ctx);
    };
    const iterable = client.streamIterable({ method: 'GET', url: `${baseUrl}/stream?chunks=1&delay=1`, interceptors: [count] });
    await sleep(50);
    expect(requests).toBe(0);
    for await (const _chunk of iterable) {
      // drain
    }
    expect(requests).toBe(1);
  });

  it('a slow consumer still receives every chunk in order', async () => {
    const client = new HttpClient();
    const chunks: string[] = [];
    for await (const chunk of client.streamIterable({ method: 'GET', url: `${baseUrl}/stream?chunks=5&delay=1`, decodeToString: true })) {
      chunks.push(chunk);
      await sleep(20);
    }
    expect(chunks.join('')).toBe([1, 2, 3, 4, 5].map((i) => `Chunk ${i} of 5\n`).join(''));
  });
});

describe('sseIterable', () => {
  it('yields events until the stream ends', async () => {
    const client = new HttpClient();
    const events: SseEvent<{ count: number }>[] = [];
    for await (const event of client.sseIterable<{ count: number }>({
      method: 'GET',
      url: `${baseUrl}/sse?count=3&delay=10`,
      parseJson: true,
    })) {
      events.push(event);
    }
    expect(events.length).toBe(3);
    expect(typeof events[0].data).toBe('object');
  });

  it('throws the error that ends the connection (wrong Content-Type)', async () => {
    const client = new HttpClient();
    let caught: unknown;
    try {
      for await (const _event of client.sseIterable({ method: 'GET', url: `${baseUrl}/json`, autoReconnect: true })) {
        // no events
      }
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(HttpError);
    expect((caught as HttpError).message).toContain('Content-Type');
  });

  it('throws after the maximum number of retries', async () => {
    const client = new HttpClient();
    let caught: unknown;
    try {
      for await (const _event of client.sseIterable({
        method: 'GET',
        url: `${baseUrl}/sse-always-fail`,
        autoReconnect: true,
        retryPolicy: { maxRetries: 2, initialInterval: 10, maxInterval: 10, jitterRatio: 0 },
      })) {
        // no events
      }
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(HttpError);
    expect((caught as HttpError).message).toContain('Maximum retry attempts');
  });

  it('break closes the connection and stops reconnecting', async () => {
    const client = new HttpClient();
    let connections = 0;
    const count: HttpInterceptorFn = (ctx, next) => {
      connections++;
      return next(ctx);
    };
    for await (const _event of client.sseIterable({
      method: 'GET',
      url: `${baseUrl}/sse?count=50&delay=20`,
      autoReconnect: true,
      retryPolicy: { initialInterval: 10, jitterRatio: 0 },
      interceptors: [count],
    })) {
      break;
    }
    await sleep(150);
    expect(connections).toBe(1);
  });

  it("ends without throwing when the request's signal aborts", async () => {
    const client = new HttpClient();
    const controller = new AbortController();
    let received = 0;
    for await (const _event of client.sseIterable({ method: 'GET', url: `${baseUrl}/sse?count=50&delay=20`, signal: controller.signal })) {
      received++;
      if (received === 2) controller.abort();
    }
    expect(received).toBeGreaterThanOrEqual(2);
    expect(received).toBeLessThan(50);
  });
});
