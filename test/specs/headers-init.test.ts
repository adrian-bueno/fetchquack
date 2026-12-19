/**
 * Request headers in every HeadersInit form: a plain object, a Headers instance or [name, value] pairs.
 */
import { describe, it, expect, baseUrl } from '#test-api';
import { HttpClient, type HttpHeadersInit, type SseEvent } from 'fetchquack';

const forms: Array<{ name: string; headers: () => HttpHeadersInit }> = [
  { name: 'plain object', headers: () => ({ 'X-Custom': 'a', 'X-Other': 'b' }) },
  { name: 'Headers instance', headers: () => new Headers({ 'X-Custom': 'a', 'X-Other': 'b' }) },
  {
    name: '[name, value] pairs',
    headers: () => [
      ['X-Custom', 'a'],
      ['X-Other', 'b'],
    ],
  },
];

async function streamText(client: HttpClient, headers: HttpHeadersInit): Promise<string> {
  let text = '';
  await new Promise<void>((resolve, reject) => {
    client.fetchStream({
      method: 'GET',
      url: `${baseUrl}/headers`,
      headers,
      decodeToString: true,
      onData: (chunk) => {
        text += chunk;
      },
      onComplete: () => resolve(),
      onError: reject,
    });
  });
  return text;
}

for (const { name, headers } of forms) {
  describe(`headers as a ${name}`, () => {
    it('are sent by fetch()', async () => {
      const client = new HttpClient();
      const echoed = await client.fetch<Record<string, string>>({ method: 'GET', url: `${baseUrl}/headers`, headers: headers() });
      expect(echoed['x-custom']).toBe('a');
      expect(echoed['x-other']).toBe('b');
    });

    it('are sent by fetch() with progress', async () => {
      const client = new HttpClient();
      const echoed = await client.fetch<Record<string, string>>({
        method: 'GET',
        url: `${baseUrl}/headers`,
        headers: headers(),
        onDownloadProgress: () => {},
      });
      expect(echoed['x-custom']).toBe('a');
    });

    it('are sent by fetchStream()', async () => {
      const echoed = JSON.parse(await streamText(new HttpClient(), headers())) as Record<string, string>;
      expect(echoed['x-custom']).toBe('a');
      expect(echoed['x-other']).toBe('b');
    });

    it('reach interceptors as a plain object', async () => {
      let seen: Record<string, string> | undefined;
      const client = new HttpClient({
        globalInterceptors: [
          (ctx, next) => {
            seen = { ...ctx.headers };
            ctx.headers['X-Added'] = 'c';
            return next(ctx);
          },
        ],
      });
      const echoed = await client.fetch<Record<string, string>>({ method: 'GET', url: `${baseUrl}/headers`, headers: headers() });
      const lower = Object.fromEntries(Object.entries(seen ?? {}).map(([key, value]) => [key.toLowerCase(), value]));
      expect(lower['x-custom']).toBe('a');
      expect(lower['x-other']).toBe('b');
      expect(echoed['x-added']).toBe('c');
    });
  });
}

describe('headers given as pairs', () => {
  it('join repeated names with ", " like Headers', async () => {
    const client = new HttpClient();
    const echoed = await client.fetch<Record<string, string>>({
      method: 'GET',
      url: `${baseUrl}/headers`,
      headers: [
        ['X-Multi', 'a'],
        ['x-multi', 'b'],
      ],
    });
    expect(echoed['x-multi']).toBe('a, b');
  });

  it('keep the JSON Content-Type default for object bodies', async () => {
    const client = new HttpClient();
    const echoed = await client.fetch<Record<string, string>>({
      method: 'POST',
      url: `${baseUrl}/headers`,
      body: { hello: 'headers' },
      headers: new Headers({ 'X-Custom': 'a' }),
    });
    expect(echoed['content-type']).toContain('application/json');
    expect(echoed['x-custom']).toBe('a');
  });
});

describe('sse() headers as a Headers instance', () => {
  it('seed Last-Event-ID', async () => {
    const client = new HttpClient();
    const key = Math.random().toString(36).slice(2);
    const event = await new Promise<SseEvent>((resolve, reject) => {
      const controller = new AbortController();
      client.sse({
        method: 'GET',
        url: `${baseUrl}/sse-last-event-id?key=${key}`,
        headers: new Headers({ 'Last-Event-ID': '41' }),
        signal: controller.signal,
        onEvent: (e) => {
          controller.abort();
          resolve(e);
        },
        onError: reject,
      });
    });
    expect(event.data).toBe('41');
  });
});
