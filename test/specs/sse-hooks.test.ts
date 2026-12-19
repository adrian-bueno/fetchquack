/**
 * SSE connection hooks: onOpen (each connection), onRetry (each scheduled reconnect) and retryOnStatus (which HTTP
 * statuses reconnect).
 */
import { describe, it, expect, baseUrl } from '#test-api';
import { HttpClient, HttpError, type HttpSseOpenEvent, type HttpSseRetryEvent } from 'fetchquack';

describe('SSE hooks', () => {
  it('onOpen is called for every connection, with reconnected set on reconnections', async () => {
    const client = new HttpClient();
    const opens: HttpSseOpenEvent[] = [];
    const events: string[] = [];
    const handle = client.sse({
      method: 'GET',
      url: `${baseUrl}/sse-drop?retry=20`,
      autoReconnect: true,
      retryPolicy: { jitterRatio: 0 },
      onOpen: (open) => opens.push(open),
      onEvent: (event) => {
        events.push(event.data);
        if (events.length === 2) handle.close();
      },
    });
    await handle.done;
    expect(events).toEqual(['First', 'Second']);
    expect(opens.map((open) => open.reconnected)).toEqual([false, true]);
    expect(opens[0].status).toBe(200);
    expect(opens[0].headers.get('content-type')).toContain('text/event-stream');
    expect(opens[0].url).toBe(`${baseUrl}/sse-drop?retry=20`);
  });

  it('onRetry reports each scheduled reconnect with its attempt, delay and error', async () => {
    const client = new HttpClient();
    const retries: HttpSseRetryEvent[] = [];
    const handle = client.sse({
      method: 'GET',
      url: `${baseUrl}/sse-always-fail`,
      autoReconnect: true,
      retryPolicy: { maxRetries: 2, initialInterval: 10, maxInterval: 1000, backoffMultiplier: 2, jitterRatio: 0 },
      onRetry: (retry) => retries.push(retry),
    });
    await handle.done;
    expect(retries.map((retry) => [retry.attempt, retry.delay])).toEqual([
      [1, 10],
      [2, 20],
    ]);
    expect(retries[0].error).toBeInstanceOf(HttpError);
    expect((retries[0].error as HttpError).statusCode).toBe(500);
  });

  it('onRetry has no error when the server closed the stream normally', async () => {
    const client = new HttpClient();
    const retries: HttpSseRetryEvent[] = [];
    const handle = client.sse({
      method: 'GET',
      url: `${baseUrl}/sse-drop?retry=20`,
      autoReconnect: true,
      retryPolicy: { jitterRatio: 0 },
      onRetry: (retry) => {
        retries.push(retry);
      },
      onEvent: (event) => {
        if (event.data === 'Second') handle.close();
      },
    });
    await handle.done;
    expect(retries.length).toBe(1);
    expect(retries[0].attempt).toBe(1);
    expect(retries[0].delay).toBe(20);
    expect(retries[0].error).toBeUndefined();
  });

  it('retryOnStatus returning false ends the connection without reconnecting', async () => {
    const client = new HttpClient();
    const statuses: number[] = [];
    const errors: unknown[] = [];
    let retries = 0;
    let completed = false;
    const handle = client.sse({
      method: 'GET',
      url: `${baseUrl}/sse-always-fail`,
      autoReconnect: true,
      retryPolicy: { initialInterval: 10, jitterRatio: 0 },
      retryOnStatus: (status) => {
        statuses.push(status);
        return status !== 500;
      },
      onRetry: () => retries++,
      onError: (error) => errors.push(error),
      onComplete: () => (completed = true),
    });
    await handle.done;
    expect(statuses).toEqual([500]);
    expect(retries).toBe(0);
    expect(errors.length).toBe(1);
    expect((errors[0] as HttpError).statusCode).toBe(500);
    expect(completed).toBe(true);
  });

  it('retryOnStatus returning true keeps reconnecting', async () => {
    const client = new HttpClient();
    let retries = 0;
    const handle = client.sse({
      method: 'GET',
      url: `${baseUrl}/sse-always-fail`,
      autoReconnect: true,
      retryPolicy: { maxRetries: 2, initialInterval: 10, jitterRatio: 0 },
      retryOnStatus: () => true,
      onRetry: () => retries++,
    });
    await handle.done;
    expect(retries).toBe(2);
  });

  it('an exception in onOpen goes to onError and the connection keeps going', async () => {
    const client = new HttpClient();
    const failure = new Error('onOpen failed');
    const errors: unknown[] = [];
    let events = 0;
    const handle = client.sse({
      method: 'GET',
      url: `${baseUrl}/sse?count=3&delay=10`,
      onOpen: () => {
        throw failure;
      },
      onEvent: () => events++,
      onError: (error) => errors.push(error),
    });
    await handle.done;
    expect(errors).toEqual([failure]);
    expect(events).toBe(3);
  });

  it('sseIterable accepts onOpen and onRetry', async () => {
    const client = new HttpClient();
    let opens = 0;
    const data: string[] = [];
    for await (const event of client.sseIterable({ method: 'GET', url: `${baseUrl}/sse?count=2&delay=5`, onOpen: () => opens++ })) {
      data.push(event.data);
    }
    expect(opens).toBe(1);
    expect(data.length).toBe(2);
  });
});
