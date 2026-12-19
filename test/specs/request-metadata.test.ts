/**
 * Request `metadata`: copied into ctx.metadata for the interceptors, never sent, a fresh copy per attempt.
 */
import { describe, it, expect, baseUrl } from '#test-api';
import { HttpClient, type HttpInterceptorFn } from 'fetchquack';

/** Records ctx.metadata as each attempt's first interceptor sees it */
function recorder(seen: Array<Record<string, any> | undefined>): HttpInterceptorFn {
  return (ctx, next) => {
    seen.push(ctx.metadata ? { ...ctx.metadata } : undefined);
    return next(ctx);
  };
}

describe('request metadata', () => {
  for (const { name, progress } of [
    { name: 'regular path', progress: {} },
    { name: 'progress path', progress: { onDownloadProgress: () => {} } },
  ]) {
    it(`reaches the interceptors of fetch() (${name})`, async () => {
      const seen: Array<Record<string, any> | undefined> = [];
      const client = new HttpClient({ globalInterceptors: [recorder(seen)] });
      await client.fetch({ method: 'GET', url: `${baseUrl}/json`, metadata: { skipAuth: true, tag: 'a' }, ...progress });
      expect(seen[0]?.skipAuth).toBe(true);
      expect(seen[0]?.tag).toBe('a');
    });
  }

  it('is not sent as headers', async () => {
    const client = new HttpClient();
    const echoed = await client.fetch<Record<string, string>>({ method: 'GET', url: `${baseUrl}/headers`, metadata: { secret: 'x' } });
    expect(JSON.stringify(echoed)).not.toContain('secret');
  });

  it('reaches the interceptors of fetchStream() and sse()', async () => {
    const seen: Array<Record<string, any> | undefined> = [];
    const client = new HttpClient({ globalInterceptors: [recorder(seen)] });
    await client.fetchStream({ method: 'GET', url: `${baseUrl}/stream`, metadata: { tag: 'stream' }, onData: () => {} }).done;
    const controller = new AbortController();
    await new Promise<void>((resolve) => {
      client.sse({
        method: 'GET',
        url: `${baseUrl}/sse`,
        metadata: { tag: 'sse' },
        signal: controller.signal,
        onEvent: () => {
          controller.abort();
          resolve();
        },
      });
    });
    expect(seen.map((m) => m?.tag)).toEqual(['stream', 'sse']);
  });

  it('is copied: interceptors writing to ctx.metadata do not change the request', async () => {
    const metadata = { count: 0 };
    const client = new HttpClient({
      globalInterceptors: [
        (ctx, next) => {
          ctx.metadata!.count = 1;
          ctx.metadata!.added = true;
          return next(ctx);
        },
      ],
    });
    await client.fetch({ method: 'GET', url: `${baseUrl}/json`, metadata });
    expect(metadata).toEqual({ count: 0 });
  });

  it('starts fresh on every retry attempt', async () => {
    const seen: Array<Record<string, any> | undefined> = [];
    const client = new HttpClient({
      globalInterceptors: [
        recorder(seen),
        (ctx, next) => {
          ctx.metadata!.written = true;
          return next(ctx);
        },
      ],
    });
    const key = Math.random().toString(36).slice(2);
    await client.fetch({
      method: 'GET',
      url: `${baseUrl}/flaky?key=${key}&failures=1`,
      metadata: { tag: 'retry' },
      retry: { initialInterval: 5, jitterRatio: 0 },
    });
    expect(seen).toEqual([{ tag: 'retry' }, { tag: 'retry' }]);
  });

  it('keeps the library flags over request keys with the same name', async () => {
    const seen: Array<Record<string, any> | undefined> = [];
    const client = new HttpClient({ globalInterceptors: [recorder(seen)] });
    await client.fetchStream({ method: 'GET', url: `${baseUrl}/stream`, metadata: { streaming: 'mine' }, onData: () => {} }).done;
    expect(seen[0]?.streaming).toBe(true);
  });

  it('is an empty object when the request has none', async () => {
    const seen: Array<Record<string, any> | undefined> = [];
    const client = new HttpClient({ globalInterceptors: [recorder(seen)] });
    await client.fetch({ method: 'GET', url: `${baseUrl}/json` });
    expect(seen[0]).toEqual({});
  });
});
