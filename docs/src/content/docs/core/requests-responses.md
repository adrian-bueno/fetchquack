---
title: Requests & Responses
description: Understanding HTTP requests and responses in fetchquack
---

Learn how to make different types of HTTP requests and handle their responses.

## Making Requests

### HTTP Methods

fetchquack supports all standard HTTP methods:

```typescript
// GET request
await client.fetch({ method: 'GET', url: '/api/users' });

// POST request
await client.fetch({ method: 'POST', url: '/api/users', body: { name: 'John' } });

// PUT request
await client.fetch({ method: 'PUT', url: '/api/users/1', body: { name: 'Jane' } });

// PATCH request
await client.fetch({ method: 'PATCH', url: '/api/users/1', body: { email: 'new@email.com' } });

// DELETE request
await client.fetch({ method: 'DELETE', url: '/api/users/1' });

// HEAD request
await client.fetch({ method: 'HEAD', url: '/api/health', responseType: 'text' });

// OPTIONS request
await client.fetch({ method: 'OPTIONS', url: '/api/users', responseType: 'text' });
```

### Base URL and Query Parameters

Set `baseUrl` on the client to use relative URLs, and `query` on a request to add query parameters.
Values are percent-encoded, `null`/`undefined` values are skipped, and arrays repeat the key:

```typescript
const client = new HttpClient({ baseUrl: 'https://api.example.com/v1' });

const results = await client.fetch({
  method: 'GET',
  url: '/search',
  query: { q: 'duck & quack', page: 2, tag: ['a', 'b'], draft: undefined },
});
// GET https://api.example.com/v1/search?q=duck+%26+quack&page=2&tag=a&tag=b
```

Query parameters are appended to any query string already in `url`. Interceptors receive the resolved URL.
Both options work for `fetch()`, `fetchStream()` and `sse()`.

### Fetch Options

Native `fetch` options are passed through: `credentials`, `mode`, `cache`, `redirect`, `keepalive`, `priority`, `referrer`, `referrerPolicy` and `integrity`.
They work with `fetch()`, `fetchStream()` and `sse()`:

```typescript
// Send cookies to another origin (the server must allow credentials in CORS)
await client.fetch({ method: 'GET', url: 'https://api.example.com/me', credentials: 'include' });

// Fail instead of following redirects
await client.fetch({ method: 'GET', url: '/api/data', redirect: 'error' });

// Let an analytics request finish after the page closes
client.fetch({ method: 'POST', url: '/analytics', body: event, keepalive: true });
```

Interceptors see the options in `ctx.fetchOptions` and can change them. In browsers, requests with progress callbacks use `XMLHttpRequest`,
which only supports `credentials: 'include'`; the other options are ignored there.

### Request Body

#### JSON Body (Automatic)

Object bodies are automatically serialized to JSON. The `Content-Type` header is auto-set to `application/json` if not provided:

```typescript
// Content-Type: application/json is set automatically
await client.fetch({
  method: 'POST',
  url: '/api/users',
  body: {
    name: 'John Doe',
    email: 'john@example.com',
    age: 30
  }
});
```

#### Text Body

String bodies get `Content-Type: text/plain` automatically if not set:

```typescript
await client.fetch({
  method: 'POST',
  url: '/api/log',
  body: 'Plain text log message'
});
```

#### Form Data

```typescript
const formData = new FormData();
formData.append('file', fileInput.files[0]);
formData.append('description', 'My file');

await client.fetch({
  method: 'POST',
  url: '/api/upload',
  body: formData
  // Don't set Content-Type - browser sets it automatically with the boundary
});
```

#### Binary Data

```typescript
const fileBuffer = await file.arrayBuffer();

await client.fetch({
  method: 'POST',
  url: '/api/upload',
  body: fileBuffer,
  headers: {
    'Content-Type': 'application/octet-stream'
  }
});
```

### Request Headers

```typescript
await client.fetch({
  method: 'GET',
  url: '/api/data',
  headers: {
    'Authorization': 'Bearer token123',
    'Accept': 'application/json',
    'X-Custom-Header': 'value'
  }
});
```

`headers` accepts every form native `fetch` does (`HttpHeadersInit`): a plain object, a `Headers` instance or `[name, value]` pairs.
Interceptors always see them as a plain object (`ctx.headers`):

```typescript
const headers = new Headers({ Authorization: 'Bearer token123' });
await client.fetch({ method: 'GET', url: '/api/data', headers });

await client.fetch({ method: 'GET', url: '/api/data', headers: [['Accept', 'application/json']] });
```

