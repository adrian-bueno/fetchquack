/**
 * fetchquack with MSW (Mock Service Worker), the standard way to mock HTTP in tests: the client is used unchanged
 * and MSW answers at the network level (see "#msw": MSW 3 on Node.js and in browsers, MSW 2 on Bun and Deno, where MSW 3's
 * setupServer doesn't intercept fetch).
 * The API host doesn't exist, so a passing test proves MSW answered.
 */
import { describe, it, expect, beforeEach, afterEach, runtime } from '#test-api';
import { startMsw, http, HttpResponse, delay, sse, type MswSetup } from '#msw';
import { HttpClient, HttpError, HttpTimeoutError, type HttpProgressEvent, type SseEvent } from 'fetchquack';

const API = 'https://api.fetchquack-msw.test';

let msw: MswSetup;

beforeEach(async () => {
  msw = await startMsw();
});

afterEach(async () => {
  await msw.stop();
});

async function rejection(promise: Promise<unknown>): Promise<HttpError> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(HttpError);
    return error as HttpError;
  }
  throw new Error('Expected the request to reject');
}

describe('MSW', () => {
  it('answers fetch() requests, with the interceptors applied', async () => {
    msw.use(
      http.get(`${API}/users/:id`, ({ params }) => HttpResponse.json({ id: Number(params.id), name: 'Ada' })),
      http.post(`${API}/users`, async ({ request }) =>
        HttpResponse.json({ received: await request.json(), auth: request.headers.get('Authorization') }, { status: 201 })
      )
    );
    const client = new HttpClient({
      baseUrl: API,
      globalInterceptors: [(ctx, next) => next({ ...ctx, headers: { ...ctx.headers, Authorization: 'Bearer token' } })],
    });

    expect(await client.fetch({ method: 'GET', url: '/users/7' })).toEqual({ id: 7, name: 'Ada' });
    const created = await client.fetch({ method: 'POST', url: '/users', body: { name: 'Grace' }, observe: 'response' });
    expect(created.status).toBe(201);
    expect(created.data).toEqual({ received: { name: 'Grace' }, auth: 'Bearer token' });
  });

  it('turns mocked error statuses into HttpError', async () => {
    msw.use(http.get(`${API}/private`, () => HttpResponse.json({ error: 'forbidden' }, { status: 403 })));
    const error = await rejection(new HttpClient().fetch({ method: 'GET', url: `${API}/private` }));
    expect(error.statusCode).toBe(403);
    expect(error.responseBody).toContain('forbidden');
  });

  it('treats HttpResponse.error() as a network error that retry retries', async () => {
    let calls = 0;
    msw.use(
      http.get(`${API}/flaky`, () => {
        calls++;
        return calls < 3 ? HttpResponse.error() : HttpResponse.json({ ok: true });
      })
    );
    const client = new HttpClient();
    const error = await rejection(client.fetch({ method: 'GET', url: `${API}/flaky`, retry: false }));
    expect(error.statusCode).toBe(0);

    calls = 0;
    const result = await client.fetch({ method: 'GET', url: `${API}/flaky`, retry: { maxRetries: 3, initialInterval: 5, jitterRatio: 0 } });
    expect(result).toEqual({ ok: true });
    expect(calls).toBe(3);
  });

  it('times out on a delayed handler', async () => {
    msw.use(
      http.get(`${API}/slow`, async () => {
        await delay(2000);
        return HttpResponse.json({ ok: true });
      })
    );
    const error = await rejection(new HttpClient().fetch({ method: 'GET', url: `${API}/slow`, timeout: 50 }));
    expect(error).toBeInstanceOf(HttpTimeoutError);
  });

  it('reports download progress, and upload progress outside browsers', async () => {
    const payload = new Uint8Array(64 * 1024).fill(7);
    msw.use(
      http.get(
        `${API}/file`,
        () =>
          new HttpResponse(payload, { headers: { 'Content-Type': 'application/octet-stream', 'Content-Length': String(payload.length) } })
      ),
      http.post(`${API}/upload`, async ({ request }) => HttpResponse.json({ size: (await request.arrayBuffer()).byteLength }))
    );
    const client = new HttpClient();

    const downloads: HttpProgressEvent[] = [];
    const bytes = await client.fetch({
      method: 'GET',
      url: `${API}/file`,
      responseType: 'bytes',
      onDownloadProgress: (event) => downloads.push(event),
    });
    expect(bytes.length).toBe(payload.length);
    expect(downloads.at(-1)?.loaded).toBe(payload.length);

    const uploads: HttpProgressEvent[] = [];
    const result = await client.fetch({
      method: 'POST',
      url: `${API}/upload`,
      body: 'x'.repeat(10_000),
      onUploadProgress: (event) => uploads.push(event),
    });
    expect(result).toEqual({ size: 10_000 });
    if (runtime === 'browser') {
      // Browsers don't fire XMLHttpRequest upload events for requests MSW's Service Worker answers (download progress works)
      expect(uploads).toEqual([]);
    } else {
      expect(uploads.at(-1)?.percentage).toBe(100);
    }
  });

  it('streams a mocked ReadableStream body with fetchStream()', async () => {
    const encoder = new TextEncoder();
    msw.use(
      http.post(
        `${API}/chat`,
        () =>
          new HttpResponse(
            new ReadableStream<Uint8Array>({
              async start(controller) {
                for (const part of ['Hel', 'lo ', 'world']) {
                  controller.enqueue(encoder.encode(part));
                  await delay(5);
                }
                controller.close();
              },
            }),
            { headers: { 'Content-Type': 'text/plain' } }
          )
      )
    );
    const chunks: string[] = [];
    await new HttpClient().fetchStream({
      method: 'POST',
      url: `${API}/chat`,
      body: { prompt: 'hi' },
      decodeToString: true,
      onData: (chunk) => chunks.push(chunk),
    }).done;
    expect(chunks.join('')).toBe('Hello world');
  });

  it("receives events from MSW's sse() handler", async () => {
    // MSW's sse() handler needs a global EventSource, which Bun doesn't have.
    // There, mock SSE with an http handler that returns a text/event-stream body (next test).
    if (typeof EventSource === 'undefined') return;
    msw.use(
      sse(`${API}/events`, ({ client }) => {
        client.send({ id: '1', data: { n: 1 } });
        client.send({ event: 'note', data: 'plain text' } as never);
        client.close();
      })
    );
    const events: SseEvent[] = [];
    await new HttpClient().sse({ method: 'GET', url: `${API}/events`, onEvent: (event) => events.push(event) }).done;
    expect(events.map((event) => [event.id, event.event, event.data])).toEqual([
      ['1', undefined, '{"n":1}'],
      [undefined, 'note', 'plain text'],
    ]);
  });

  it('reconnects to a mocked SSE endpoint over POST and sends Last-Event-ID', async () => {
    const lastEventIds: Array<string | null> = [];
    msw.use(
      http.post(`${API}/stream`, ({ request }) => {
        lastEventIds.push(request.headers.get('Last-Event-ID'));
        const id = lastEventIds.length;
        return new HttpResponse(`id: ${id}\ndata: {"connection":${id}}\n\n`, { headers: { 'Content-Type': 'text/event-stream' } });
      })
    );
    const received: number[] = [];
    const handle = new HttpClient().sse<{ connection: number }>({
      method: 'POST',
      url: `${API}/stream`,
      body: { topic: 'ducks' },
      parseJson: true,
      autoReconnect: true,
      retryPolicy: { initialInterval: 5, maxInterval: 5, jitterRatio: 0 },
      onEvent: (event) => {
        received.push(event.data?.connection ?? -1);
        if (received.length === 2) handle.close();
      },
    });
    await handle.done;
    expect(received).toEqual([1, 2]);
    expect(lastEventIds).toEqual([null, '1']);
  });
});
