---
title: API Reference
description: Complete API reference for fetchquack
---

Complete reference documentation for all fetchquack APIs.

## Core Classes

### HttpClient

Main client class for making HTTP requests. Also exported as `FetchquackClient` (with `FetchquackClientOptions`), to avoid clashing with Angular's `HttpClient`.

```typescript
import { HttpClient } from 'fetchquack';

class HttpClient {
  constructor(options?: HttpClientOptions);
  
  // Standard HTTP request - returns parsed response
  fetch<T>(request: HttpRequest): Promise<T | string | Uint8Array>;
  
  // Streaming - delivers chunks via callbacks; returns a handle { close(), done }
  fetchStream(request: HttpStreamRequest): HttpStreamHandle;
  
  // Server-Sent Events - delivers events via callbacks; returns a handle { close(), done }
  sse<T>(request: HttpSseRequest): HttpStreamHandle;

  // for await versions (lazy, backpressure, break closes, the ending error is thrown)
  streamIterable(request: HttpStreamIterableRequest): AsyncIterableIterator<string | Uint8Array>; // string with decodeToString: true
  sseIterable<T>(request: HttpSseIterableRequest<T>): AsyncIterableIterator<SseEvent<T>>;
}
```

**`fetch()` overloads:**

| Configuration | Return Type |
|---|---|
| Default (`responseType: 'json'`) | `Promise<T>` |
| `responseType: 'text'` | `Promise<string>` |
| `responseType: 'bytes'` | `Promise<Uint8Array>` |
| `emptyBody: 'undefined'` (JSON) | `Promise<T \| undefined>` |
| `parseJson: false` (deprecated) | `Promise<string>` |
| `decodeToString: false` (deprecated) | `Promise<Uint8Array>` |

`observe` picks what `fetch()` resolves:

| `observe` | Returns |
|---|---|
| `'body'` (default) | The body, typed by `responseType` as above |
| `'response'` | `Promise<HttpResponse<…>>`: the same body type wrapped with `status`, `statusText`, `headers` and `url` (e.g. `responseType: 'text'` → `Promise<HttpResponse<string>>`) |
| `'raw'` | `Promise<Response>`: the native `Response` with its body unread (`responseType` is ignored) |

[View detailed HttpClient documentation](/fetchquack/core/http-client)

### NgxHttpClient (Angular)

Angular wrapper with RxJS Observable support. Injectable via `inject(NgxHttpClient)`.

```typescript
import { NgxHttpClient } from 'fetchquack/ngx';

class NgxHttpClient {
  // Promise mode (default)
  fetch<T>(request: NgxHttpRequest): Promise<T | string | Uint8Array>;
  
  // Observable mode - auto-aborts on unsubscribe
  fetch<T>(request: NgxHttpRequestObservable & { returnObservable: true }): Observable<T | string | Uint8Array>;

  // observe: 'response' → HttpResponse<T>, observe: 'raw' → Response (Promise or Observable)
  
  // Streaming - always Observable, auto-aborts on unsubscribe
  fetchStream(request: NgxHttpStreamRequest): Observable<string | Uint8Array>;
  
  // SSE - always Observable, auto-aborts on unsubscribe
  sse<T>(request: NgxHttpSseRequest): Observable<SseEvent<T>>;
}
```

[View Angular integration guide](/fetchquack/integrations/angular)

## Request Types

### HttpRequest

Standard HTTP request configuration.

```typescript
interface HttpRequest {
  method: string;                           // Required: HTTP method
  url: string;                              // Required: Request URL (relative URLs use the client's baseUrl)
  query?: HttpQueryParams;                  // Query parameters appended to the URL
  body?: any;                               // Request body (objects auto-serialized to JSON)
  headers?: HttpHeadersInit;                // Object, Headers or [name, value][] (Content-Type auto-detected)
  interceptors?: HttpInterceptorFn[];       // Request-specific interceptors
  signal?: AbortSignal;                     // Cancellation signal
  timeout?: number;                         // ms; the whole call (all retries). Rejects with HttpTimeoutError
  metadata?: Record<string, any>;          // Copied into ctx.metadata for interceptors; never sent
  retry?: HttpRetry;                        // Retry failed attempts (see HttpRetryOptions)
  responseType?: HttpResponseType;          // 'json' (default) | 'text' | 'bytes' (Uint8Array)
  observe?: HttpObserve;                    // 'body' (default) | 'response' (HttpResponse<T>) | 'raw' (native Response)
  emptyBody?: 'error' | 'undefined';        // Empty 2xx body with 'json': HttpJsonParseError (default) or undefined
  throwHttpErrors?: boolean;                // true (default): non-2xx rejects with HttpError; false: resolved like a 2xx
  /** @deprecated Use responseType: 'text'. Removed from fetch() in 2.0. */
  parseJson?: boolean;
  /** @deprecated Use responseType: 'bytes'. Removed from fetch() in 2.0. */
  decodeToString?: boolean;
  onUploadProgress?: (progress: HttpProgressEvent) => void;
  onDownloadProgress?: (progress: HttpProgressEvent) => void;
}

type HttpResponseType = 'json' | 'text' | 'bytes';
```