Names keep their casing, except from a `Headers` instance (which stores them in lowercase). Repeated names in a list are joined with `, `.

## Handling Responses

### JSON Response (Default)

By default, responses are parsed as JSON:

```typescript
interface User {
  id: number;
  name: string;
  email: string;
}

const user = await client.fetch<User>({
  method: 'GET',
  url: '/api/users/1'
});

console.log(user.name); // TypeScript knows about the name property
```

#### Empty bodies

An empty body (`204 No Content`, `Content-Length: 0`) isn't valid JSON, so by default `fetch()` rejects with `HttpJsonParseError`.
Set `emptyBody: 'undefined'` to get `undefined` instead:

```typescript
const result = await client.fetch<Item>({
  method: 'DELETE',
  url: '/api/items/1',
  emptyBody: 'undefined', // Promise<Item | undefined>
});
```

In 2.0, `'undefined'` becomes the default.

### Response types

`responseType` picks how the body is read. The default is `'json'`.

| `responseType` | Result |
|---|---|
| `'json'` (default) | Parsed JSON, typed as `T` |
| `'text'` | The body as a `string` |
| `'bytes'` | The body as a `Uint8Array` |

:::note[Deprecated: `parseJson` and `decodeToString`]
Before 1.2, `fetch()` used two flags: `parseJson: false` for text and `decodeToString: false` for bytes. They still work, but are deprecated
and removed from `fetch()` in 2.0. Replace `parseJson: false` with `responseType: 'text'` and `decodeToString: false` with `responseType: 'bytes'`.
When `responseType` is set, the flags are ignored. `fetchStream()` keeps `decodeToString` and `sse()` keeps `parseJson`.
:::

### Text Response

Get raw text instead of parsed JSON:

```typescript
const html = await client.fetch({
  method: 'GET',
  url: '/api/template',
  responseType: 'text'
});

console.log(html); // Raw HTML string
```

### Binary Response

Get binary data as `Uint8Array`:

```typescript
const imageBytes = await client.fetch({
  method: 'GET',
  url: '/api/images/photo.png',
  responseType: 'bytes'
});

// Create a blob and object URL
const blob = new Blob([imageBytes], { type: 'image/png' });
const url = URL.createObjectURL(blob);
imageElement.src = url;
```

### Status, Headers and the Native Response

By default `fetch()` resolves only the body (`observe: 'body'`). The `observe` option changes that:

| `observe` | Resolves |
|---|---|
| `'body'` (default) | The body, read as `responseType` |
| `'response'` | `HttpResponse<T>`: `{ data, status, statusText, headers, url }` |
| `'raw'` | The native `Response`, with its body unread |

Use `'response'` when you also need the status or the response headers (pagination totals, `Location`, `ETag`…). `responseType` still applies:

```typescript
const { data, status, statusText, headers, url } = await client.fetch<User>({
  method: 'POST',
  url: '/api/users',
  body: { name: 'Ana' },
  observe: 'response',
});

console.log(status, headers.get('Location'), data.id);
```

`url` is the final URL after redirects when the runtime reports it, otherwise the requested URL.

Use `'raw'` to read the body yourself, with any `Response` method (`blob()`, `formData()`, `body` as a stream…):

```typescript
const response = await client.fetch({ method: 'GET', url: '/report.pdf', observe: 'raw' });
const pdf = await response.blob();
```

In every mode, interceptors run and non-2xx statuses reject with `HttpError`. With `'raw'`, `responseType` is ignored and `timeout`
covers the wait for the response headers (reading the body afterwards is up to you; `signal` can still cancel it).

## Request Options

### Full Request Configuration

```typescript
interface HttpRequest {
  method: string;                           // Required: HTTP method
  url: string;                              // Required: Request URL
  query?: HttpQueryParams;                  // Optional: Query parameters
  body?: any;                               // Optional: Request body
  headers?: HttpHeadersInit;                // Optional: object, Headers or [name, value][]
  responseType?: 'json' | 'text' | 'bytes'; // Default: 'json' - how the body is read
  observe?: 'body' | 'response' | 'raw';    // Default: 'body' - what fetch() resolves (see above)
  emptyBody?: 'error' | 'undefined';        // Default: 'error' - empty body with responseType 'json'
  throwHttpErrors?: boolean;                // Default: true - false resolves non-2xx responses instead of rejecting
  parseJson?: boolean;                      // Deprecated: use responseType: 'text'
  decodeToString?: boolean;                 // Deprecated: use responseType: 'bytes'
  signal?: AbortSignal;                     // Optional: Cancellation signal
  timeout?: number;                         // Optional: Timeout in ms (HttpTimeoutError)
  metadata?: Record<string, any>;           // Optional: data for the interceptors (never sent)
  retry?: boolean | number | HttpRetryOptions; // Optional: Retry failed attempts
  interceptors?: HttpInterceptorFn[];       // Optional: Request-specific interceptors
  onUploadProgress?: (progress: HttpProgressEvent) => void;    // Optional
  onDownloadProgress?: (progress: HttpProgressEvent) => void;  // Optional
}
```

