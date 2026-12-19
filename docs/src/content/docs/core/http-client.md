---
title: HTTP Client
description: Learn about the HttpClient class and its configuration options
---

The `HttpClient` class is the core of fetchquack. It provides methods for making HTTP requests, streaming responses, and handling Server-Sent Events.

## Creating a Client

### Basic Usage

```typescript
import { HttpClient } from 'fetchquack';

const client = new HttpClient();
```

### FetchquackClient alias

`FetchquackClient` is the same class as `HttpClient` (and `FetchquackClientOptions` the same as `HttpClientOptions`).
Use it when another `HttpClient` is in scope, such as Angular's:

```typescript
import { HttpClient } from '@angular/common/http';
import { FetchquackClient } from 'fetchquack';

const client = new FetchquackClient({ baseUrl: '/api' });
```

### With Global Interceptors

```typescript
import { HttpClient } from 'fetchquack';
import { authInterceptor } from 'fetchquack/interceptors/auth';
import { loggingInterceptor } from 'fetchquack/interceptors/logging';

const client = new HttpClient({
  globalInterceptors: [
    authInterceptor({ getToken: () => localStorage.getItem('token') }),
    loggingInterceptor()
  ]
});
```

## Configuration Options

The `HttpClient` constructor accepts an optional configuration object:

### HttpClientOptions

