/**
 * Retry for fetch() (every observe mode): `retry` on the request or the client. Idempotent methods only by default, network errors
 * and retryable statuses, exponential backoff with jitter, Retry-After, and `timeout` covering every attempt.
 */
import { describe, it, expect, baseUrl } from '#test-api';
import { HttpClient, HttpError, HttpAbortError, HttpTimeoutError, type HttpInterceptorFn, type HttpRetryEvent } from 'fetchquack';

const key = () => `retry-${Date.now()}-${Math.random().toString(36).slice(2)}`;
const hits = async (k: string) =>
  ((await new HttpClient().fetch({ method: 'GET', url: `${baseUrl}/hits?key=${k}` })) as { hits: number }).hits;
const fast = { initialInterval: 5, maxInterval: 20, jitterRatio: 0 };

async function failure(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  throw new Error('expected the request to fail');
}

const paths = [
  { name: 'regular path', progress: {} },
  { name: 'progress path', progress: { onDownloadProgress: () => {} } },
];

for (const { name, progress } of paths) {
  describe(`fetch retry (${name})`, () => {
    it('retries a GET on 503 until it succeeds', async () => {
      const k = key();
      const client = new HttpClient();
      const data = await client.fetch<{ attempts: number }>({
        method: 'GET',
        url: `${baseUrl}/flaky?key=${k}&failures=2`,
        retry: { maxRetries: 3, ...fast },
        ...progress,
      });
      expect(data.attempts).toBe(3);
    });

    it('gives up after maxRetries and rejects with the last HttpError', async () => {
      const k = key();
      const client = new HttpClient();
      const error = await failure(
        client.fetch({ method: 'GET', url: `${baseUrl}/flaky?key=${k}&failures=10`, retry: { maxRetries: 2, ...fast }, ...progress })
      );
      expect(error).toBeInstanceOf(HttpError);
      expect((error as HttpError).statusCode).toBe(503);
      expect(await hits(k)).toBe(3);
    });
  });
}

