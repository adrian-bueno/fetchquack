/**
 * fetch() `observe` option: 'body' (default), 'response' ({ data, status, statusText, headers, url }) and 'raw' (native Response).
 */
import { describe, it, expect, baseUrl } from '#test-api';
import { HttpClient, HttpError } from 'fetchquack';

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

for (const { name, progress } of paths) {
  describe(`fetch observe: 'response' (${name})`, () => {
    it('resolves the parsed body with the status and headers', async () => {
      const client = new HttpClient();
      const response = await client.fetch<{ status: number }>({
        method: 'GET',
        url: `${baseUrl}/status?code=201`,
        observe: 'response',
        ...progress,
      });
      expect(response.data).toEqual({ status: 201 });
      expect(response.status).toBe(201);
      expect(typeof response.statusText).toBe('string');
      expect(response.headers.get('content-type')).toContain('application/json');
      expect(response.url).toBe(`${baseUrl}/status?code=201`);
    });

    it('reads the body as responseType', async () => {
      const client = new HttpClient();
      const url = `${baseUrl}/download?size=10`;
      const text = await client.fetch({ method: 'GET', url, observe: 'response', responseType: 'text', ...progress });
      expect(text.data).toBe('x'.repeat(10));
      const bytes = await client.fetch({ method: 'GET', url, observe: 'response', responseType: 'bytes', ...progress });
      expect(bytes.data).toBeInstanceOf(Uint8Array);
      expect(bytes.data.length).toBe(10);
      expect(bytes.headers.get('content-length')).toBe('10');
    });

    it("resolves undefined data for 204 with emptyBody: 'undefined'", async () => {
      const client = new HttpClient();
      const response = await client.fetch({
        method: 'DELETE',
        url: `${baseUrl}/no-content`,
        observe: 'response',
        emptyBody: 'undefined',
        ...progress,
      });
      expect(response.status).toBe(204);
      expect(response.data).toBeUndefined();
    });

    it('rejects non-2xx responses with HttpError', async () => {
      const client = new HttpClient();
      const error = await rejection(client.fetch({ method: 'GET', url: `${baseUrl}/status?code=404`, observe: 'response', ...progress }));
      expect(error).toBeInstanceOf(HttpError);
      expect((error as HttpError).statusCode).toBe(404);
    });

    it('resolves the base URL and query', async () => {
      const client = new HttpClient({ baseUrl });
      const response = await client.fetch({ method: 'GET', url: '/status', query: { code: 202 }, observe: 'response', ...progress });
      expect(response.status).toBe(202);
      expect(response.url).toBe(`${baseUrl}/status?code=202`);
    });
  });

  describe(`fetch observe: 'raw' (${name})`, () => {
    it('resolves the native Response with its body unread', async () => {
      const client = new HttpClient();
      const response = await client.fetch({ method: 'GET', url: `${baseUrl}/json`, observe: 'raw', ...progress });
      expect(response).toBeInstanceOf(Response);
      expect(response.status).toBe(200);
      expect(response.bodyUsed).toBe(false);
      expect((await response.json()).message).toBe('Hello, World!');
    });

    it('lets the caller read the body in any format', async () => {
      const client = new HttpClient();
      const response = await client.fetch({ method: 'GET', url: `${baseUrl}/download?size=7`, observe: 'raw', ...progress });
      const blob = await response.blob();
      expect(blob.size).toBe(7);
    });

    it('ignores responseType', async () => {
      const client = new HttpClient();
      const response = await client.fetch({
        method: 'GET',
        url: `${baseUrl}/download?size=3`,
        observe: 'raw',
        responseType: 'text',
        ...progress,
      });
      expect(await response.text()).toBe('xxx');
    });

    it('rejects non-2xx responses with HttpError', async () => {
      const client = new HttpClient();
      const error = await rejection(client.fetch({ method: 'GET', url: `${baseUrl}/status?code=500`, observe: 'raw', ...progress }));
      expect(error).toBeInstanceOf(HttpError);
      expect((error as HttpError).statusCode).toBe(500);
    });

    it('runs the interceptors', async () => {
      const client = new HttpClient({
        globalInterceptors: [
          (ctx, next) => {
            ctx.headers['X-Observe'] = 'raw';
            return next(ctx);
          },
        ],
      });
      const response = await client.fetch({ method: 'GET', url: `${baseUrl}/headers`, observe: 'raw', ...progress });
      const echoed = (await response.json()) as Record<string, string>;
      expect(echoed['x-observe']).toBe('raw');
    });
  });
}

describe("fetch observe: 'body'", () => {
  it('is the default', async () => {
    const client = new HttpClient();
    const explicit = await client.fetch<{ message: string }>({ method: 'GET', url: `${baseUrl}/json`, observe: 'body' });
    const implicit = await client.fetch<{ message: string }>({ method: 'GET', url: `${baseUrl}/json` });
    expect(explicit.message).toBe(implicit.message);
  });
});
