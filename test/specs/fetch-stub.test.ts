/**
 * Stubbing the global fetch (what vi.spyOn / jest.spyOn, Bun's spyOn and Deno's stub from @std/testing/mock do) works with
 * fetchquack: the client looks up `fetch` on every request, so a stub installed after the client was created is used.
 * Progress requests are the exception in browsers: they use XMLHttpRequest (mock those with MSW).
 */
import { describe, it, expect, beforeEach, afterEach } from '#test-api';
import { HttpClient, HttpError, type SseEvent } from 'fetchquack';

const originalFetch = globalThis.fetch;
let requests: Request[] = [];

/** Replaces the global fetch with `respond`, recording each request. */
function stubFetch(respond: (request: Request) => Response | Promise<Response>): void {
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = new Request(input, init);
    requests.push(request);
    return respond(request);
  }) as typeof fetch;
}

beforeEach(() => {
  requests = [];
});

afterEach(() => {
  globalThis.fetch = originalFetch;
});

describe('stubbing the global fetch', () => {
  it('is used by a client created before the stub', async () => {
    const client = new HttpClient({ baseUrl: 'https://api.stub.invalid' });
    stubFetch(async (request) => Response.json({ method: request.method, body: await request.json() }, { status: 201 }));

    const result = await client.fetch({ method: 'POST', url: '/users', body: { name: 'Ada' } });
    expect(result).toEqual({ method: 'POST', body: { name: 'Ada' } });
    expect(requests).toHaveLength(1);
    expect(requests[0].url).toBe('https://api.stub.invalid/users');
    expect(requests[0].headers.get('Content-Type')).toBe('application/json');
  });

  it('turns stubbed error statuses and rejections into HttpError', async () => {
    const client = new HttpClient();
    stubFetch(() => new Response('nope', { status: 500 }));
    await expect(client.fetch({ method: 'GET', url: 'https://api.stub.invalid/a' })).rejects.toBeInstanceOf(HttpError);

    stubFetch(() => {
      throw new TypeError('offline');
    });
    try {
      await client.fetch({ method: 'GET', url: 'https://api.stub.invalid/b' });
      throw new Error('Expected a rejection');
    } catch (error) {
      expect(error).toBeInstanceOf(HttpError);
      expect((error as HttpError).statusCode).toBe(0);
    }
  });

  it('streams a stubbed body with fetchStream() and parses a stubbed event stream with sse()', async () => {
    const client = new HttpClient();
    stubFetch((request) =>
      request.headers.get('Accept') === 'text/event-stream'
        ? new Response('data: {"n":1}\n\ndata: {"n":2}\n\n', { headers: { 'Content-Type': 'text/event-stream' } })
        : new Response('Hello world')
    );

    let text = '';
    await client.fetchStream({ method: 'GET', url: 'https://api.stub.invalid/s', decodeToString: true, onData: (chunk) => (text += chunk) })
      .done;
    expect(text).toBe('Hello world');

    const events: SseEvent<{ n: number }>[] = [];
    await client.sse<{ n: number }>({
      method: 'GET',
      url: 'https://api.stub.invalid/e',
      parseJson: true,
      onEvent: (event) => events.push(event),
    }).done;
    expect(events.map((event) => event.data?.n)).toEqual([1, 2]);
  });
});