### HttpStreamRequest

Streaming request configuration. Union of binary and string modes.

```typescript
type HttpStreamRequest = HttpStreamRequestBinary | HttpStreamRequestString;

interface HttpStreamRequestBinary {
  method: string;
  url: string;
  query?: HttpQueryParams;
  body?: any;
  headers?: HttpHeadersInit;                // Object, Headers or [name, value][]
  interceptors?: HttpInterceptorFn[];
  signal?: AbortSignal;
  timeout?: number;                         // ms until the response headers arrive (HttpTimeoutError)
  metadata?: Record<string, any>;          // Copied into ctx.metadata for interceptors; never sent
  decodeToString?: false;                   // Binary mode (default)
  onData?: (chunk: Uint8Array) => void;
  onError?: (error: Error) => void;
  onComplete?: () => void;
}

interface HttpStreamRequestString {
  method: string;
  url: string;
  query?: HttpQueryParams;
  body?: any;
  headers?: HttpHeadersInit;                // Object, Headers or [name, value][]
  interceptors?: HttpInterceptorFn[];
  signal?: AbortSignal;
  timeout?: number;                         // ms until the response headers arrive (HttpTimeoutError)
  metadata?: Record<string, any>;          // Copied into ctx.metadata for interceptors; never sent
  decodeToString: true;                     // Text mode
  onData?: (chunk: string) => void;
  onError?: (error: Error) => void;
  onComplete?: () => void;
}
```

### HttpSseRequest

Server-Sent Events request configuration.

```typescript
interface HttpSseRequest<T = any> {   // T: type of event.data (sse<T>() sets it)
  method: string;                           // Any HTTP method (not just GET)
  url: string;
  query?: HttpQueryParams;
  body?: any;
  headers?: HttpHeadersInit;                // Object, Headers or [name, value][]
  interceptors?: HttpInterceptorFn[];
  signal?: AbortSignal;
  timeout?: number;                         // ms until the response headers arrive (HttpTimeoutError)
  metadata?: Record<string, any>;          // Copied into ctx.metadata for interceptors; never sent
  parseJson?: boolean;                      // Parse event data as JSON (default: false)
  stripOptionalSpace?: boolean;             // Strip space after colon (default: true)
  maxEventSize?: number;       // Max characters per SSE line / event data. Default: 16 MiB
  autoReconnect?: boolean;                  // Auto-reconnect on disconnect (default: false)
  retryPolicy?: RetryPolicyConfig;          // Reconnection policy
  retryOnStatus?: (status: number) => boolean;  // Reconnect after this non-2xx status? (default: always)
  onOpen?: (event: HttpSseOpenEvent) => void;   // Each time a connection opens
  onRetry?: (event: HttpSseRetryEvent) => void; // Each time a reconnect is scheduled
  onEvent?: (event: SseEvent<T>) => void;
  onError?: (error: Error) => void;
  onComplete?: () => void;
}

interface HttpSseOpenEvent {
  status: number;
  statusText: string;
  headers: Headers;
  url: string;
  reconnected: boolean;   // false for the first connection
}

interface HttpSseRetryEvent {
  attempt: number;        // 1, 2, … (reset once a connection opens)
  delay: number;          // ms before the reconnect, backoff and jitter included
  error?: Error;          // undefined when the server closed the stream
}

// Requests for the async iterators: the same requests without the callbacks
type HttpStreamIterableRequest = Omit<HttpStreamRequestBinary, 'onData' | 'onError' | 'onComplete'>
  | Omit<HttpStreamRequestString, 'onData' | 'onError' | 'onComplete'>;
type HttpSseIterableRequest<T = any> = Omit<HttpSseRequest<T>, 'onEvent' | 'onError' | 'onComplete'>;
```