### Cancellation

Use `AbortController` to cancel requests:

```typescript
const controller = new AbortController();

const requestPromise = client.fetch({
  method: 'GET',
  url: '/api/slow-endpoint',
  signal: controller.signal
});

// Cancel after 5 seconds
setTimeout(() => controller.abort(), 5000);

try {
  const data = await requestPromise;
} catch (error) {
  if (error instanceof HttpAbortError) {
    console.log('Request was cancelled');
  }
}
```

### Timeouts

Set `timeout` (milliseconds) to abort a request that takes too long. It rejects with `HttpTimeoutError` (an `HttpError` with `statusCode` 0):

```typescript
import { HttpTimeoutError } from 'fetchquack';

try {
  const report = await client.fetch({ method: 'GET', url: '/api/report', timeout: 5000 });
} catch (error) {
  if (error instanceof HttpTimeoutError) {
    console.log('The server took more than 5 seconds');
  }
}
```

- `fetch()`: the timeout covers the whole call, including interceptors and reading the response body.
- `fetchStream()` and `sse()`: it covers the wait for the response headers, so a long stream isn't cut off once it has started.
  The error goes to `onError`. For `sse()` it applies to every connection attempt, and a timed-out attempt is retried when `autoReconnect` is on.

`timeout` and `signal` can be combined. Aborting the signal still rejects with `HttpAbortError`.

### Retries

Set `retry` to retry failed attempts. By default only idempotent methods are retried, after a network error or a 408, 425, 429, 500, 502, 503 or 504 response:

```typescript
const report = await client.fetch({ method: 'GET', url: '/api/report', retry: 3, timeout: 10000 });
```

