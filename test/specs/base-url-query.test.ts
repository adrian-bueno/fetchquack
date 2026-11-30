/**
 * The client `baseUrl` option and the request `query` option, for every request kind.
 */
import { describe, it, expect, baseUrl } from '#test-api';
import { HttpClient, type HttpInterceptorFn } from 'fetchquack';

interface QueryEcho {
  path: string;
  search: string;
  params: Array<[string, string]>;
}

describe('baseUrl and query', () => {
  it('fetch() resolves relative URLs against baseUrl and appends query', async () => {
    const client = new HttpClient({ baseUrl: `${baseUrl}/` });
    const result = await client.fetch<QueryEcho>({ method: 'GET', url: '/query', query: { page: 2, tag: ['a', 'b'], skip: undefined } });
    expect(result.path).toBe('/query');
    expect(result.params).toEqual([
      ['page', '2'],
      ['tag', 'a'],
      ['tag', 'b'],
    ]);
  });

  it('fetch() with progress callbacks uses the same URL', async () => {
    const client = new HttpClient({ baseUrl });
    const result = await client.fetch<QueryEcho>({ method: 'GET', url: 'query', query: { q: 'a&b' }, onDownloadProgress: () => {} });
    expect(result.params).toEqual([['q', 'a&b']]);
  });

  it('absolute URLs ignore baseUrl', async () => {
    const client = new HttpClient({ baseUrl: 'https://unused.invalid' });
    const result = await client.fetch<QueryEcho>({ method: 'GET', url: `${baseUrl}/query?x=1`, query: { y: 2 } });
    expect(result.search).toBe('?x=1&y=2');
  });

  it('interceptors receive the resolved URL', async () => {
    const urls: string[] = [];
    const record: HttpInterceptorFn = (ctx, next) => {
      urls.push(ctx.url);
      return next(ctx);
    };
    const client = new HttpClient({ baseUrl, globalInterceptors: [record] });
    await client.fetch({ method: 'GET', url: '/query', query: { a: 1 } });
    expect(urls).toEqual([`${baseUrl}/query?a=1`]);
  });

  it('fetchStream() uses baseUrl and query', async () => {
    const client = new HttpClient({ baseUrl });
    const text = await new Promise<string>((resolve, reject) => {
      let body = '';
      client.fetchStream({
        method: 'GET',
        url: '/query',
        query: { stream: 'yes' },
        decodeToString: true,
        onData: (chunk) => (body += chunk),
        onError: reject,
        onComplete: () => resolve(body),
      });
    });
    expect((JSON.parse(text) as QueryEcho).params).toEqual([['stream', 'yes']]);
  });

  it('sse() uses baseUrl and query', async () => {
    const client = new HttpClient({ baseUrl });
    const data = await new Promise<string>((resolve, reject) => {
      const controller = new AbortController();
      client.sse({
        method: 'GET',
        url: '/sse-text',
        query: { unused: 1 },
        signal: controller.signal,
        onEvent: (event) => {
          controller.abort();
          resolve(event.data);
        },
        onError: reject,
      });
    });
    expect(typeof data).toBe('string');
  });
});
