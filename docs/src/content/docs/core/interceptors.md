---
title: Interceptors
description: Powerful middleware system for request and response handling
---

Interceptors are a middleware system that lets you modify requests and responses globally or per-request. They're useful for authentication, logging, error handling, retries, and more.

## How Interceptors Work

Interceptors wrap around the HTTP request, allowing you to:

- Modify requests before they're sent
- Transform responses before they're returned
- Handle errors globally
- Add authentication headers
- Log requests and responses
- Implement retry logic
- Short-circuit requests (e.g., return cached responses without hitting the network)

## Basic Interceptor

Here's a simple interceptor that adds a custom header:

```typescript
import { HttpInterceptorFn } from 'fetchquack';

const customHeaderInterceptor: HttpInterceptorFn = async (context, next) => {
  // Modify the request before it's sent
  context.headers['X-Custom-Header'] = 'MyValue';
  
  // Call next() to continue to the next interceptor or the actual request
  const response = await next(context);
  
  // Optionally inspect or modify the response
  return response;
};
```

## Built-in Interceptors

fetchquack includes several ready-to-use interceptors.

### Authentication Interceptor

Automatically adds authentication tokens to requests:

```typescript
import { authInterceptor } from 'fetchquack/interceptors/auth';

const client = new HttpClient({
  globalInterceptors: [
    authInterceptor({
      getToken: () => localStorage.getItem('authToken'),
      headerName: 'Authorization',  // default
      tokenPrefix: 'Bearer '        // default
    })
  ]
});
```

**Options:**

| Option | Type | Default | Description |
|--------|------|---------|-------------|
| `getToken` | `() => string \| null \| Promise<string \| null>` | *Required* | Function to retrieve the auth token. Return `null` to skip adding the header. |
| `headerName` | `string` | `'Authorization'` | Name of the auth header. It replaces a header with the same name in any casing (e.g. `authorization`). |
| `tokenPrefix` | `string` | `'Bearer '` | Prefix before the token. Set to `''` for API keys. |
| `shouldSkipAuth` | `(context: HttpInterceptorContext) => boolean` | `() => false` | Return `true` to skip auth for certain requests |
| `allowedOrigins` | `(string \| RegExp)[]` | *not set* | Origins allowed to receive the token. Relative and same-origin URLs are always allowed. **Recommended.** |

:::caution
Without `allowedOrigins`, the token is added to **every** request, including requests to third-party origins (analytics, CDNs, other APIs).
Set `allowedOrigins` to the origins of your APIs: `authInterceptor({ getToken, allowedOrigins: ['https://api.example.com'] })`.
In v2 the default becomes same-origin only.
:::

**Examples:**

```typescript
// API Key authentication (no prefix)
authInterceptor({
  getToken: () => process.env.API_KEY,
  headerName: 'X-API-Key',
  tokenPrefix: ''
})

// Async token with refresh
authInterceptor({
  getToken: async () => {
    const token = getStoredToken();
    if (isExpired(token)) {
      return await refreshToken();
    }
    return token;
  }
})

// Skip auth for public endpoints
authInterceptor({
  getToken: () => getToken(),
  shouldSkipAuth: (ctx) => ctx.url.startsWith('/public/')
})
```

### Logging Interceptor

Logs all requests and responses for debugging:

```typescript
import { loggingInterceptor } from 'fetchquack/interceptors/logging';

const client = new HttpClient({
  globalInterceptors: [
    loggingInterceptor({
      prefix: '[API]',
      secretHeaders: ['Authorization', 'X-API-Key'],
      sanitizeBody: true,
      shouldSkipLogging: (ctx) => ctx.url.includes('/health')
    })
  ]
});

// Console output:
// [API] [1f2e3d4c] [REQ] { method: 'GET', url: '/api/users', headers: {...} }
// [API] [1f2e3d4c] [RES] { status: 200, duration: '45ms' }
```

The response is returned to your code right away. For `fetch()` requests, the `[RES]` line is logged once the response body has arrived
(it reads a clone). Streaming and SSE bodies are never read (logged as `'<stream>'`).

**Options:**

