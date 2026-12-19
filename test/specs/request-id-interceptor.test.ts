/**
 * requestIdInterceptor: adds a unique request ID header (X-Request-Id by default) to same-origin requests and to allowedOrigins.
 */
import { describe, it, expect, baseUrl } from '#test-api';
import { HttpClient, type HttpInterceptorFn } from 'fetchquack';
import { requestIdInterceptor } from 'fetchquack/interceptors/request-id';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const allowedOrigins = () => [new URL(baseUrl).origin];

describe('requestIdInterceptor', () => {
  it('adds a UUID v4 X-Request-Id to allowed origins, a new one per request', async () => {
    const client = new HttpClient({ globalInterceptors: [requestIdInterceptor({ allowedOrigins: allowedOrigins() })] });
    const first = await client.fetch<Record<string, string>>({ method: 'GET', url: `${baseUrl}/headers` });
    const second = await client.fetch<Record<string, string>>({ method: 'GET', url: `${baseUrl}/headers` });
    expect(first['x-request-id']).toMatch(UUID);
    expect(second['x-request-id']).toMatch(UUID);
    expect(first['x-request-id']).not.toBe(second['x-request-id']);
  });

  it('keeps an ID the request already has (any casing)', async () => {
    const client = new HttpClient({ globalInterceptors: [requestIdInterceptor({ allowedOrigins: allowedOrigins() })] });
    const headers = await client.fetch<Record<string, string>>({
      method: 'GET',
      url: `${baseUrl}/headers`,
      headers: { 'x-request-id': 'mine' },
    });
    expect(headers['x-request-id']).toBe('mine');
  });

  it('supports a custom header name and generator', async () => {
    let n = 0;
    const client = new HttpClient({
      globalInterceptors: [
        requestIdInterceptor({ headerName: 'X-Correlation-Id', generateId: () => `id-${++n}`, allowedOrigins: allowedOrigins() }),
      ],
    });
    const headers = await client.fetch<Record<string, string>>({ method: 'GET', url: `${baseUrl}/headers` });
    expect(headers['x-correlation-id']).toBe('id-1');
    expect(headers['x-request-id']).toBeUndefined();
  });

  it('does not add the header to other origins', async () => {
    const client = new HttpClient({ globalInterceptors: [requestIdInterceptor({ allowedOrigins: ['https://api.example'] })] });
    const headers = await client.fetch<Record<string, string>>({ method: 'GET', url: `${baseUrl}/headers` });
    expect(headers['x-request-id']).toBeUndefined();
  });

  it('stores the ID in ctx.metadata.requestId for the next interceptors', async () => {
    let seen: unknown;
    const after: HttpInterceptorFn = (ctx, next) => {
      seen = ctx.metadata?.requestId;
      return next(ctx);
    };
    const client = new HttpClient({ globalInterceptors: [requestIdInterceptor({ allowedOrigins: allowedOrigins() }), after] });
    const headers = await client.fetch<Record<string, string>>({ method: 'GET', url: `${baseUrl}/headers` });
    expect(seen).toBe(headers['x-request-id']);
  });

  it('adds the header to streaming and SSE requests too', async () => {
    const ids: string[] = [];
    const capture: HttpInterceptorFn = (ctx, next) => {
      ids.push(ctx.headers['X-Request-Id']);
      return next(ctx);
    };
    const client = new HttpClient({ globalInterceptors: [requestIdInterceptor({ allowedOrigins: allowedOrigins() }), capture] });
    await client.fetchStream({ method: 'GET', url: `${baseUrl}/stream?chunks=1&delay=1` }).done;
    await client.sse({ method: 'GET', url: `${baseUrl}/sse?count=1&delay=1` }).done;
    expect(ids.length).toBe(2);
    for (const id of ids) expect(id).toMatch(UUID);
  });
});
