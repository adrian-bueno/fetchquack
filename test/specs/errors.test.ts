/**
 * HttpError details (request/response information, standard `cause`) and HttpAbortError,
 * for every request kind and on both fetch() paths.
 */
import { describe, it, expect, baseUrl } from '#test-api';
import { HttpClient, HttpError, HttpAbortError } from 'fetchquack';

/** A port nothing listens on: the connection is refused. */
const UNREACHABLE_URL = 'http://127.0.0.1:1/unreachable';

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
  describe(`HttpError details (fetch, ${name})`, () => {
    it('describes the request and the response of a status error', async () => {
      const client = new HttpClient();
      const error = await rejection(client.fetch({ method: 'get', url: `${baseUrl}/status?code=404&size=10`, ...progress }));

      expect(error.statusCode).toBe(404);
      expect(error.message).toBe('HTTP error! status: 404');
      expect(error.method).toBe('GET');
      expect(error.url).toBe(`${baseUrl}/status?code=404&size=10`);
      expect(typeof error.statusText).toBe('string');
      expect(error.headers?.get('X-Error-Id')).toBe('err-1');
      expect(error.responseBody).toBe('x'.repeat(10));
      expect(error.cause).toBeUndefined();
    });

    it('truncates a long error body', async () => {
      const client = new HttpClient();
      const error = await rejection(client.fetch({ method: 'GET', url: `${baseUrl}/status?code=500&size=2000`, ...progress }));
      expect(error.responseBody).toBe(`${'x'.repeat(500)}...`);
    });

    it('reports the URL sent after interceptors', async () => {
      const client = new HttpClient({
        globalInterceptors: [(ctx, next) => next({ ...ctx, url: `${baseUrl}/status?code=403` })],
      });
      const error = await rejection(client.fetch({ method: 'GET', url: '/relative', ...progress }));
      expect(error.statusCode).toBe(403);
      expect(error.url).toBe(`${baseUrl}/status?code=403`);
    });

    it('exposes the underlying network error as the standard cause', async () => {
      const client = new HttpClient();
      const error = await rejection(client.fetch({ method: 'GET', url: UNREACHABLE_URL, ...progress }));
      expect(error.statusCode).toBe(0);
      expect(error).not.toBeInstanceOf(HttpAbortError);
      expect(error.url).toBe(UNREACHABLE_URL);
      expect(error.method).toBe('GET');
      // `error` is the deprecated alias of `cause`
      expect(error.error).toBe(error.cause);
    });

    it('rejects with HttpAbortError (an HttpError) when the signal aborts', async () => {
      const client = new HttpClient();
      const controller = new AbortController();
      const promise = client.fetch({ method: 'GET', url: `${baseUrl}/json-delayed?delay=2000`, signal: controller.signal, ...progress });
      setTimeout(() => controller.abort(), 20);

      const error = await rejection(promise);
      expect(error).toBeInstanceOf(HttpAbortError);
      expect(error.name).toBe('HttpAbortError');
      expect(error.statusCode).toBe(0);
    });

    it('rejects with HttpAbortError for an already-aborted signal', async () => {
      const client = new HttpClient();
      const error = await rejection(
        client.fetch({ method: 'GET', url: `${baseUrl}/json`, signal: AbortSignal.abort(), ...progress })
      );
      expect(error).toBeInstanceOf(HttpAbortError);
    });
  });
}

describe('HttpError details (fetchStream and sse)', () => {
  it('fetchStream reports the request and the response of a status error', async () => {
    const client = new HttpClient();
    const error = await new Promise<HttpError>((resolve) => {
      client.fetchStream({ method: 'GET', url: `${baseUrl}/status?code=500&size=10`, onError: (e) => resolve(e as HttpError) });
    });
    expect(error).toBeInstanceOf(HttpError);
    expect(error.statusCode).toBe(500);
    expect(error.method).toBe('GET');
    expect(error.url).toBe(`${baseUrl}/status?code=500&size=10`);
    expect(error.headers?.get('X-Error-Id')).toBe('err-1');
  });

  it('sse reports the request and the response of a status error', async () => {
    const client = new HttpClient();
    const error = await new Promise<HttpError>((resolve) => {
      client.sse({ method: 'POST', url: `${baseUrl}/status?code=503&size=10`, onError: (e) => resolve(e as HttpError) });
    });
    expect(error).toBeInstanceOf(HttpError);
    expect(error.statusCode).toBe(503);
    expect(error.method).toBe('POST');
    expect(error.url).toBe(`${baseUrl}/status?code=503&size=10`);
    expect(error.headers?.get('X-Error-Id')).toBe('err-1');
  });
});
