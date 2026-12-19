/**
 * fetch() `throwHttpErrors: false`: non-2xx responses resolve like 2xx ones (same observe / responseType / emptyBody handling),
 * after `retry` gave up. Network errors still reject.
 */
import { describe, it, expect, baseUrl } from '#test-api';
import { HttpClient, HttpError, HttpJsonParseError, type HttpInterceptorFn } from 'fetchquack';

const UNREACHABLE_URL = 'http://127.0.0.1:1/unreachable';
const fast = { initialInterval: 1, jitter: 0 };

const paths = [
  { name: 'regular path', progress: {} },
  { name: 'progress path', progress: { onDownloadProgress: () => {} } },
];

async function rejection(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  throw new Error('Expected the promise to reject');
}

const key = () => Math.random().toString(36).slice(2);

for (const { name, progress } of paths) {
  describe(`fetch throwHttpErrors (${name})`, () => {
    it('rejects with HttpError by default and with throwHttpErrors: true', async () => {
      const client = new HttpClient();
      for (const throwHttpErrors of [undefined, true]) {
        const error = await rejection(client.fetch({ method: 'GET', url: `${baseUrl}/status?code=404`, throwHttpErrors, ...progress }));
        expect(error).toBeInstanceOf(HttpError);
        expect((error as HttpError).statusCode).toBe(404);
      }
    });

    it("resolves the status and parsed body with observe: 'response'", async () => {
      const response = await new HttpClient().fetch<{ status: number }>({
        method: 'GET',
        url: `${baseUrl}/status?code=404`,
        observe: 'response',
        throwHttpErrors: false,
        ...progress,
      });
      expect(response.status).toBe(404);
      expect(response.data).toEqual({ status: 404 });
      expect(response.headers.get('content-type')).toContain('application/json');
    });

    it("resolves the parsed body with observe: 'body'", async () => {
      const data = await new HttpClient().fetch({ method: 'GET', url: `${baseUrl}/status?code=500`, throwHttpErrors: false, ...progress });
      expect(data).toEqual({ status: 500 });
    });

    it('reads the error body as responseType', async () => {
      const text = await new HttpClient().fetch({
        method: 'GET',
        url: `${baseUrl}/status?code=502&size=5`,
        responseType: 'text',
        throwHttpErrors: false,
        ...progress,
      });
      expect(text).toBe('xxxxx');
    });

    it('rejects with HttpJsonParseError when a JSON error body is not JSON', async () => {
      const error = await rejection(
        new HttpClient().fetch({ method: 'GET', url: `${baseUrl}/status?code=502&size=5`, throwHttpErrors: false, ...progress })
      );
      expect(error).toBeInstanceOf(HttpJsonParseError);
    });

    it("resolves the native Response with a readable body with observe: 'raw'", async () => {
      const response = await new HttpClient().fetch({
        method: 'GET',
        url: `${baseUrl}/status?code=403`,
        observe: 'raw',
        throwHttpErrors: false,
        ...progress,
      });
      expect(response.status).toBe(403);
      expect(response.ok).toBe(false);
      expect(await response.json()).toEqual({ status: 403 });
    });

    it('still retries retryable statuses and resolves the success', async () => {
      const k = key();
      const data = await new HttpClient().fetch({
        method: 'GET',
        url: `${baseUrl}/flaky?key=${k}&failures=1`,
        retry: { maxRetries: 2, ...fast },
        throwHttpErrors: false,
        ...progress,
      });
      expect(data).toEqual({ attempts: 2, method: 'GET' });
    });

    it('resolves the last error response once the retries are exhausted', async () => {
      const k = key();
      const retries: number[] = [];
      const response = await new HttpClient().fetch<{ error: string; attempt: number }>({
        method: 'GET',
        url: `${baseUrl}/flaky?key=${k}&failures=10`,
        retry: { maxRetries: 2, ...fast, onRetry: ({ attempt }) => retries.push(attempt) },
        observe: 'response',
        throwHttpErrors: false,
        ...progress,
      });
      expect(retries).toEqual([1, 2]);
      expect(response.status).toBe(503);
      expect(response.data).toEqual({ error: 'flaky', attempt: 3 });
    });

    it('lets interceptors see the error response', async () => {
      const seen: number[] = [];
      const record: HttpInterceptorFn = async (ctx, next) => {
        const response = await next(ctx);
        seen.push(response.status);
        return response;
      };
      await new HttpClient().fetch({
        method: 'GET',
        url: `${baseUrl}/status?code=404`,
        interceptors: [record],
        throwHttpErrors: false,
        ...progress,
      });
      expect(seen).toEqual([404]);
    });
  });
}

describe('fetch throwHttpErrors: false and failures without a response', () => {
  it('still rejects on network errors', async () => {
    const error = await rejection(new HttpClient().fetch({ method: 'GET', url: UNREACHABLE_URL, throwHttpErrors: false }));
    expect(error).toBeInstanceOf(HttpError);
    expect((error as HttpError).statusCode).toBe(0);
  });

  it('resolves an empty error body as undefined with emptyBody: undefined', async () => {
    const data = await new HttpClient().fetch({
      method: 'GET',
      url: `${baseUrl}/status?code=404&size=0`,
      throwHttpErrors: false,
      emptyBody: 'undefined',
    });
    expect(data).toBeUndefined();
  });
});