### HttpFetchOptions

Native `fetch` options, accepted by every request type (`HttpRequest`, `HttpStreamRequest`, `HttpSseRequest`) and passed through unchanged.

```typescript
interface HttpFetchOptions {
  credentials?: RequestCredentials;   // 'omit' | 'same-origin' | 'include'
  mode?: RequestMode;                 // 'cors' | 'no-cors' | 'same-origin' | ...
  cache?: RequestCache;               // 'no-store' | 'reload' | 'no-cache' | ...
  redirect?: RequestRedirect;         // 'follow' | 'error' | 'manual'
  keepalive?: boolean;
  priority?: 'high' | 'low' | 'auto';
  referrer?: string;
  referrerPolicy?: ReferrerPolicy;
  integrity?: string;
}
```

In browsers, requests with progress callbacks use `XMLHttpRequest`, which only supports `credentials: 'include'` (`withCredentials`).

### HttpQueryParams

Query parameters for the `query` request option. `null`/`undefined` values are skipped, arrays repeat the key.

```typescript
type HttpQueryValue = string | number | boolean | null | undefined;
type HttpQueryParams = Record<string, HttpQueryValue | readonly HttpQueryValue[]>;

// { page: 2, tag: ['a', 'b'], draft: undefined } → ?page=2&tag=a&tag=b
```

### HttpHeadersInit

Request headers, in any form native `fetch` accepts. Interceptors see them as a plain object (`ctx.headers`).

```typescript
type HttpHeadersInit = Headers | Record<string, string> | ReadonlyArray<readonly [string, string]>;
```

## Response Types

### HttpResponse

What `fetch()` resolves with `observe: 'response'`. Non-2xx statuses reject with `HttpError`, as in every mode, unless the request sets `throwHttpErrors: false`.

```typescript
interface HttpResponse<T = any> {
  data: T;              // Body read as responseType (parsed JSON by default)
  status: number;       // 2xx status code
  statusText: string;   // May be empty (e.g. HTTP/2)
  headers: Headers;
  url: string;          // Final URL (after redirects, when the runtime reports it), or the requested URL
}
```

### HttpStreamHandle

Returned by `fetchStream()` and `sse()`.

```typescript
interface HttpStreamHandle {
  close(): void;          // Stop silently (like aborting signal); no reconnect. Idempotent
  readonly done: Promise<void>; // Resolves once ended: after onComplete, a final onError, or close/abort. Never rejects
}
```

### HttpProgressEvent

Progress information for uploads/downloads.

```typescript
interface HttpProgressEvent {
  loaded: number;      // Bytes transferred so far
  total?: number;      // Total bytes (undefined if Content-Length unavailable)
  percentage?: number; // 0-100 (undefined if total unknown)
}
```

### SseEvent

Server-Sent Event structure. All fields are optional.

```typescript
interface SseEvent<T = any> {
  id?: string;       // Event ID (for Last-Event-ID tracking)
  event?: string;    // Event type (e.g., "message", "update")
  data?: T;          // Event payload (string, or parsed JSON if parseJson: true)
  retry?: number;    // Server-suggested reconnection interval in ms
}
```

## Configuration Types

### HttpClientOptions

Client configuration options.

```typescript
interface HttpClientOptions {
  globalInterceptors?: HttpInterceptorFn[];  // Interceptors applied to all requests
  baseUrl?: string;                          // Prepended to relative request URLs
  retry?: HttpRetry;                         // Default retry for fetch()
  transport?: HttpTransport;                 // Sends requests instead of the native fetch
}
```

### HttpTransport