`timeout` covers every attempt and the waits between them. See [Retrying Regular Requests](/fetchquack/features/retry#retrying-regular-requests) for the options.

### Request-Specific Interceptors

Add interceptors to individual requests. These run after global interceptors:

```typescript
await client.fetch({
  method: 'GET',
  url: '/api/special',
  interceptors: [
    customAuthInterceptor,
    retryInterceptor
  ]
});
```

## Error Handling

### HttpError

Thrown when a request fails (non-2xx status) or a network error occurs:

```typescript
import { HttpError } from 'fetchquack';

try {
  await client.fetch({ method: 'GET', url: '/api/users/999' });
} catch (error) {
  if (error instanceof HttpError) {
    console.log('Status code:', error.statusCode);  // e.g., 404, 500
    console.log('Message:', error.message);          // Error description
    console.log('Request:', error.method, error.url); // Request that failed
    console.log('Response body:', error.responseBody); // Truncated to 500 chars
    console.log('Original error:', error.cause);     // Underlying Error, if any

    if (error.statusCode === 404) {
      console.log('User not found');
    } else if (error.statusCode >= 500) {
      console.log('Server error');
    } else if (error.statusCode === 0) {
      console.log('Network error or request aborted');
    }
  }
}
```

`error.error` is the deprecated name of `cause` and will be removed in 2.0.

### Resolving HTTP errors instead of throwing

Set `throwHttpErrors: false` to get 4xx/5xx responses back like 2xx ones, the way the native `fetch()` does.
Combine it with `observe: 'response'` to see the status:

```typescript
const res = await client.fetch<User | { message: string }>({
  method: 'GET',
  url: '/api/users/999',
  observe: 'response',
  throwHttpErrors: false,
});

if (res.status === 404) {
  showNotFound();
} else if (res.status >= 400) {
  showError((res.data as { message: string }).message);
} else {
  render(res.data as User);
}
```

- The body is read as usual (`responseType`, `observe`, `emptyBody`). With the default `responseType: 'json'`, an error body that isn't JSON
  (an HTML 502 page, say) rejects with `HttpJsonParseError`. Use `responseType: 'text'` or `observe: 'raw'` if that can happen.
- [`retry`](/fetchquack/features/retry) still applies: a retryable status (e.g. 503) is retried, and only the last response is resolved.
- Network errors, timeouts and aborts still reject.
- Interceptors see every response, whatever this option says.
- Only `fetch()` has it. `fetchStream()` and `sse()` always report HTTP errors through `onError`, and [`fetchSignal()`](/fetchquack/integrations/angular#signal-helpers)
  always reports them in `error()`.

### HttpAbortError

Thrown when you cancel a `fetch()` through its `signal` (extends `HttpError`, `statusCode` is `0`):

```typescript
import { HttpAbortError } from 'fetchquack';

try {
  await client.fetch({ method: 'GET', url: '/api/search', signal: controller.signal });
} catch (error) {
  if (error instanceof HttpAbortError) return; // cancelled on purpose
  throw error;
}
```

### HttpJsonParseError

Thrown when the response body cannot be parsed as JSON (extends `HttpError`):

```typescript
import { HttpJsonParseError } from 'fetchquack';

try {
  await client.fetch({ method: 'GET', url: '/api/data' });
} catch (error) {
  if (error instanceof HttpJsonParseError) {
    console.log('Invalid JSON response');
    console.log('Raw text:', error.responseText); // Truncated to ~500 chars
  }
}
```

### Error Properties Reference

```typescript
class HttpError extends Error {
  readonly statusCode: number;    // HTTP status code (0 for network/abort errors)
  readonly message: string;       // Error description
  readonly cause?: unknown;       // Original error (standard Error cause)
  readonly url?: string;          // Request URL (after interceptors)
  readonly method?: string;       // Request method
  readonly statusText?: string;   // Response status text
  readonly headers?: Headers;     // Response headers
  readonly responseBody?: string; // fetch() status errors only, truncated to 500 chars
  readonly error?: Error;         // Deprecated: use cause
}

class HttpAbortError extends HttpError {}   // fetch() cancelled through signal; statusCode 0
class HttpTimeoutError extends HttpError {} // timeout expired; statusCode 0

class HttpJsonParseError extends HttpError {
  readonly responseText: string; // Raw response text (truncated to ~500 chars)
  // statusCode is always 0
}
```

## Best Practices

### Type Safety

Always specify response types:

```typescript
// Good - typed response
const user = await client.fetch<User>({ method: 'GET', url: '/api/user' });

// Avoid - untyped response
const user = await client.fetch({ method: 'GET', url: '/api/user' });
```

### Error Handling

Always handle errors appropriately:

```typescript
import { HttpError, HttpJsonParseError } from 'fetchquack';

try {
  const data = await client.fetch<DataType>({
    method: 'GET',
    url: '/api/data'
  });
  processData(data);
} catch (error) {
  if (error instanceof HttpJsonParseError) {
    handleJsonError(error);
  } else if (error instanceof HttpError) {
    handleHttpError(error);
  } else {
    handleUnexpectedError(error);
  }
}
```

### Reusable Request Functions

Create typed request functions for your API:

```typescript
async function getUser(id: number): Promise<User> {
  return client.fetch<User>({
    method: 'GET',
    url: `/api/users/${id}`
  });
}

async function createUser(userData: CreateUserDto): Promise<User> {
  return client.fetch<User>({
    method: 'POST',
    url: '/api/users',
    body: userData
  });
}

async function deleteUser(id: number): Promise<void> {
  await client.fetch({
    method: 'DELETE',
    url: `/api/users/${id}`,
    responseType: 'text'
  });
}
```

### Automatic Content-Type

fetchquack automatically sets `Content-Type` when not provided:

- **Plain object/array, number or boolean body** (including `0` and `false`) → `application/json` (body is JSON-stringified)
- **String body** → `text/plain` (an empty string is sent without `Content-Type`)
- **Native bodies** (`FormData`, `URLSearchParams`, `Blob`/`File`, `ArrayBuffer`, typed arrays, `ReadableStream`): sent as-is.
  The runtime sets the type: the multipart boundary for `FormData`, `application/x-www-form-urlencoded` for `URLSearchParams`, and the `Blob`'s own type.
  Set `Content-Type` yourself for raw binary data.

This applies to `fetch()` (including with progress callbacks), `fetchStream()` and `sse()`. A `ReadableStream` request body needs HTTP/2 in browsers.

```typescript
// These are equivalent:
await client.fetch({ method: 'POST', url: '/api', body: { key: 'value' } });
await client.fetch({
  method: 'POST',
  url: '/api',
  body: { key: 'value' },
  headers: { 'Content-Type': 'application/json' }
});
```

## Next Steps

- Learn about [Interceptors](/fetchquack/core/interceptors) for request/response modification
- Explore [Progress Tracking](/fetchquack/features/progress) for uploads and downloads
- Discover [Streaming](/fetchquack/features/streaming) for large responses
