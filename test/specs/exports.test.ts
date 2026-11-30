/**
 * Low-level building blocks exported from the package root.
 */
import { describe, it, expect, baseUrl } from '#test-api';
import {
  HttpClient,
  FetchquackClient,
  type FetchquackClientOptions,
  fetchHttp,
  fetchHttpStream,
  fetchSse,
  SseParser,
  RetryPolicy,
  RETRY_DEFAULTS,
  DEFAULT_MAX_EVENT_SIZE,
  type SseEvent,
} from 'fetchquack';

describe('Low-level exports', () => {
  it('fetchHttp sends a request with global interceptors and a baseUrl', async () => {
    const data = await fetchHttp<{ message: string }>(
      { method: 'GET', url: '/json' },
      { baseUrl, globalInterceptors: [(ctx, next) => next(ctx)] }
    );
    expect(data).toHaveProperty('message');
  });

  it('fetchHttpStream streams a response', async () => {
    const text = await new Promise<string>((resolve, reject) => {
      let body = '';
      fetchHttpStream(
        {
          method: 'GET',
          url: '/stream?chunks=2&delay=1',
          decodeToString: true,
          onData: (c) => (body += c),
          onError: reject,
          onComplete: () => resolve(body),
        },
        { baseUrl }
      );
    });
    expect(text.length).toBeGreaterThan(0);
  });

  it('fetchSse receives events', async () => {
    const controller = new AbortController();
    const event = await new Promise<SseEvent>((resolve, reject) => {
      fetchSse({ method: 'GET', url: `${baseUrl}/sse-text`, signal: controller.signal, onEvent: resolve, onError: reject });
    });
    controller.abort();
    expect(typeof event.data).toBe('string');
  });

  it('SseParser parses events from text split at any point', () => {
    const events: SseEvent[] = [];
    const parser = new SseParser<{ n: number }>({ parseJson: true });
    parser.onEvent = (event) => events.push(event);
    parser.feedText('id: 1\nevent: up');
    parser.feedText('date\ndata: {"n":');
    parser.feedText('1}\n\n');
    parser.finish();
    expect(events).toEqual([{ id: '1', event: 'update', data: { n: 1 } }]);
    expect(DEFAULT_MAX_EVENT_SIZE).toBe(16 * 1024 * 1024);
  });

  it('RetryPolicy computes exponential backoff', () => {
    const policy = new RetryPolicy({ initialInterval: 100, backoffMultiplier: 2, maxInterval: 1000, jitter: 0, maxRetries: 3 });
    expect([policy.getNextInterval(), policy.getNextInterval(), policy.getNextInterval()]).toEqual([100, 200, 400]);
    expect(policy.shouldRetry()).toBe(false);
    expect(RETRY_DEFAULTS.INITIAL_INTERVAL).toBe(3000);
  });

  it('FetchquackClient is an alias of HttpClient', async () => {
    const options: FetchquackClientOptions = { baseUrl };
    const client: FetchquackClient = new FetchquackClient(options);
    expect(client).toBeInstanceOf(HttpClient);
    expect(FetchquackClient).toBe(HttpClient);
    expect(await client.fetch({ method: 'GET', url: '/json' })).toHaveProperty('message');
  });
});
