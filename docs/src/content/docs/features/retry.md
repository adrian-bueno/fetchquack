---
title: Retry Policies
description: Configure automatic retries for SSE connections and regular requests
---

fetchquack retries with exponential backoff and jitter in two places: SSE auto-reconnect (`retryPolicy`) and regular `fetch()` requests (`retry`, see [Retrying Regular Requests](#retrying-regular-requests)).

## Retry Policy Configuration

All properties are optional. Provide only what you want to override:

```typescript
interface RetryPolicyConfig {
  maxRetries?: number;         // Max retry attempts (0 = unlimited). Default: 0
  initialInterval?: number;    // Initial delay in ms. Default: 3000
  maxInterval?: number;        // Maximum delay cap in ms. Default: 30000
  backoffMultiplier?: number;  // Exponential backoff multiplier. Default: 2
  jitterRatio?: number;        // Proportional jitter, 0–1 (e.g. 0.5 = up to +50% of each delay)
  /** @deprecated Use jitterRatio. Removed in 2.0. */
  jitter?: number;             // Fixed random jitter range in ms. Default: 1000 (ignored when jitterRatio is set)
}
```

## Default Values

The default retry policy:

| Property | Default | Description |
|----------|---------|-------------|
| `maxRetries` | `0` | Unlimited retries |
| `initialInterval` | `3000` | 3 second initial delay |
| `maxInterval` | `30000` | 30 second maximum delay |
| `backoffMultiplier` | `2` | Double the delay each retry |
| `jitterRatio` | not set | Proportional jitter. When set, it replaces `jitter` |
| `jitter` (deprecated) | `1000` | 0-1 second random jitter, used while `jitterRatio` isn't set |

## SSE with Retry Policy

```typescript
const controller = new AbortController();

client.sse({
  method: 'GET',
  url: '/api/events',
  signal: controller.signal,
  autoReconnect: true,
  retryPolicy: {
    maxRetries: 10,           // Try 10 times then give up
    initialInterval: 1000,    // Start with 1 second
    maxInterval: 30000,       // Max 30 seconds
    backoffMultiplier: 2,     // Double delay each retry
    jitterRatio: 0.5          // Add up to 50% of each delay
  },
  onEvent: (event) => {
    console.log('Event:', event.data);
  },
  onError: (error) => {
    console.warn('Connection error, will retry...', error);
  }
});
```

You can override just the properties you care about:

```typescript
client.sse({
  method: 'GET',
  url: '/api/events',
  signal: controller.signal,
  autoReconnect: true,
  retryPolicy: {
    maxRetries: 5  // Only override maxRetries, keep all other defaults
  },
  onEvent: (event) => processEvent(event)
});
```

## Exponential Backoff

Retry delays are calculated using this formula:

```
base  = min(initialInterval * backoffMultiplier^retryCount, maxInterval)
delay = base + random(0, base * jitterRatio)   // jitterRatio set
delay = base + random(0, jitter)               // otherwise (deprecated fixed jitter, default 1000 ms)
```

Example with `initialInterval: 1000, backoffMultiplier: 2, maxInterval: 30000, jitterRatio: 0.5`:

```
Attempt 1: 1000ms  + up to 50% = 1000-1500ms
Attempt 2: 2000ms  + up to 50% = 2000-3000ms
Attempt 3: 4000ms  + up to 50% = 4000-6000ms
Attempt 4: 8000ms  + up to 50% = 8000-12000ms
Attempt 5: 16000ms + up to 50% = 16000-24000ms
Attempt 6: 30000ms + up to 50% = 30000-45000ms (capped)
```

## Jitter

Jitter adds a random delay so clients dropped at the same moment (e.g. by a server restart) don't all reconnect at once.

Use `jitterRatio` (0–1): the random part is proportional to the delay, so it keeps spreading clients as the backoff grows.
With `jitterRatio: 0.5`, a 3 s delay becomes 3–4.5 s and a 30 s delay 30–45 s. `jitterRatio: 0` disables jitter.
The delay never drops below the backoff (or the server's `retry:` value).

:::note[Deprecated: `jitter`]
The fixed `jitter` (milliseconds, default 1000) is deprecated: a 1 s window barely spreads 30 s reconnects. It still works in 1.x and is ignored
when `jitterRatio` is set. In 2.0 it will be removed and the default will become `jitterRatio: 0.5`.
To migrate, replace `jitter: N` with roughly `jitterRatio: N / initialInterval`.
:::

## Unlimited Retries

For critical connections that should never give up:

```typescript
client.sse({
  method: 'GET',
  url: '/api/critical-events',
  signal: controller.signal,
  autoReconnect: true,
  retryPolicy: {
    maxRetries: 0,            // 0 means never stop trying
    initialInterval: 2000,
    maxInterval: 60000,       // Max 1 minute between retries
    backoffMultiplier: 1.5,
    jitterRatio: 0.3
  },
  onEvent: (event) => processCriticalEvent(event),
  onError: (error) => logRetryAttempt(error)
});
```

## Fast Retry Policy

For low-latency environments:

```typescript
client.sse({
  method: 'GET',
  url: '/api/fast-events',
  signal: controller.signal,
  autoReconnect: true,
  retryPolicy: {
    maxRetries: 5,
    initialInterval: 500,       // Start fast
    maxInterval: 5000,          // Cap at 5 seconds
    backoffMultiplier: 1.5,     // Slower growth
    jitterRatio: 0.3
  },
  onEvent: (event) => processEvent(event)
});
```

## Constant Interval (No Backoff)

Set `backoffMultiplier` to `1` for a fixed retry interval:

```typescript
client.sse({
  method: 'GET',
  url: '/api/events',
  signal: controller.signal,
  autoReconnect: true,
  retryPolicy: {
    initialInterval: 5000,
    backoffMultiplier: 1,     // No exponential growth
    jitterRatio: 0.2
  },
  onEvent: (event) => processEvent(event)
});
```

## Server-Suggested Retry Interval

SSE servers can suggest retry intervals via the `retry:` field:

```
retry: 5000
event: message
data: some data
```

fetchquack respects the server's suggestion. The suggested interval replaces the current interval but is still capped by `maxInterval`.

## Retrying Regular Requests

`fetch()` retries failed attempts (with any `observe` mode) when you set `retry`, on the request or as a client default:

```typescript
// Up to 3 retries with the default settings
const report = await client.fetch({ method: 'GET', url: '/api/report', retry: 3 });

// A default for every fetch() of this client; retry: false on a request turns it off
const api = new HttpClient({ baseUrl: '/api', retry: { maxRetries: 3 } });
```

`retry` takes `true` (the defaults), a number (the maximum number of retries), `false`, or `HttpRetryOptions`:

| Option | Default | Description |
|--------|---------|-------------|
| `maxRetries` | `2` | Retries after the first attempt |
| `methods` | `GET`, `HEAD`, `OPTIONS`, `PUT`, `DELETE` | Methods that are retried. Only idempotent ones by default, so a `POST` is never sent twice unless you list it |
| `statusCodes` | `408`, `425`, `429`, `500`, `502`, `503`, `504` | Response statuses that are retried. Network errors are always retried |
| `initialInterval` | `300` | Delay before the first retry (ms) |
| `maxInterval` | `10000` | Maximum delay (ms) |
| `backoffMultiplier` | `2` | Multiplier applied to the delay after each retry |
| `jitterRatio` | `0.2` | Random extra delay, as a fraction of each delay |
| `maxRetryAfter` | `60000` | A `Retry-After` header (seconds or HTTP date) replaces the delay. If it asks for longer than this (ms), the request isn't retried |
| `shouldRetry` | — | `({ attempt, error, method, url }) => boolean`, replacing the `methods` / `statusCodes` / network-error decision |
| `onRetry` | — | `({ attempt, delay, error }) => void`, called before each retry |

The defaults are also exported as `FETCH_RETRY_DEFAULTS`. Some rules always apply:

- Aborts, timeouts and JSON parse errors are never retried. A request whose body is a `ReadableStream` is never retried either, since the body can't be sent twice.
- Each attempt runs the interceptors again, so an auth interceptor can attach a fresh token. Progress callbacks report each attempt.
- `timeout` covers the whole call: every attempt and the waits between them. Aborting `signal` during a wait rejects with `HttpAbortError` immediately.
- An exception thrown by an interceptor isn't retried.
- When retries run out, the call rejects with the last error.

```typescript
await client.fetch({
  method: 'POST',
  url: '/api/payments',
  body: payment,
  headers: { 'Idempotency-Key': key }, // the server deduplicates, so retrying a POST is safe here
  retry: {
    methods: ['POST'],
    maxRetries: 3,
    onRetry: ({ attempt, delay, error }) => console.warn(`Retry ${attempt} in ${delay} ms after ${error.statusCode}`),
  },
});
```

## Monitoring Retries

`onRetry` is called each time a reconnect is scheduled, and `onOpen` each time a connection opens:

```typescript
client.sse({
  method: 'GET',
  url: '/api/events',
  signal: controller.signal,
  autoReconnect: true,
  retryPolicy: {
    maxRetries: 10,
    initialInterval: 1000,
    maxInterval: 30000,
    backoffMultiplier: 2,
    jitterRatio: 0.5
  },
  onRetry: ({ attempt, delay, error }) => {
    console.log(`Retry attempt ${attempt} in ${delay} ms`, error?.message ?? 'server closed the stream');
    if (attempt >= 5) showConnectionWarning('Connection unstable, retrying...');
  },
  onOpen: ({ reconnected }) => {
    if (reconnected) console.log('Reconnected');
  },
  onEvent: (event) => processEvent(event),
});
```

To stop reconnecting after some statuses (a `401` or `404` won't fix itself), use `retryOnStatus`:

```typescript
client.sse({
  method: 'GET',
  url: '/api/events',
  autoReconnect: true,
  retryOnStatus: (status) => status >= 500 || status === 429,
  onError: (error) => console.error(error), // the 401 is reported, then onComplete is called
});
```

## Best Practices

### Always Use Jitter

Jitter prevents the "thundering herd" problem where all clients retry at the same time:

```typescript
// Good - proportional jitter
retryPolicy: {
  jitterRatio: 0.5  // Spreads out retry attempts, also after long backoffs
}

// Avoid - no jitter
retryPolicy: {
  jitterRatio: 0    // All clients retry simultaneously
}
```

### Cap Maximum Interval

Prevent excessively long waits:

```typescript
retryPolicy: {
  maxRetries: 0,              // Unlimited
  maxInterval: 60000,         // Don't wait more than 1 minute
}
```

### Finite Retries for User-Initiated Actions

Don't make users wait forever:

```typescript
// User clicked a button - use a retry interceptor with finite attempts
const client = new HttpClient({
  globalInterceptors: [retryInterceptor]  // max 3 retries
});

try {
  await client.fetch({
    method: 'POST',
    url: '/api/action',
    body: actionData
  });
} catch (error) {
  showError('Action failed after multiple attempts');
}
```

### Unlimited Retries for Background Connections

Background SSE connections should keep reconnecting:

```typescript
client.sse({
  method: 'GET',
  url: '/api/live-updates',
  signal: controller.signal,
  autoReconnect: true,
  retryPolicy: {
    maxRetries: 0,            // Keep trying forever
    initialInterval: 2000,
    maxInterval: 60000
  },
  onEvent: (event) => updateDashboard(event)
});
```

## Next Steps

- Learn about [Server-Sent Events](/fetchquack/features/sse) that use retry policies
- Explore [Interceptors](/fetchquack/core/interceptors) for custom retry logic
- Check out [Error Handling](/fetchquack/core/requests-responses#error-handling) guide