| Option | Type | Default | Description |
|--------|------|---------|-------------|
| `prefix` | `string` | `'[HTTP]'` | Prefix for log messages |
| `secretHeaders` | `string[]` | `['Authorization', 'Proxy-Authorization', 'Cookie', 'Set-Cookie', 'X-API-Key', 'X-XSRF-TOKEN', 'X-CSRF-Token']` | Request **and response** headers to mask as `'<secret>'` in logs (case-insensitive). Replaces the default list. |
| `sanitizeBody` | `boolean` | `false` | Hide request/response bodies in logs |
| `redactUrl` | `(url: string) => string` | — | Transform the logged URL, e.g. `(url) => url.replace(/token=[^&]+/, 'token=<secret>')` |
| `redactBody` | `(body: unknown, direction: 'request' \| 'response') => unknown` | — | Transform logged bodies, e.g. mask password fields (must not mutate its input) |
| `colors` | `boolean \| 'auto'` | `'auto'` | ANSI colors for request IDs. `'auto'`: only when stdout is a terminal, never in browsers; `NO_COLOR` disables and `FORCE_COLOR` enables them |
| `colorPalette` | `string[]` | `DEFAULT_COLOR_PALETTE` | ANSI escape codes cycled through for request IDs, e.g. `['\x1b[36m', '\x1b[35m']` |
| `maxBodyLogLength` | `number` | `10000` | Longer bodies are truncated in logs (after `redactBody`) |
| `colorizeRequestId` | `boolean` | — | **Deprecated**, use `colors`. Used only when `colors` isn't set; removed in 2.0 |
| `shouldSkipLogging` | `(ctx: HttpInterceptorContext) => boolean` | `() => false` | Return `true` to skip logging for certain requests |

### Header Interceptor

Adds custom headers to requests:

```typescript
import { headerInterceptor } from 'fetchquack/interceptors/header';

const client = new HttpClient({
  globalInterceptors: [
    headerInterceptor({
      headers: {
        'X-API-Version': '2.0',
        'X-Client-Type': 'web',
        'Accept-Language': 'en-US'
      }
    })
  ]
});
```

**Options:**

| Option | Type | Default | Description |
|--------|------|---------|-------------|
| `headers` | `Record<string, string>` | *Required* | Headers to add to every request. Each one replaces a header with the same name in any casing. |
| `shouldAddHeaders` | `(context: HttpInterceptorContext) => boolean` | `() => true` | Return `false` to skip adding headers for certain requests |

**Example with conditional headers:**

```typescript
headerInterceptor({
  headers: { 'X-Internal': 'true' },
  shouldAddHeaders: (ctx) => ctx.url.startsWith('/internal/')
})
```

### Refresh Token Interceptor

Refreshes expired credentials when a request gets a `401`, then sends the request again:

```typescript
import { authInterceptor } from 'fetchquack/interceptors/auth';
import { refreshTokenInterceptor } from 'fetchquack/interceptors/refresh-token';

const authClient = new HttpClient(); // makes the refresh call, without the refresh interceptor

const client = new HttpClient({
  globalInterceptors: [
    refreshTokenInterceptor({
      refresh: async () => {
        const { accessToken } = await authClient.fetch({ method: 'POST', url: '/api/auth/refresh', credentials: 'include' });
        tokenStore.set(accessToken);
      },
    }),
    authInterceptor({ getToken: () => tokenStore.get() }), // after it: the retry gets the new token
  ],
});
```

**Options:**

| Option | Type | Default | Description |
|--------|------|---------|-------------|
| `refresh` | `() => Promise<unknown>` | *Required* | Refreshes the credentials (e.g. stores a new token where `getToken` reads it) |
| `shouldRefresh` | `(response: HttpInterceptorResponse, context: HttpInterceptorContext) => boolean` | `status === 401` | Which responses need a refresh |
| `allowedOrigins` | `(string \| RegExp)[]` | `[]` | Other origins whose responses can trigger a refresh, besides same-origin and relative URLs |

- Concurrent requests that get a `401` share one `refresh()` call. A request that was sent before a refresh finished is retried without refreshing again.
- Each request is retried at most once. If the retry fails too, or `refresh()` rejects, the `401` is returned and `fetch()` rejects with `HttpError(401)`.
- Put it **before** `authInterceptor`: the retry goes through the interceptors after it again, so `authInterceptor` adds the new token.
- Make the refresh call with a client that doesn't use this interceptor, or exclude its URL in `shouldRefresh`. A refresh request that waits for itself would never finish.
- It works for `fetch()`, `fetchStream()` and each `sse()` connection attempt. Requests with a `ReadableStream` body aren't retried.
- On servers (Node.js, Bun, Deno) there is no page origin: list your API in `allowedOrigins`.

