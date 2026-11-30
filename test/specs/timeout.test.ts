/**
 * The `timeout` option: HttpTimeoutError for fetch() (whole call) and for fetchStream()/sse() (until the headers arrive).
 */
import { describe, it, expect, baseUrl } from '#test-api';
import { HttpClient, HttpError, HttpAbortError, HttpTimeoutError } from 'fetchquack';

const SLOW_URL = () => `${baseUrl}/json-delayed?delay=2000`;

async function rejection(promise: Promise<unknown>): Promise<HttpError> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(HttpError);
    return error as HttpError;
  }
  throw new Error('Expected the request to fail');
}

const paths = [
  { name: 'regular path', progress: {} },
  { name: 'progress path', progress: { onDownloadProgress: () => {} } },
];

for (const { name, progress } of paths) {
  describe(`timeout (fetch, ${name})`, () => {
    it('rejects with HttpTimeoutError when the timeout expires', async () => {
      const client = new HttpClient();
      const start = Date.now();
      const error = await rejection(client.fetch({ method: 'GET', url: SLOW_URL(), timeout: 50, ...progress }));

      expect(error).toBeInstanceOf(HttpTimeoutError);
      expect(error.name).toBe('HttpTimeoutError');
      expect(error.statusCode).toBe(0);
      expect(error.message).toBe('Request timed out after 50 ms');
      expect(error.url).toBe(SLOW_URL());
      expect(Date.now() - start).toBeLessThan(1500);
    });

    it('resolves normally when the response arrives in time', async () => {
      const client = new HttpClient();
      const data = await client.fetch<{ message: string }>({ method: 'GET', url: `${baseUrl}/json`, timeout: 5000, ...progress });
      expect(data).toHaveProperty('message');
    });

    it('reports a user abort as HttpAbortError, not as a timeout', async () => {
      const client = new HttpClient();
      const controller = new AbortController();
      const promise = client.fetch({ method: 'GET', url: SLOW_URL(), timeout: 5000, signal: controller.signal, ...progress });
      setTimeout(() => controller.abort(), 20);

      const error = await rejection(promise);
      expect(error).toBeInstanceOf(HttpAbortError);
      expect(error).not.toBeInstanceOf(HttpTimeoutError);
    });
  });
}

describe('timeout (fetchStream and sse)', () => {
  it('fetchStream reports HttpTimeoutError when the headers do not arrive in time', async () => {
    const client = new HttpClient();
    const error = await new Promise<Error>((resolve) => {
      client.fetchStream({ method: 'GET', url: SLOW_URL(), timeout: 50, onError: resolve });
    });
    expect(error).toBeInstanceOf(HttpTimeoutError);
  });

  it('fetchStream does not cut off a stream that lasts longer than the timeout', async () => {
    const client = new HttpClient();
    const chunks: string[] = [];
    // 5 chunks, 60 ms apart: ~300 ms in total, with a 150 ms timeout
    await new Promise<void>((resolve, reject) => {
      client.fetchStream({
        method: 'GET',
        url: `${baseUrl}/stream?chunks=5&delay=60`,
        decodeToString: true,
        timeout: 150,
        onData: (chunk) => chunks.push(chunk),
        onError: reject,
        onComplete: resolve,
      });
    });
    expect(chunks.join('').length).toBeGreaterThan(0);
  });

  it('sse reports HttpTimeoutError when a connection attempt times out, then completes', async () => {
    const client = new HttpClient();
    const errors: Error[] = [];
    await new Promise<void>((resolve) => {
      client.sse({ method: 'GET', url: SLOW_URL(), timeout: 50, onError: (error) => errors.push(error), onComplete: resolve });
    });
    expect(errors.length).toBe(1);
    expect(errors[0]).toBeInstanceOf(HttpTimeoutError);
  });
});
