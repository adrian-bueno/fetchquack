/**
 * The `transport` client option: replaces the native fetch at the end of the interceptor chain, for fetch(), fetchStream() and sse().
 * Requests go to an unresolvable host, so a passing test proves the network was never used.
 */
import { describe, it, expect } from '#test-api';
import {
  HttpClient,
  HttpError,
  HttpAbortError,
  HttpTimeoutError,
  type HttpInterceptorContext,
  type HttpTransport,
  type SseEvent,
} from 'fetchquack';

const URL_BASE = 'http://transport.invalid';

async function rejection(promise: Promise<unknown>): Promise<HttpError> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(HttpError);
    return error as HttpError;
  }
  throw new Error('Expected the request to reject');
}

/** A transport that never answers and ignores its signal. */
const hanging: HttpTransport = () => new Promise<Response>(() => {});

describe('transport', () => {
  it('answers fetch() with the final context, after the global and per-request interceptors', async () => {
    const seen: Array<{ context: HttpInterceptorContext; signal: AbortSignal | undefined }> = [];
    const client = new HttpClient({
      baseUrl: URL_BASE,
      globalInterceptors: [(ctx, next) => next({ ...ctx, headers: { ...ctx.headers, 'X-Global': '1' } })],
      transport: async (context, signal) => {
        seen.push({ context, signal });
        return Response.json({ echoed: context.body });
      },
    });
    const result = await client.fetch<{ echoed: unknown }>({
      method: 'POST',
      url: '/users',
      body: { name: 'Ada' },
      interceptors: [(ctx, next) => next({ ...ctx, headers: { ...ctx.headers, 'X-Request': '2' } })],
    });

    expect(result).toEqual({ echoed: { name: 'Ada' } });
    expect(seen).toHaveLength(1);
    const { context } = seen[0];
    expect(context.url).toBe(`${URL_BASE}/users`);
    expect(context.method).toBe('POST');
    expect(context.kind).toBe('fetch');
    // The body is passed as given (not serialized); the headers are final
    expect(context.body).toEqual({ name: 'Ada' });
    expect(context.headers).toMatchObject({ 'Content-Type': 'application/json', 'X-Global': '1', 'X-Request': '2' });
  });

  it('applies the status check, responseType and observe to the transport response', async () => {
    const client = new HttpClient({
      transport: async (context) =>
        context.url.endsWith('/missing')
          ? new Response('nope', { status: 404, statusText: 'Not Found' })
          : new Response('plain text', { status: 201, headers: { 'X-Id': '7' } }),
    });
    const error = await rejection(client.fetch({ method: 'GET', url: `${URL_BASE}/missing` }));
    expect(error.statusCode).toBe(404);

    const response = await client.fetch({ method: 'GET', url: `${URL_BASE}/ok`, responseType: 'text', observe: 'response' });
    expect(response).toMatchObject({ data: 'plain text', status: 201 });
    expect(response.headers.get('X-Id')).toBe('7');
  });

  it('turns a rejected transport into a network HttpError (status 0) that retry retries', async () => {
    let calls = 0;
    const client = new HttpClient({
      transport: async () => {
        calls++;
        if (calls < 3) throw new TypeError('connection refused');
        return Response.json({ ok: true });
      },
    });
    const error = await rejection(client.fetch({ method: 'GET', url: `${URL_BASE}/flaky` }));
    expect(error.statusCode).toBe(0);
    expect(error.cause).toBeInstanceOf(TypeError);

    calls = 0;
    const result = await client.fetch({
      method: 'GET',
      url: `${URL_BASE}/flaky`,
      retry: { maxRetries: 3, initialInterval: 5, maxInterval: 20, jitterRatio: 0 },
    });
    expect(result).toEqual({ ok: true });
    expect(calls).toBe(3);
  });

  it('rejects with HttpTimeoutError / HttpAbortError even when the transport ignores the signal', async () => {
    const client = new HttpClient({ transport: hanging });
    expect(await rejection(client.fetch({ method: 'GET', url: `${URL_BASE}/slow`, timeout: 30 }))).toBeInstanceOf(HttpTimeoutError);

    const controller = new AbortController();
    const pending = client.fetch({ method: 'GET', url: `${URL_BASE}/slow`, signal: controller.signal });
    controller.abort();
    expect(await rejection(pending)).toBeInstanceOf(HttpAbortError);
  });

  it('passes an abortable signal to the transport', async () => {
    let received: AbortSignal | undefined;
    const client = new HttpClient({
      transport: (_context, signal) => {
        received = signal;
        return new Promise<Response>(() => {});
      },
    });
    await rejection(client.fetch({ method: 'GET', url: `${URL_BASE}/slow`, timeout: 20 }));
    expect(received?.aborted).toBe(true);
  });

  it('is used for requests with progress callbacks too (the callbacks are not called)', async () => {
    let progressEvents = 0;
    const client = new HttpClient({ transport: async () => Response.json({ via: 'transport' }) });
    const result = await client.fetch({
      method: 'POST',
      url: `${URL_BASE}/upload`,
      body: 'data',
      onUploadProgress: () => progressEvents++,
      onDownloadProgress: () => progressEvents++,
    });
    expect(result).toEqual({ via: 'transport' });
    expect(progressEvents).toBe(0);
  });

  it('rejects with an HttpError when the transport does not resolve a Response', async () => {
    const client = new HttpClient({ transport: (async () => ({ status: 200 })) as unknown as HttpTransport });
    const error = await rejection(client.fetch({ method: 'GET', url: `${URL_BASE}/bad` }));
    expect(error.statusCode).toBe(0);
    expect(error.cause).toBeInstanceOf(TypeError);
  });

  it('streams the transport response body with fetchStream()', async () => {
    const encoder = new TextEncoder();
    const kinds: Array<string | undefined> = [];
    const client = new HttpClient({
      transport: async (context) => {
        kinds.push(context.kind);
        const body = new ReadableStream<Uint8Array>({
          start(controller) {
            for (const part of ['Hel', 'lo ', 'world']) controller.enqueue(encoder.encode(part));
            controller.close();
          },
        });
        return new Response(body);
      },
    });
    const chunks: string[] = [];
    await client.fetchStream({ method: 'GET', url: `${URL_BASE}/stream`, decodeToString: true, onData: (chunk) => chunks.push(chunk) })
      .done;
    expect(chunks.join('')).toBe('Hello world');
    expect(kinds).toEqual(['stream']);
  });

  it('parses SSE from the transport response with sse()', async () => {
    const client = new HttpClient({
      transport: async (context) => {
        expect(context.kind).toBe('sse');
        return new Response('id: 1\ndata: {"n":1}\n\nevent: done\ndata: {"n":2}\n\n', {
          headers: { 'Content-Type': 'text/event-stream' },
        });
      },
    });
    const events: SseEvent<{ n: number }>[] = [];
    await client.sse<{ n: number }>({ method: 'GET', url: `${URL_BASE}/events`, parseJson: true, onEvent: (event) => events.push(event) })
      .done;
    expect(events.map((event) => [event.id, event.event, event.data?.n])).toEqual([
      ['1', undefined, 1],
      [undefined, 'done', 2],
    ]);
  });
});