### Request ID Interceptor

Adds a unique ID header to each request, so you can follow it through server logs and traces:

```typescript
import { requestIdInterceptor } from 'fetchquack/interceptors/request-id';

const client = new HttpClient({
  globalInterceptors: [
    requestIdInterceptor({ allowedOrigins: ['https://api.example.com'] })
  ]
});
// X-Request-Id: 3b241101-e2bb-4255-8caf-4136c566a962
```

**Options:**

| Option | Type | Default | Description |
|--------|------|---------|-------------|
| `headerName` | `string` | `'X-Request-Id'` | Header that carries the ID |
| `generateId` | `(context: HttpInterceptorContext) => string` | Random UUID v4 | Generates an ID |
| `allowedOrigins` | `(string \| RegExp)[]` | `[]` | Other origins that get the header, besides same-origin and relative URLs |

- A request that already has the header, in any casing, keeps its value.
- The ID is stored in `ctx.metadata.requestId` for the interceptors that run after this one.
- Each attempt of a retried `fetch()` and each SSE reconnection gets its own ID.
- A custom header makes browsers send a CORS preflight, which a third-party API may reject. That's why only same-origin and relative URLs
  get the header unless you list other origins. On servers (Node.js, Bun, Deno) there is no page origin: list your services, or use `[/.*/]` for every URL.

### CSRF Interceptor

Automatically handles CSRF tokens (browser only):

```typescript
import { csrfInterceptor } from 'fetchquack/interceptors/csrf';

const client = new HttpClient({
  globalInterceptors: [
    csrfInterceptor({
      cookieName: 'XSRF-TOKEN',     // default
      headerName: 'X-XSRF-TOKEN',   // default
      protectedMethods: ['POST', 'PUT', 'PATCH', 'DELETE']  // default
    })
  ]
});
```

**Options:**

| Option | Type | Default | Description |
|--------|------|---------|-------------|
| `cookieName` | `string` | `'XSRF-TOKEN'` | Cookie name containing the CSRF token |
| `headerName` | `string` | `'X-XSRF-TOKEN'` | Header name to send the token in. If the request already has this header (in any casing), it's left unchanged. |
| `protectedMethods` | `string[]` | `['POST', 'PUT', 'PATCH', 'DELETE']` | HTTP methods that require CSRF protection |
| `allowedOrigins` | `(string \| RegExp)[]` | `[]` | Other origins that may receive the token (exact origin or RegExp tested against the origin) |

