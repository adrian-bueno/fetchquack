---
title: Server-Sent Events (SSE)
description: Full SSE implementation with auto-reconnect and event parsing
---

fetchquack provides a complete implementation of the [SSE specification](https://html.spec.whatwg.org/multipage/server-sent-events.html) with automatic event parsing, reconnection, and support for all HTTP methods (unlike the browser's native `EventSource` which only supports GET).

## How It Works

`sse()` delivers events through callbacks:
- `onEvent` -- Called for each parsed SSE event
- `onError` -- Called on connection errors
- `onComplete` -- Called once when the connection ends for good: the server closed the stream (or failed) and `autoReconnect` is off, the server replied `204`, the `Content-Type` is not `text/event-stream`, or the maximum number of retries was reached. Not called when you abort.

If `onEvent` (or `onComplete`) throws, the exception is passed unchanged to `onError` and the connection is not affected: no reconnect, and later events keep arriving. Without `onError`, it's rethrown asynchronously, like an exception in a DOM event listener. `fetchStream()` handles `onData` the same way.

It returns a handle (`HttpStreamHandle`) rather than a Promise. `close()` closes the connection and stops reconnecting, like aborting
the request's `signal` (no `onComplete`). `done` is a Promise that resolves once the connection has ended for good: after `onComplete`, or when closed. It never rejects.

```typescript
const events = client.sse({ method: 'GET', url: '/api/events', autoReconnect: true, onEvent: (e) => console.log(e.data) });

// Later
events.close();
await events.done;
```

You can also close the connection with an `AbortController`.

## Basic SSE Connection

```typescript
import { HttpClient } from 'fetchquack';

const client = new HttpClient();
const controller = new AbortController();

client.sse({
  method: 'GET',
  url: '/api/events',
  signal: controller.signal,
  onEvent: (event) => {
    console.log('Event type:', event.event);  // e.g., "message", "update"
    console.log('Event ID:', event.id);
    console.log('Data:', event.data);
  },
  onError: (error) => {
    console.error('SSE error:', error);
  },
  onComplete: () => {
    console.log('SSE connection closed');
  }
});

// Close the connection
// controller.abort();
```

## JSON Event Data

Automatically parse the `data` field as JSON:

```typescript
interface StockPrice {
  symbol: string;
  price: number;
  change: number;
}

const controller = new AbortController();

client.sse<StockPrice>({
  method: 'GET',
  url: '/api/stocks/stream',
  signal: controller.signal,
  parseJson: true,  // Parse data field as JSON
  onEvent: (event) => {
    if (event.data) {
      // event.data is typed as StockPrice
      console.log(`${event.data.symbol}: $${event.data.price}`);
      updateStockDisplay(event.data);
    }
  }
});
```

## Auto-Reconnect

Automatically reconnect when the connection drops:

```typescript
const controller = new AbortController();

client.sse({
  method: 'GET',
  url: '/api/events',
  signal: controller.signal,
  autoReconnect: true,
  retryPolicy: {
    maxRetries: 10,           // Max attempts (0 = unlimited)
    initialInterval: 1000,    // Start with 1s delay
    maxInterval: 30000,       // Cap at 30s
    backoffMultiplier: 2,     // Double delay each retry
    jitterRatio: 0.5          // Add up to 50% of each delay
  },
  onEvent: (event) => {
    console.log('Received:', event.data);
  },
  onError: (error) => {
    console.warn('Connection error, retrying...', error);
  }
});
```

All `retryPolicy` properties are optional. See [Retry Policies](/fetchquack/features/retry) for details.

## Async Iteration

`sseIterable()` is the `for await` version of `sse()`. It takes the same request without `onEvent`, `onError` and `onComplete`:

```typescript
for await (const event of client.sseIterable<Notification>({
  method: 'GET',
  url: '/api/notifications',
  parseJson: true,
  autoReconnect: true,
})) {
  showNotification(event.data);
}
```

- Nothing is sent until the loop starts, and reading waits while the loop body is busy (backpressure).
- `break`, `return` or an exception in the loop body closes the connection and stops reconnecting. The request's `signal` does the same, and the loop then ends without an error.
- The loop ends when the connection ends for good (when `sse()` would call `onComplete`). It throws the error that ended the connection, if any:
  a wrong `Content-Type`, the maximum number of retries, or any failure without `autoReconnect`. Errors that `autoReconnect` recovers from are not thrown.

## Connection Hooks

Three options let you follow and steer the connection:

- `onOpen({ status, statusText, headers, url, reconnected })` is called each time a connection opens, before its events are read.
  `reconnected` is `false` for the first connection and `true` after a reconnect.
- `onRetry({ attempt, delay, error })` is called each time `autoReconnect` schedules a reconnect. `attempt` counts from 1 and resets once a
  connection opens. `delay` is the wait in ms, including backoff and jitter. `error` is what caused it, or `undefined` when the server just closed the stream.
- `retryOnStatus(status)` decides whether a non-2xx response is worth reconnecting for. Return `false` to end the connection instead:
  the `HttpError` goes to `onError`, then `onComplete` is called. By default every status reconnects.

```typescript
client.sse({
  method: 'GET',
  url: '/api/events',
  autoReconnect: true,
  retryOnStatus: (status) => status >= 500 || status === 429, // a 401 or 404 won't fix itself
  onOpen: ({ reconnected }) => setStatus(reconnected ? 'Reconnected' : 'Connected'),
  onRetry: ({ attempt, delay }) => setStatus(`Reconnecting in ${Math.round(delay / 1000)} s (attempt ${attempt})`),
  onEvent: (event) => processEvent(event),
});
```

Exceptions thrown by `onOpen` and `onRetry` go to `onError`, like those of `onEvent`, and don't affect the connection.

## Custom Event Types

Handle different event types from the server:

```typescript
const controller = new AbortController();

client.sse({
  method: 'GET',
  url: '/api/chat/room/123',
  signal: controller.signal,
  parseJson: true,
  onEvent: (event) => {
    switch (event.event) {
      case 'user-joined':
        showUserJoined(event.data);
        break;
      case 'message':
        addMessage(event.data);
        break;
      case 'user-left':
        showUserLeft(event.data);
        break;
      default:
        console.log('Unknown event:', event.event);
    }
  }
});
```

## POST Method SSE (AI Streaming)

Unlike the browser's `EventSource`, fetchquack supports any HTTP method. This is useful for AI APIs that require POST requests:

```typescript
const controller = new AbortController();

client.sse({
  method: 'POST',
  url: '/api/ai/completions',
  body: {
    model: 'gpt-4',
    messages: [{ role: 'user', content: 'Write a poem' }],
    stream: true
  },
  headers: {
    'Authorization': 'Bearer sk-...'
  },
  signal: controller.signal,
  parseJson: true,
  onEvent: (event) => {
    if (event.data?.delta) {
      process.stdout.write(event.data.delta);
    }
  },
  onComplete: () => {
    console.log('\nDone');
  }
});
```

## Angular Integration

In Angular, `sse()` returns an `Observable<SseEvent<T>>`. Unsubscribing automatically closes the connection:

```typescript
import { Component, DestroyRef, inject, signal } from '@angular/core';
import { NgxHttpClient } from 'fetchquack/ngx';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';

@Component({
  selector: 'app-notifications',
  template: `
    <div *ngFor="let n of notifications()">
      {{ n.message }}
    </div>
  `
})
export class NotificationsComponent {
  private http = inject(NgxHttpClient);
  private destroyRef = inject(DestroyRef);
  notifications = signal<Notification[]>([]);
  
  ngOnInit() {
    this.http.sse<Notification>({
      method: 'GET',
      url: '/api/notifications',
      parseJson: true,
      autoReconnect: true
    }).pipe(
      takeUntilDestroyed(this.destroyRef)
    ).subscribe({
      next: (event) => {
        if (event.data) {
          this.notifications.update(list => [...list, event.data!]);
        }
      },
      error: (err) => console.error('SSE error:', err)
    });
  }
}
```

## Event Structure

SSE events have the following structure:

```typescript
interface SseEvent<T = any> {
  id?: string;       // Event ID (for Last-Event-ID tracking)
  event?: string;    // Event type (e.g., "message", "update")
  data?: T;          // Event payload (string or parsed JSON)
  retry?: number;    // Server-suggested reconnection interval (ms)
}
```

All fields are optional. The `data` field is a string by default, or parsed JSON when `parseJson: true`.

## Last-Event-ID Tracking

When auto-reconnect is enabled, the library automatically tracks the last received event ID and sends it as the `Last-Event-ID` header on reconnection:

```
# Server sends:
id: 42
event: message
data: some data

# On reconnect, client automatically sends:
# Last-Event-ID: 42
```

This allows the server to resume streaming from where it left off.

## Server Behavior

- If the server responds with `204 No Content`, the connection closes without reconnecting.
- If the response `Content-Type` is not `text/event-stream`, the connection reports an error and does not reconnect.
- The `Accept: text/event-stream` header is automatically added if not present.
- If the server sends a `retry:` field, the retry interval is updated accordingly.

## Request Options

```typescript
interface HttpSseRequest<T = any> {   // T: type of event.data (sse<T>() sets it)
  method: string;                         // HTTP method (any method, not just GET)
  url: string;                            // SSE endpoint URL
  body?: any;                             // Request body
  headers?: Record<string, string>;       // HTTP headers
  interceptors?: HttpInterceptorFn[];     // Interceptor chain
  signal?: AbortSignal;                   // Cancellation signal
  timeout?: number;                       // ms to wait for the response headers, per connection attempt (HttpTimeoutError → onError)
  parseJson?: boolean;                    // Parse data as JSON (default: false)
  stripOptionalSpace?: boolean;           // Strip space after colon in fields (default: true)
  maxEventSize?: number;                  // Max characters per line / event data (default: 16 MiB); larger → onError
  autoReconnect?: boolean;                // Auto-reconnect on disconnect (default: false)
  retryPolicy?: RetryPolicyConfig;        // Reconnection policy (all fields optional)
  retryOnStatus?: (status: number) => boolean;  // Reconnect after this non-2xx status? (default: always)
  onOpen?: (event: HttpSseOpenEvent) => void;   // Each connection: { status, statusText, headers, url, reconnected }
  onRetry?: (event: HttpSseRetryEvent) => void; // Each scheduled reconnect: { attempt, delay, error? }
  onEvent?: (event: SseEvent<T>) => void;    // Event callback
  onError?: (error: Error) => void;       // Error callback
  onComplete?: () => void;                // Completion callback
}
```

## Best Practices

### Handle Connection State

```typescript
const events = client.sse({
  method: 'GET',
  url: '/api/events',
  autoReconnect: true,
  onOpen: () => showStatus('Connected'),
  onRetry: ({ delay }) => showStatus(`Disconnected, reconnecting in ${Math.round(delay / 1000)} s...`),
  onEvent: (event) => processEvent(event),
  onComplete: () => showStatus('Closed'),
});
```

### Unlimited Retries for Critical Connections

```typescript
client.sse({
  method: 'GET',
  url: '/api/critical-events',
  signal: controller.signal,
  autoReconnect: true,
  retryPolicy: {
    maxRetries: 0,  // 0 means unlimited retries
    initialInterval: 2000,
    maxInterval: 60000
  },
  onEvent: (event) => processCriticalEvent(event)
});
```

### Clean Up on Component Unmount

```typescript
// Vanilla JS - use AbortController
const controller = new AbortController();
client.sse({ ..., signal: controller.signal });
window.addEventListener('beforeunload', () => controller.abort());

// Angular - use takeUntilDestroyed() for automatic cleanup
// (pass DestroyRef when calling outside constructor/field initializer)
this.http.sse({...})
  .pipe(takeUntilDestroyed(this.destroyRef))
  .subscribe(...);
```

## Next Steps

- Learn about [Streaming](/fetchquack/features/streaming) for other streaming use cases
- Explore [Retry Policies](/fetchquack/features/retry) for connection reliability
- Check out the [Angular Integration](/fetchquack/integrations/angular) guide
