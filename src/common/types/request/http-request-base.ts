import type { HttpInterceptorFn } from '../interceptor';
import type { HttpQueryParams } from './http-query-params';
import type { HttpFetchOptions } from './http-fetch-options';
import type { HttpHeadersInit } from './http-headers-init';

/**
 * Base configuration shared by all HTTP request types.
 *
 * Extended by:
 * - {@link HttpRequest} - Standard requests (fetch)
 * - {@link HttpStreamRequest} - Streaming requests (fetchStream)
 * - {@link HttpSseRequest} - Server-Sent Events (sse)
 *
 * @example
 * ```typescript
 * const baseConfig: HttpRequestBase = {
 *   method: 'POST',
 *   url: 'https://api.example.com/data',
 *   headers: { 'Content-Type': 'application/json' },
 *   body: { key: 'value' },
 *   interceptors: [loggingInterceptor, authInterceptor],
 *   signal: abortController.signal
 * };
 * ```
 */
export interface HttpRequestBase extends HttpFetchOptions {
  /** HTTP method: 'GET', 'POST', 'PUT', 'PATCH', 'DELETE', etc. */
  method: string;

  /**
   * Full URL or path. A relative URL is appended to the client's `baseUrl`, if set.
   * Interceptors receive the resolved URL (with `baseUrl` and `query`).
   */
  url: string;

  /**
   * Query parameters appended to the URL (`null`/`undefined` values are skipped, arrays repeat the key).
   *
   * @example
   * ```typescript
   * await client.fetch({ method: 'GET', url: '/users', query: { page: 2, tag: ['a', 'b'] } });
   * // GET /users?page=2&tag=a&tag=b
   * ```
   */
  query?: HttpQueryParams;

  /**
   * Request body. Strings and native bodies (`FormData`, `URLSearchParams`, `Blob`, `ArrayBuffer`, typed arrays, `ReadableStream`)
   * are sent as-is; objects, arrays, numbers and booleans are JSON-stringified.
   */
  body?: any;

  /**
   * HTTP headers: a plain object, a `Headers` instance or `[name, value]` pairs (like native `fetch`).
   * Interceptors see them as a plain object (`ctx.headers`).
   *
   * @example
   * ```typescript
   * headers: { Authorization: `Bearer ${token}` }
   * headers: new Headers({ Authorization: `Bearer ${token}` })
   * headers: [['Authorization', `Bearer ${token}`]]
   * ```
   */
  headers?: HttpHeadersInit;

  /** Interceptor chain to process request/response */
  interceptors?: HttpInterceptorFn[];

  /** AbortSignal to cancel in-flight requests */
  signal?: AbortSignal;

  /**
   * Timeout in milliseconds. When it expires the request is aborted and fails with `HttpTimeoutError`.
   * - `fetch()`: covers the whole call, including the interceptors and reading the response body.
   * - `fetchStream()` and `sse()`: covers the wait for the response headers (each connection attempt for SSE),
   *   so a long-lived stream is not cut off once it has started.
   *
   * Not set (or `0`): no timeout.
   *
   * @example
   * ```typescript
   * await client.fetch({ method: 'GET', url: '/api/report', timeout: 5000 });
   * ```
   */
  timeout?: number;

  /**
   * Custom data for the interceptors, copied into `ctx.metadata` before the interceptor chain runs.
   * It is never sent over the network and fetchquack itself ignores it: only interceptors read it.
   *
   * Each attempt gets a fresh shallow copy (every `retry` attempt of `fetch()`, every `sse()` reconnection),
   * so values an interceptor writes don't carry over. The keys the library sets itself (`streaming`, `sse`) take precedence.
   *
   * @example
   * ```typescript
   * const skipAuth: HttpInterceptorFn = (ctx, next) => {
   *   if (!ctx.metadata?.skipAuth) ctx.headers.Authorization = `Bearer ${getToken()}`;
   *   return next(ctx);
   * };
   *
   * await client.fetch({ method: 'GET', url: '/public/status', metadata: { skipAuth: true } });
   * ```
   */
  metadata?: Record<string, any>;
}