The token is only added to **same-origin and relative URLs**, plus any origin in `allowedOrigins`, so it never leaks to third-party APIs (the same rule Angular's XSRF support uses).
If your API lives on another origin, list it:

```typescript
csrfInterceptor({ allowedOrigins: ['https://api.example.com'] })
```

**Example for Django:**

```typescript
csrfInterceptor({
  cookieName: 'csrftoken',
  headerName: 'X-CSRFToken'
})
```

## Custom Interceptors

### Timing Interceptor

Measure request duration:

```typescript
import { HttpInterceptorFn } from 'fetchquack';

const timingInterceptor: HttpInterceptorFn = async (context, next) => {
  const start = performance.now();
  
  try {
    const response = await next(context);
    const duration = performance.now() - start;
    console.log(`${context.method} ${context.url} - ${duration.toFixed(2)}ms`);
    return response;
  } catch (error) {
    const duration = performance.now() - start;
    console.error(`${context.method} ${context.url} - FAILED after ${duration.toFixed(2)}ms`);
    throw error;
  }
};
```

### Retries

For retries, use the built-in [`retry` option](/fetchquack/features/retry#retrying-regular-requests) of `fetch()` rather than an interceptor.
It runs the interceptors again on every attempt, so the other interceptors (auth, request ID, logging) see each attempt.

A custom interceptor can still retry in special cases. `next()` resolves every HTTP response, including 4xx and 5xx, so check
`response.status` instead of catching an error:

```typescript
const retryOnceOn503: HttpInterceptorFn = async (context, next) => {
  const response = await next(context);
  if (response.status !== 503) return response;

  await response.response.body?.cancel(); // release the failed response
  await new Promise((resolve) => setTimeout(resolve, 1000));
  return next(context);
};
```

### Error Responses

`next()` resolves 4xx and 5xx responses: the `HttpError` is created after the interceptor chain. To react to an error status, check `response.status`.
Network failures are thrown by `next()`:

```typescript
const sessionExpired: HttpInterceptorFn = async (context, next) => {
  const response = await next(context); // throws HttpError (statusCode 0) on network errors
  if (response.status === 401) {
    redirectToLogin();
  }
  return response; // fetch() still rejects with HttpError(401)
};
```

To turn every failure into your own error type, wrap the `fetch()` call instead: the errors it rejects with include the ones created after the chain.

### Cache Interceptor

Implement simple response caching:

```typescript
const cache = new Map<string, { response: HttpInterceptorResponse; timestamp: number }>();
const CACHE_TTL = 5 * 60 * 1000; // 5 minutes

const cacheInterceptor: HttpInterceptorFn = async (context, next) => {
  // Only cache GET requests
  if (context.method !== 'GET') {
    return next(context);
  }
  
  const cacheKey = context.url;
  const cached = cache.get(cacheKey);
  
  if (cached && Date.now() - cached.timestamp < CACHE_TTL) {
    console.log('Cache hit for', cacheKey);
    return cached.response;
  }
  
  const response = await next(context);
  cache.set(cacheKey, { response, timestamp: Date.now() });
  
  return response;
};
```

## Interceptor Context

Interceptors receive a context object with request information:

```typescript
interface HttpInterceptorContext {
  method: string;                          // HTTP method (uppercased)
  url: string;                             // Request URL
  body?: string | object | null;           // Request body
  headers: Record<string, string>;         // HTTP headers (mutable)
  fetchOptions?: HttpFetchOptions;         // Native fetch options set on the request (credentials, redirect, ...), mutable
  readonly kind?: HttpRequestKind;         // 'fetch' | 'stream' | 'sse' (always set by fetchquack)
  metadata?: Record<string, any>;          // Custom metadata for passing data between interceptors
}
```

Header names are case-insensitive in HTTP, but `headers` is a plain object, so `'Content-Type'` and `'content-type'` are two different keys.
If both are set, the header is sent twice (joined as `a, b`). fetchquack and the built-in interceptors look headers up ignoring case;
do the same in your own interceptors when you check or replace a header.

`kind` tells which call the request comes from: `'fetch'` for `fetch()`, `'stream'` for `fetchStream()` / `streamIterable()` and
`'sse'` for `sse()` / `sseIterable()`. fetchquack always sets it (it is optional in the type only so contexts built by hand, e.g. in tests, stay valid):

```typescript
const timingInterceptor: HttpInterceptorFn = async (ctx, next) => {
  if (ctx.kind !== 'fetch') return next(ctx); // don't time long-lived streams
  const start = Date.now();
  const response = await next(ctx);
  console.log(`${ctx.method} ${ctx.url}: ${Date.now() - start} ms`);
  return response;
};
```

:::caution[Deprecated]
fetchquack also sets `metadata.streaming === true` (`fetchStream()` and `sse()`) and `metadata.sse === true` (`sse()`).
Use `ctx.kind` instead: `ctx.kind !== 'fetch'` and `ctx.kind === 'sse'`. These flags are no longer set in 2.0.
:::

### Request metadata

Set `metadata` on a request to pass data to the interceptors, e.g. to skip one for a single request. It is copied into `ctx.metadata`
before the chain runs, never sent over the network, and ignored by fetchquack itself. It works the same in `fetch()`, `fetchStream()`,
`sse()`, the iterables and `NgxHttpClient`:

```typescript
const authInterceptor: HttpInterceptorFn = (ctx, next) => {
  if (!ctx.metadata?.skipAuth) ctx.headers.Authorization = `Bearer ${getToken()}`;
  return next(ctx);
};

await client.fetch({ method: 'GET', url: '/public/status', metadata: { skipAuth: true } });
```

Each attempt starts from a fresh shallow copy (every `retry` attempt of `fetch()`, every `sse()` reconnection), so what an interceptor
writes to `ctx.metadata` doesn't change the request or carry over to the next attempt. The library's own keys (`streaming`, `sse`) take precedence.

Interceptors can also use `metadata` to pass data to the interceptors after them:

```typescript
const addRequestIdInterceptor: HttpInterceptorFn = async (context, next) => {
  context.metadata = context.metadata || {};
  context.metadata.requestId = crypto.randomUUID();
  context.headers['X-Request-ID'] = context.metadata.requestId;
  return next(context);
};
```

## Global vs Request-Level Interceptors

### Global Interceptors

Applied to all requests made with a client:

```typescript
const client = new HttpClient({
  globalInterceptors: [
    authInterceptor({ getToken: () => getToken() }),
    loggingInterceptor()
  ]
});
```

### Request-Level Interceptors

Applied to specific requests only:

```typescript
await client.fetch({
  method: 'GET',
  url: '/api/special',
  interceptors: [
    specialAuthInterceptor,
    cacheInterceptor
  ]
});
```

### Combining Both

Request-level interceptors run after global interceptors:

```typescript
const client = new HttpClient({
  globalInterceptors: [loggingInterceptor()]  // Runs first
});

await client.fetch({
  method: 'GET',
  url: '/api/data',
  interceptors: [cacheInterceptor]  // Runs second
});

// Execution order:
// 1. loggingInterceptor (pre-request)
// 2. cacheInterceptor (pre-request) → actual HTTP request
// 3. cacheInterceptor (post-response)
// 4. loggingInterceptor (post-response)
```

## Execution Order

Interceptors execute in order, wrapping each other like layers of an onion:

```typescript
const client = new HttpClient({
  globalInterceptors: [
    loggingInterceptor(),    // 1st: logs request → last to process response
    authInterceptor(...),    // 2nd: adds auth header
    headerInterceptor(...)   // 3rd: adds headers → actual HTTP request
  ]
});
```

1. Request passes through each interceptor in order
2. The actual HTTP request is made
3. Response comes back through each interceptor in reverse order

An interceptor can call `next()` more than once, for example to retry. Each call goes through the interceptors after it again,
so a retried request gets fresh headers from them.

## Angular Integration

In Angular, interceptors can use dependency injection thanks to `provideNgxHttpClient()`:

```typescript
import { inject } from '@angular/core';
import { HttpInterceptorFn } from 'fetchquack';

const angularAuthInterceptor: HttpInterceptorFn = async (context, next) => {
  // inject() works here because provideNgxHttpClient wraps interceptors
  // in Angular's injection context
  const authService = inject(AuthService);
  const token = await authService.getToken();
  
  if (token) {
    context.headers['Authorization'] = `Bearer ${token}`;
  }
  
  return next(context);
};

// In app.config.ts
import { provideNgxHttpClient } from 'fetchquack/ngx';

export const appConfig: ApplicationConfig = {
  providers: [
    provideNgxHttpClient({
      globalInterceptors: [angularAuthInterceptor]
    })
  ]
};
```

## Best Practices

### Keep Interceptors Focused

Each interceptor should have a single responsibility:

```typescript
// Good - focused interceptors
const client = new HttpClient({
  globalInterceptors: [
    authInterceptor({ ... }),
    loggingInterceptor(),
    retryInterceptor
  ]
});

// Avoid - one interceptor doing too much
const megaInterceptor = async (context, next) => {
  // adds auth, logs, retries, caches, etc.
};
```

### Order Matters

Place interceptors in logical order:

```typescript
const client = new HttpClient({
  globalInterceptors: [
    loggingInterceptor(),     // Log everything first
    authInterceptor(...),     // Add auth before other modifications
    headerInterceptor(...),   // Add other headers
    retryInterceptor          // Retry should wrap the actual request
  ]
});
```

### Handle Errors Gracefully

`next()` throws for network errors and aborts, and resolves every HTTP response (check `response.ok` for 4xx/5xx):

```typescript
const safeInterceptor: HttpInterceptorFn = async (context, next) => {
  try {
    context.headers['X-Custom'] = 'value';
    const response = await next(context);
    if (!response.ok) console.warn(`HTTP ${response.status} from ${context.url}`);
    return response;
  } catch (error) {
    console.error('Request failed:', error); // network error or abort
    throw error; // Always re-throw unless you're intentionally handling the error
  }
};
```

## Next Steps

- Explore [Streaming](/fetchquack/features/streaming) capabilities
- Learn about [Progress Tracking](/fetchquack/features/progress)
- Discover [Server-Sent Events](/fetchquack/features/sse) support