Sends a request and resolves its `Response`: replaces the native `fetch` at the end of the interceptor chain (see [Custom Transport](/fetchquack/core/http-client#custom-transport)).

```typescript
type HttpTransport = (context: HttpInterceptorContext, signal: AbortSignal | undefined) => Promise<Response>;
```

`context` is the final request after every interceptor (`context.body` is not serialized). Resolve every HTTP response (non-2xx become `HttpError`);
reject only for network failures (`HttpError` with `statusCode` 0). The library rejects as soon as `signal` aborts. Progress callbacks are not called.

### HttpRetryOptions

The `retry` option of `fetch()` (request or client). All fields are optional.

```typescript
type HttpRetry = boolean | number | HttpRetryOptions; // true: defaults; number: maxRetries; false / 0: off

interface HttpRetryOptions {
  maxRetries?: number;                 // Default: 2
  methods?: readonly string[];         // Default: GET, HEAD, OPTIONS, PUT, DELETE
  statusCodes?: readonly number[];     // Default: 408, 425, 429, 500, 502, 503, 504 (network errors always retry)
  initialInterval?: number;            // Default: 300 ms
  maxInterval?: number;                // Default: 10000 ms
  backoffMultiplier?: number;          // Default: 2
  jitterRatio?: number;                // Default: 0.2
  maxRetryAfter?: number;              // Default: 60000 ms; a longer Retry-After → no retry
  shouldRetry?: (context: HttpRetryContext) => boolean;   // Replaces methods / statusCodes
  onRetry?: (event: HttpRetryEvent) => void;              // Before each retry
}

interface HttpRetryContext { attempt: number; error: HttpError; method: string; url: string; }
interface HttpRetryEvent { attempt: number; delay: number; error: HttpError; }

const FETCH_RETRY_DEFAULTS: { MAX_RETRIES, METHODS, STATUS_CODES, INITIAL_INTERVAL, MAX_INTERVAL, BACKOFF_MULTIPLIER, JITTER_RATIO, MAX_RETRY_AFTER };
```

Aborts, timeouts, JSON parse errors, interceptor exceptions and `ReadableStream` bodies are never retried. Each attempt runs the interceptors again, and `timeout` covers all attempts.

### RetryPolicyConfig

Retry policy for SSE auto-reconnect. All properties are optional.

```typescript
interface RetryPolicyConfig {
  maxRetries?: number;         // Max retry attempts. 0 = unlimited. Default: 0
  initialInterval?: number;    // Initial delay in ms. Default: 3000
  maxInterval?: number;        // Maximum delay cap in ms. Default: 30000
  backoffMultiplier?: number;  // Exponential backoff multiplier. Default: 2
  jitterRatio?: number;        // Proportional jitter (0–1). Takes precedence over jitter
  /** @deprecated Use jitterRatio. Removed in 2.0. */
  jitter?: number;             // Fixed random jitter range in ms. Default: 1000
}
```

**Backoff formula:** `base = min(initialInterval * backoffMultiplier^retryCount, maxInterval)`, then `delay = base + random(0, base * jitterRatio)` when `jitterRatio` is set, otherwise `delay = base + random(0, jitter)`.

## Interceptor Types

### HttpInterceptorFn

Interceptor function type.

```typescript
type HttpInterceptorFn = (
  context: HttpInterceptorContext,
  next: HttpInterceptorNext
) => Promise<HttpInterceptorResponse>;
```

### HttpInterceptorNext

```typescript
type HttpInterceptorNext = (
  context: HttpInterceptorContext
) => Promise<HttpInterceptorResponse>;
```

### HttpInterceptorContext

Request context passed to interceptors.

```typescript
interface HttpInterceptorContext {
  method: string;                          // HTTP method (uppercased)
  url: string;                             // Request URL
  body?: string | object | null;           // Request body
  headers: Record<string, string>;         // HTTP headers (mutable)
  fetchOptions?: HttpFetchOptions;         // Native fetch options set on the request (mutable)
  readonly kind?: HttpRequestKind;         // 'fetch' | 'stream' | 'sse' (always set by fetchquack)
  metadata?: Record<string, any>;          // Custom data between interceptors (starts as a copy of the request's metadata)
}
```

`kind` (`HttpRequestKind`) is `'fetch'` for `fetch()`, `'stream'` for `fetchStream()` / `streamIterable()` and `'sse'` for `sse()` / `sseIterable()`.

Deprecated metadata flags (use `kind`; no longer set in 2.0):
- `metadata.streaming === true` -- Set for `fetchStream()` and `sse()` calls
- `metadata.sse === true` -- Set for `sse()` calls

### HttpInterceptorResponse

```typescript
interface HttpInterceptorResponse {
  status: number;        // HTTP status code
  statusText: string;    // HTTP status text
  headers: Headers;      // Response headers
  ok: boolean;           // True if status 200-299
  response: Response;    // Original Fetch Response
}
```

## Error Types

### HttpError

HTTP error with status information. Extends `Error`.

```typescript
class HttpError extends Error {
  readonly statusCode: number;   // HTTP status code (0 for network/abort/timeout errors)
  readonly message: string;      // Error description
  readonly cause?: unknown;      // Original error (standard Error cause)
  readonly url?: string;         // Request URL (after interceptors)
  readonly method?: string;      // Request method (uppercased)
  readonly statusText?: string;  // Response status text, when there was a response
  readonly headers?: Headers;    // Response headers, when there was a response
  readonly responseBody?: string; // fetch() status errors: response body, truncated to 500 chars
  /** @deprecated Use `cause`. Removed in 2.0. */
  readonly error?: Error;
  readonly name: string;         // 'HttpError' (subclasses use their own name)
}
```

### HttpAbortError

Thrown by `fetch()` when the request is cancelled through `signal`. Extends `HttpError`, `statusCode` is always `0`.
(`fetchStream()` and `sse()` don't report aborts.)

```typescript
class HttpAbortError extends HttpError {
  readonly name: string;  // Always 'HttpAbortError'
}
```

### HttpTimeoutError

Thrown by `fetch()` (or passed to `onError` by `fetchStream()`/`sse()`) when the request's `timeout` expires. Extends `HttpError`, `statusCode` is always `0`.

```typescript
class HttpTimeoutError extends HttpError {
  readonly name: string;  // Always 'HttpTimeoutError'
}
```

### HttpJsonParseError

JSON parsing error. Extends `HttpError`.

```typescript
class HttpJsonParseError extends HttpError {
  readonly responseText: string;  // Raw response text (truncated to ~500 chars)
  readonly name: string;          // Always 'HttpJsonParseError'
  // statusCode is always 0
}
```

## Built-in Interceptors

### authInterceptor

Adds authentication headers to requests.

```typescript
import { authInterceptor } from 'fetchquack/interceptors/auth';

function authInterceptor(options: {
  getToken: () => string | null | Promise<string | null>;  // Required
  headerName?: string;       // Default: 'Authorization'
  tokenPrefix?: string;      // Default: 'Bearer '
  shouldSkipAuth?: (context: HttpInterceptorContext) => boolean;  // Default: () => false
  allowedOrigins?: OriginMatcher[];  // (string | RegExp)[]. When set, only these origins (plus same-origin/relative URLs) get the token. Recommended
}): HttpInterceptorFn;
```

### loggingInterceptor

Logs requests and responses.

```typescript
import { loggingInterceptor } from 'fetchquack/interceptors/logging';

function loggingInterceptor(options?: {
  prefix?: string;                  // Default: '[HTTP]'
  secretHeaders?: string[];         // Default: DEFAULT_SECRET_HEADERS (Authorization, Proxy-Authorization, Cookie, Set-Cookie, X-API-Key, X-XSRF-TOKEN, X-CSRF-Token)
  sanitizeBody?: boolean;           // Default: false
  redactUrl?: (url: string) => string;
  redactBody?: (body: unknown, direction: 'request' | 'response') => unknown;
  colors?: boolean | 'auto';        // Default: 'auto' (terminal only; NO_COLOR / FORCE_COLOR)
  colorPalette?: readonly string[]; // Default: DEFAULT_COLOR_PALETTE
  maxBodyLogLength?: number;        // Default: 10000 characters
  /** @deprecated Use colors. Removed in 2.0. */
  colorizeRequestId?: boolean;
  shouldSkipLogging?: (ctx: HttpInterceptorContext) => boolean;  // Default: () => false
}): HttpInterceptorFn;

// Also exported: DEFAULT_SECRET_HEADERS, DEFAULT_COLOR_PALETTE, DEFAULT_MAX_BODY_LOG_LENGTH
```

### headerInterceptor

Adds custom headers to requests.

```typescript
import { headerInterceptor } from 'fetchquack/interceptors/header';

function headerInterceptor(options: {
  headers: Record<string, string>;  // Required
  shouldAddHeaders?: (context: HttpInterceptorContext) => boolean;  // Default: () => true
}): HttpInterceptorFn;
```

### csrfInterceptor

Handles CSRF tokens (browser only).

```typescript
import { csrfInterceptor } from 'fetchquack/interceptors/csrf';

function csrfInterceptor(options?: {
  cookieName?: string;         // Default: 'XSRF-TOKEN'
  headerName?: string;         // Default: 'X-XSRF-TOKEN'
  protectedMethods?: string[]; // Default: ['POST', 'PUT', 'PATCH', 'DELETE']
  allowedOrigins?: OriginMatcher[]; // Default: []. Other origins that get the token (same-origin/relative URLs always do)
}): HttpInterceptorFn;
```

### refreshTokenInterceptor

On a `401` (or `shouldRefresh`), calls `refresh()` once (shared by concurrent requests) and retries the request once. Place it before `authInterceptor`.

```typescript
import { refreshTokenInterceptor } from 'fetchquack/interceptors/refresh-token';

function refreshTokenInterceptor(options: {
  refresh: () => Promise<unknown>;                       // Required
  shouldRefresh?: (response: HttpInterceptorResponse, context: HttpInterceptorContext) => boolean; // Default: status 401
  allowedOrigins?: OriginMatcher[];                      // Default: []. Other origins whose 401 triggers a refresh
}): HttpInterceptorFn;
```

### requestIdInterceptor

Adds a unique ID header to same-origin requests and to `allowedOrigins`; stores it in `ctx.metadata.requestId`.

```typescript
import { requestIdInterceptor } from 'fetchquack/interceptors/request-id';

function requestIdInterceptor(options?: {
  headerName?: string;                                   // Default: 'X-Request-Id'
  generateId?: (context: HttpInterceptorContext) => string;  // Default: random UUID v4
  allowedOrigins?: OriginMatcher[];                      // Default: []. Other origins that get the header
}): HttpInterceptorFn;
```

## Low-Level API

`HttpClient` is a thin facade over these functions and classes. They are exported for custom clients and tools.

```typescript
import { fetchHttp, fetchHttpStream, fetchSse, SseParser, RetryPolicy, RETRY_DEFAULTS, DEFAULT_MAX_EVENT_SIZE } from 'fetchquack';

// Same as HttpClient.fetch / fetchStream / sse, with the client options passed explicitly
function fetchHttp<T = any>(request: HttpRequest, options?: { globalInterceptors?: HttpInterceptorFn[]; baseUrl?: string; transport?: HttpTransport }): Promise<T | string | Uint8Array>;
function fetchHttpStream(request: HttpStreamRequest, options?: { globalInterceptors?: HttpInterceptorFn[]; baseUrl?: string; transport?: HttpTransport }): HttpStreamHandle;
function fetchSse<T = any>(request: HttpSseRequest, options?: { globalInterceptors?: HttpInterceptorFn[]; baseUrl?: string; transport?: HttpTransport }): HttpStreamHandle;

// Incremental SSE parser (WHATWG event stream format)
class SseParser<T = any> {
  constructor(options?: { parseJson?: boolean; stripOptionalSpace?: boolean; maxEventSize?: number });
  onEvent?: (event: SseEvent<T>) => void;
  feedBytes(chunk: Uint8Array): void;  // UTF-8 decoded across chunk boundaries
  feedText(text: string): void;
  finish(): void;                       // Flush at end of stream
}

// Exponential backoff with jitter (used by sse() auto-reconnect)
class RetryPolicy {
  constructor(config?: RetryPolicyConfig);
  shouldRetry(): boolean;
  getNextInterval(): number;            // Next delay in ms (increments the retry count)
  reset(): void;                        // After a successful connection
  getRetryCount(): number;
  setCustomInterval(interval: number): void; // Server `retry:` value
}

const RETRY_DEFAULTS: { INITIAL_INTERVAL: 3000; MAX_INTERVAL: 30000; BACKOFF_MULTIPLIER: 2; JITTER: 1000 /* deprecated */; MAX_RETRIES: 0 };
const DEFAULT_MAX_EVENT_SIZE: number;   // 16 MiB (characters)
```

```typescript
const parser = new SseParser<{ text: string }>({ parseJson: true });
parser.onEvent = (event) => console.log(event.data.text);
parser.feedText('data: {"text":"hi"}\n\n');
```

## Angular Providers

### provideNgxHttpClient

Registers the configured HttpClient in Angular's dependency injection system. Wraps interceptors in Angular's injection context so `inject()` works inside them.

```typescript
import { provideNgxHttpClient } from 'fetchquack/ngx';

function provideNgxHttpClient(
  options?: ProvideNgxHttpClientOptions
): EnvironmentProviders;
```

`ProvideNgxHttpClientOptions` extends `HttpClientOptions` (`globalInterceptors`, `baseUrl`, `retry`, `transport`).

**Usage in `app.config.ts`:**

```typescript
export const appConfig: ApplicationConfig = {
  providers: [
    provideNgxHttpClient({
      globalInterceptors: [authInterceptor, loggingInterceptor]
    })
  ]
};
```

It also provides `NgxHttpClient` in the same injector, so a `provideNgxHttpClient()` in a lazy route's `providers` gives that route its own client
(it replaces the root client there; the root's global interceptors don't run). See [A different client for a lazy route](/fetchquack/integrations/angular#a-different-client-for-a-lazy-route).

## Angular Signal Helpers

Exported from `fetchquack/ngx`. See [Signal Helpers](/fetchquack/integrations/angular#signal-helpers).

```typescript
function fetchSignal<T = any>(request: NgxSignalRequestSource<NgxFetchSignalRequest>, options?: NgxSignalOptions): NgxFetchSignal<T>;
// responseType: 'text' → NgxFetchSignal<string>, responseType: 'bytes' → NgxFetchSignal<Uint8Array>
function fetchStreamSignal(request: NgxSignalRequestSource<NgxFetchStreamSignalRequest>, options?: NgxSignalOptions): NgxFetchStreamSignal;
function sseSignal<T = any>(request: NgxSignalRequestSource<NgxHttpSseRequest<T>>, options?: NgxSignalOptions): NgxSseSignal<T>;

type NgxSignalRequestSource<R> = R | (() => R); // a function is evaluated on every load

interface NgxSignalOptions {
  injector?: Injector;  // required outside an injection context
  immediate?: boolean;  // default true; false → 'idle' until reload()
}

interface NgxFetchSignal<T> {
  readonly value: Signal<T | undefined>;
  readonly error: Signal<unknown>;
  readonly status: Signal<'idle' | 'loading' | 'resolved' | 'error' | 'aborted'>; // NgxFetchSignalStatus
  readonly isLoading: Signal<boolean>;
  reload(request?: NgxSignalRequestSource<NgxFetchSignalRequest>): void;
  abort(): void;
}

interface NgxFetchStreamSignal {
  readonly value: Signal<string>;
  readonly error: Signal<unknown>;
  readonly status: Signal<'idle' | 'loading' | 'streaming' | 'complete' | 'error' | 'aborted'>; // NgxFetchStreamSignalStatus
  readonly isLoading: Signal<boolean>;
  reload(request?: NgxSignalRequestSource<NgxFetchStreamSignalRequest>): void;
  abort(): void;
}

interface NgxSseSignal<T> {
  readonly value: Signal<SseEvent<T> | undefined>;
  readonly error: Signal<unknown>;
  readonly status: Signal<'idle' | 'connecting' | 'open' | 'closed' | 'error'>; // NgxSseSignalStatus
  reload(request?: NgxSignalRequestSource<NgxHttpSseRequest<T>>): void;
  close(): void;
}
```

| Request type | Base | Omits |
|---|---|---|
| `NgxFetchSignalRequest` | `NgxHttpRequestObservable` | `observe`, `parseJson`, `decodeToString` |
| `NgxFetchStreamSignalRequest` | `NgxHttpStreamRequestString` | `decodeToString` (always `true`) |

## Angular Request Types

Angular-specific request types that omit callback/signal fields managed by the Observable:

| Type | Base | Omits | Used By |
|------|------|-------|---------|
| `NgxHttpRequest` | `HttpRequest` | -- | `fetch()` (Promise mode) |
| `NgxHttpRequestObservable` | `HttpRequest` | `signal` | `fetch()` (Observable mode) |
| `NgxHttpStreamRequestBinary` | `HttpStreamRequestBinary` | `onData`, `onError`, `onComplete`, `signal` | `fetchStream()` |
| `NgxHttpStreamRequestString` | `HttpStreamRequestString` | `onData`, `onError`, `onComplete`, `signal` | `fetchStream()` |
| `NgxHttpSseRequest` | `HttpSseRequest` | `onEvent`, `onError`, `onComplete`, `signal` | `sse()` |

## Next Steps

- Explore [Core Concepts](/fetchquack/core/http-client)
- Learn about [Requests & Responses](/fetchquack/core/requests-responses)
- Discover [Interceptors](/fetchquack/core/interceptors)