describe('fetch retry', () => {
  it('a number is the maximum number of retries', async () => {
    const k = key();
    const client = new HttpClient();
    await failure(client.fetch({ method: 'GET', url: `${baseUrl}/flaky?key=${k}&failures=10&retryAfter=0`, retry: 1 }));
    expect(await hits(k)).toBe(2);
  });

  it('does not retry without the option', async () => {
    const k = key();
    const client = new HttpClient();
    await failure(client.fetch({ method: 'GET', url: `${baseUrl}/flaky?key=${k}&failures=1` }));
    expect(await hits(k)).toBe(1);
  });

  it('does not retry a POST by default', async () => {
    const k = key();
    const client = new HttpClient();
    const error = await failure(
      client.fetch({ method: 'POST', url: `${baseUrl}/flaky?key=${k}&failures=1`, body: { a: 1 }, retry: { ...fast } })
    );
    expect((error as HttpError).statusCode).toBe(503);
    expect(await hits(k)).toBe(1);
  });

  it('retries a POST when methods includes it', async () => {
    const k = key();
    const client = new HttpClient();
    const data = await client.fetch<{ attempts: number; method: string }>({
      method: 'POST',
      url: `${baseUrl}/flaky?key=${k}&failures=1`,
      body: { a: 1 },
      retry: { methods: ['POST'], ...fast },
    });
    expect(data).toEqual({ attempts: 2, method: 'POST' });
  });

  it('does not retry a status outside statusCodes (404)', async () => {
    const k = key();
    const client = new HttpClient();
    const error = await failure(
      client.fetch({ method: 'GET', url: `${baseUrl}/flaky?key=${k}&failures=1&status=404`, retry: { ...fast } })
    );
    expect((error as HttpError).statusCode).toBe(404);
    expect(await hits(k)).toBe(1);
  });

  it('retries a status listed in statusCodes', async () => {
    const k = key();
    const client = new HttpClient();
    const data = await client.fetch<{ attempts: number }>({
      method: 'GET',
      url: `${baseUrl}/flaky?key=${k}&failures=1&status=409`,
      retry: { statusCodes: [409], ...fast },
    });
    expect(data.attempts).toBe(2);
  });

  it('retries network errors', async () => {
    let attempts = 0;
    const count: HttpInterceptorFn = (ctx, next) => {
      attempts++;
      return next(ctx);
    };
    const client = new HttpClient();
    const error = await failure(
      client.fetch({ method: 'GET', url: 'http://127.0.0.1:9/unreachable', interceptors: [count], retry: { maxRetries: 2, ...fast } })
    );
    expect(error).toBeInstanceOf(HttpError);
    expect(attempts).toBe(3);
  });

  it('does not retry an exception thrown by an interceptor', async () => {
    let attempts = 0;
    const failing: HttpInterceptorFn = () => {
      attempts++;
      throw new Error('no token');
    };
    const client = new HttpClient();
    const error = await failure(
      client.fetch({ method: 'GET', url: `${baseUrl}/json`, interceptors: [failing], retry: { maxRetries: 2, ...fast } })
    );
    expect(error).toBeInstanceOf(HttpError);
    expect(attempts).toBe(1);
  });

  it('runs the interceptors again on every attempt', async () => {
    const k = key();
    const tokens: string[] = [];
    let n = 0;
    const auth: HttpInterceptorFn = (ctx, next) => {
      ctx.headers.Authorization = `Bearer t${++n}`;
      tokens.push(ctx.headers.Authorization);
      return next(ctx);
    };
    const client = new HttpClient();
    await client.fetch({
      method: 'GET',
      url: `${baseUrl}/flaky?key=${k}&failures=2`,
      interceptors: [auth],
      retry: { maxRetries: 2, ...fast },
    });
    expect(tokens).toEqual(['Bearer t1', 'Bearer t2', 'Bearer t3']);
  });

  it('calls onRetry with the attempt, the delay and the error', async () => {
    const k = key();
    const retries: HttpRetryEvent[] = [];
    const client = new HttpClient();
    await client.fetch({
      method: 'GET',
      url: `${baseUrl}/flaky?key=${k}&failures=2`,
      retry: {
        maxRetries: 2,
        initialInterval: 5,
        backoffMultiplier: 2,
        maxInterval: 100,
        jitterRatio: 0,
        onRetry: (retry) => retries.push(retry),
      },
    });
    expect(retries.map((retry) => [retry.attempt, retry.delay])).toEqual([
      [1, 5],
      [2, 10],
    ]);
    expect((retries[0].error as HttpError).statusCode).toBe(503);
  });

  it('waits for Retry-After (seconds)', async () => {
    const k = key();
    const delays: number[] = [];
    const client = new HttpClient();
    const start = Date.now();
    await client.fetch({
      method: 'GET',
      url: `${baseUrl}/flaky?key=${k}&failures=1&status=429&retryAfter=1`,
      retry: { ...fast, onRetry: ({ delay }) => delays.push(delay) },
    });
    expect(delays).toEqual([1000]);
    expect(Date.now() - start).toBeGreaterThanOrEqual(900);
  });

  it('does not retry when Retry-After is longer than maxRetryAfter', async () => {
    const k = key();
    const client = new HttpClient();
    const error = await failure(
      client.fetch({
        method: 'GET',
        url: `${baseUrl}/flaky?key=${k}&failures=1&status=503&retryAfter=120`,
        retry: { ...fast, maxRetryAfter: 5000 },
      })
    );
    expect((error as HttpError).statusCode).toBe(503);
    expect(await hits(k)).toBe(1);
  });

  it('shouldRetry replaces the default decision', async () => {
    const k = key();
    const client = new HttpClient();
    const data = await client.fetch<{ attempts: number }>({
      method: 'POST',
      url: `${baseUrl}/flaky?key=${k}&failures=1&status=404`,
      retry: { ...fast, shouldRetry: ({ error, method }) => method === 'POST' && error.statusCode === 404 },
    });
    expect(data.attempts).toBe(2);
  });

  it('timeout covers every attempt and the waits between them', async () => {
    const k = key();
    const client = new HttpClient();
    const start = Date.now();
    const error = await failure(
      client.fetch({
        method: 'GET',
        url: `${baseUrl}/flaky?key=${k}&failures=100`,
        timeout: 300,
        retry: { maxRetries: 100, initialInterval: 100, maxInterval: 100, jitterRatio: 0 },
      })
    );
    expect(error).toBeInstanceOf(HttpTimeoutError);
    expect(Date.now() - start).toBeLessThan(1500);
  });

  it('aborting during the wait rejects with HttpAbortError', async () => {
    const k = key();
    const controller = new AbortController();
    const client = new HttpClient();
    const start = Date.now();
    const promise = client.fetch({
      method: 'GET',
      url: `${baseUrl}/flaky?key=${k}&failures=100`,
      signal: controller.signal,
      retry: { maxRetries: 5, initialInterval: 2000, jitterRatio: 0, onRetry: () => controller.abort() },
    });
    const error = await failure(promise);
    expect(error).toBeInstanceOf(HttpAbortError);
    expect(Date.now() - start).toBeLessThan(1500);
  });

  it('uses the client default, and retry: false on a request disables it', async () => {
    const client = new HttpClient({ retry: { maxRetries: 2, ...fast } });
    const k1 = key();
    const data = await client.fetch<{ attempts: number }>({ method: 'GET', url: `${baseUrl}/flaky?key=${k1}&failures=1` });
    expect(data.attempts).toBe(2);
    const k2 = key();
    await failure(client.fetch({ method: 'GET', url: `${baseUrl}/flaky?key=${k2}&failures=1`, retry: false }));
    expect(await hits(k2)).toBe(1);
  });

  it("retries with observe: 'response' too", async () => {
    const k = key();
    const client = new HttpClient();
    const response = await client.fetch<{ attempts: number }>({
      observe: 'response',
      method: 'GET',
      url: `${baseUrl}/flaky?key=${k}&failures=1`,
      retry: { ...fast },
    });
    expect(response.status).toBe(200);
    expect(response.data.attempts).toBe(2);
  });

  it("retries with observe: 'raw' too", async () => {
    const k = key();
    const client = new HttpClient();
    const response = await client.fetch({ method: 'GET', url: `${baseUrl}/flaky?key=${k}&failures=1`, observe: 'raw', retry: { ...fast } });
    expect(response.status).toBe(200);
    expect(((await response.json()) as { attempts: number }).attempts).toBe(2);
  });
});
