/**
 * ctx.kind tells interceptors which call a request comes from; the deprecated metadata flags are still set in 1.x.
 */
import { describe, it, expect, baseUrl } from '#test-api';
import { HttpClient, type HttpInterceptorContext, type HttpInterceptorFn } from 'fetchquack';

function recorder(seen: HttpInterceptorContext[]): HttpInterceptorFn {
  return (ctx, next) => {
    seen.push({ ...ctx, metadata: { ...ctx.metadata } });
    return next(ctx);
  };
}

async function firstSseEvent(client: HttpClient): Promise<void> {
  const controller = new AbortController();
  await new Promise<void>((resolve) => {
    client.sse({
      method: 'GET',
      url: `${baseUrl}/sse`,
      signal: controller.signal,
      onEvent: () => {
        controller.abort();
        resolve();
      },
    });
  });
}

describe('ctx.kind', () => {
  it("is 'fetch' for fetch(), with and without progress", async () => {
    const seen: HttpInterceptorContext[] = [];
    const client = new HttpClient({ globalInterceptors: [recorder(seen)] });
    await client.fetch({ method: 'GET', url: `${baseUrl}/json` });
    await client.fetch({ method: 'GET', url: `${baseUrl}/json`, onDownloadProgress: () => {} });
    expect(seen.map((ctx) => ctx.kind)).toEqual(['fetch', 'fetch']);
  });

  it("is 'stream' for fetchStream() and streamIterable()", async () => {
    const seen: HttpInterceptorContext[] = [];
    const client = new HttpClient({ globalInterceptors: [recorder(seen)] });
    await client.fetchStream({ method: 'GET', url: `${baseUrl}/stream`, onData: () => {} }).done;
    for await (const _ of client.streamIterable({ method: 'GET', url: `${baseUrl}/stream` })) {
      // drain
    }
    expect(seen.map((ctx) => ctx.kind)).toEqual(['stream', 'stream']);
  });

  it("is 'sse' for sse() and sseIterable()", async () => {
    const seen: HttpInterceptorContext[] = [];
    const client = new HttpClient({ globalInterceptors: [recorder(seen)] });
    await firstSseEvent(client);
    for await (const _ of client.sseIterable({ method: 'GET', url: `${baseUrl}/sse` })) break;
    expect(seen.map((ctx) => ctx.kind)).toEqual(['sse', 'sse']);
  });

  it('survives interceptors that pass a copy of the context to next()', async () => {
    const seen: HttpInterceptorContext[] = [];
    const client = new HttpClient({
      globalInterceptors: [(ctx, next) => next({ ...ctx, url: `${ctx.url}?copied=1` }), recorder(seen)],
    });
    await client.fetchStream({ method: 'GET', url: `${baseUrl}/stream`, onData: () => {} }).done;
    expect(seen[0].kind).toBe('stream');
  });

  it('keeps setting the deprecated metadata flags', async () => {
    const seen: HttpInterceptorContext[] = [];
    const client = new HttpClient({ globalInterceptors: [recorder(seen)] });
    await client.fetch({ method: 'GET', url: `${baseUrl}/json` });
    await client.fetchStream({ method: 'GET', url: `${baseUrl}/stream`, onData: () => {} }).done;
    await firstSseEvent(client);
    expect(seen.map((ctx) => [ctx.metadata?.streaming, ctx.metadata?.sse])).toEqual([
      [undefined, undefined],
      [true, undefined],
      [true, true],
    ]);
  });
});