| Property | Type | Default | Description |
|----------|------|---------|-------------|
| `globalInterceptors` | `HttpInterceptorFn[]` | `[]` | Array of interceptors applied to all requests made with this client |
| `baseUrl` | `string` | — | Prepended to relative request URLs. Absolute URLs (`https://…`, `//host/…`) ignore it. Exactly one `/` joins both parts. |
| `retry` | `HttpRetry` | — | Default [`retry`](/fetchquack/features/retry#retrying-regular-requests) for `fetch()` requests that don't set their own |
| `transport` | `HttpTransport` | native `fetch` | Sends the requests instead of the native `fetch` (see [Custom Transport](#custom-transport)) |

```typescript
const api = new HttpClient({ baseUrl: 'https://api.example.com/v1' });

await api.fetch({ method: 'GET', url: '/users', query: { page: 2 } });
// GET https://api.example.com/v1/users?page=2
```

### Custom Transport

`transport` replaces the last step of every request: the native `fetch` call at the end of the interceptor chain.
Everything else works as usual: interceptors, `timeout`, `retry`, the status check, body parsing, streaming and SSE parsing and reconnection.
Use it to answer requests in unit tests, or to send them through another `fetch` implementation.

```typescript
import { HttpClient, type HttpTransport } from 'fetchquack';

const transport: HttpTransport = async (context, signal) => {
  // context: the final request (after every interceptor); context.body is not serialized
  return Response.json({ id: 1, url: context.url });
};

const client = new HttpClient({ transport });
await client.fetch({ method: 'GET', url: '/api/users/1' }); // { id: 1, url: '/api/users/1' }
```

The transport receives the request context and an `AbortSignal`, and resolves a native `Response`:
- Resolve every HTTP response, including non-2xx ones: the library turns those into `HttpError` as usual.
  Reject only for network-level failures. Those become `HttpError` with `statusCode` 0, and `retry` treats them as network errors.
- `signal` aborts when the request is cancelled or times out. The library rejects right away (`HttpAbortError` / `HttpTimeoutError`) even if the
  transport ignores it, but honor it to stop pending work.
- For `fetchStream()` and `sse()`, return a `Response` whose body is a `ReadableStream` (or a string). `context.kind` tells the request kinds apart.
- `onUploadProgress` and `onDownloadProgress` are not called for requests sent through a custom transport.

## Methods

The `HttpClient` provides three main methods:

### fetch()

Makes a standard HTTP request and returns a Promise with the response data.

```typescript
// JSON response (default)
const data = await client.fetch<User>({
  method: 'GET',
  url: '/api/users/1'
});

// Text response
const html = await client.fetch({
  method: 'GET',
  url: '/page.html',
  responseType: 'text'
});

// Binary response
const bytes = await client.fetch({
  method: 'GET',
  url: '/image.png',
  responseType: 'bytes'
});
```

[Learn more about requests and responses](/fetchquack/core/requests-responses)

#### Status, headers and the native Response

`observe` picks what `fetch()` resolves. Everything else (interceptors, `timeout`, `retry`, progress, errors) works the same in every mode:

```typescript
// 'response': the body with the status and headers → HttpResponse<T>
const { data, status, headers } = await client.fetch<User[]>({ method: 'GET', url: '/api/users', observe: 'response' });
const total = Number(headers.get('X-Total-Count'));

// 'raw': the native Response with its body unread
const response = await client.fetch({ method: 'GET', url: '/report.pdf', observe: 'raw' });
const pdf = await response.blob();
```

`'body'` (resolve only the body) is the default. [Learn more](/fetchquack/core/requests-responses#status-headers-and-the-native-response)

Non-2xx responses reject with `HttpError` in every mode. Set `throwHttpErrors: false` to resolve them like 2xx ones instead
([Learn more](/fetchquack/core/requests-responses#resolving-http-errors-instead-of-throwing)):

```typescript
const res = await client.fetch({ method: 'GET', url: '/api/users/999', observe: 'response', throwHttpErrors: false });
if (res.status === 404) showNotFound();
```

### fetchStream()

Streams response data chunk by chunk through callbacks. Returns a handle (not a Promise): `close()` cancels the stream and `done` resolves once it has ended. An `AbortController` signal works too.

```typescript
const controller = new AbortController();

client.fetchStream({
  method: 'GET',
  url: '/api/large-file',
  signal: controller.signal,
  decodeToString: true,
  onData: (chunk) => console.log('Received:', chunk),
  onError: (error) => console.error('Error:', error),
  onComplete: () => console.log('Stream complete')
});

// Cancel the stream
// controller.abort();
```

[Learn more about streaming](/fetchquack/features/streaming)

### sse()

Connects to a Server-Sent Events endpoint with automatic event parsing and reconnection support. Returns a handle (not a Promise): `close()` closes the connection without reconnecting and `done` resolves once it has ended for good. An `AbortController` signal works too.

```typescript
const controller = new AbortController();

client.sse({
  method: 'GET',
  url: '/api/events',
  signal: controller.signal,
  autoReconnect: true,
  onEvent: (event) => console.log('Event:', event.data),
  onError: (error) => console.error('Error:', error),
  onComplete: () => console.log('Connection closed')
});

// Close the connection
// controller.abort();
```

[Learn more about Server-Sent Events](/fetchquack/features/sse)

### streamIterable() and sseIterable()

Async-iterator versions of `fetchStream()` and `sse()`. They take the same requests without the callbacks:

```typescript
for await (const chunk of client.streamIterable({ method: 'GET', url: '/api/logs', decodeToString: true })) {
  console.log(chunk);
}

for await (const event of client.sseIterable({ method: 'GET', url: '/api/events' })) {
  console.log(event.data);
}
```

`break` closes the stream, and an error that ends it is thrown by the loop. See [Streaming](/fetchquack/features/streaming#async-iteration) and [SSE](/fetchquack/features/sse#async-iteration).

## Multiple Clients

You can create multiple client instances with different configurations:

```typescript
import { authInterceptor } from 'fetchquack/interceptors/auth';
import { loggingInterceptor } from 'fetchquack/interceptors/logging';
import { headerInterceptor } from 'fetchquack/interceptors/header';

// Public API client
const publicClient = new HttpClient();

// Authenticated API client
const authClient = new HttpClient({
  globalInterceptors: [authInterceptor({ getToken: () => getAuthToken() })]
});

// Admin API client with additional interceptors
const adminClient = new HttpClient({
  globalInterceptors: [
    authInterceptor({ getToken: () => getAdminToken() }),
    loggingInterceptor({ prefix: '[ADMIN]' }),
    headerInterceptor({ headers: { 'X-Admin': 'true' } })
  ]
});
```

## TypeScript Support

The client is fully typed and provides excellent IntelliSense support:

```typescript
interface User {
  id: number;
  name: string;
  email: string;
}

// Response data is typed as User
const user = await client.fetch<User>({
  method: 'GET',
  url: '/api/users/1'
});

// TypeScript knows user has id, name, and email properties
console.log(user.name);
```

## Platform Compatibility

The `HttpClient` works seamlessly across all platforms:

- **Browser** - Uses native Fetch API and XMLHttpRequest for progress tracking
- **Node.js** - Node.js 22+
- **Bun** - Full support with Bun's optimized runtime
- **Deno** - Works with Deno's secure runtime

No platform-specific code needed -- one client works everywhere.

## Next Steps

- Learn about [Request and Response handling](/fetchquack/core/requests-responses)
- Discover how to use [Interceptors](/fetchquack/core/interceptors)
- Explore advanced [Streaming](/fetchquack/features/streaming) techniques
