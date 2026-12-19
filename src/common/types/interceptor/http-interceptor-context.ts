import type { HttpFetchOptions } from '../request/http-fetch-options';

/**
 * The kind of call a request comes from: `fetch()` (`'fetch'`), `fetchStream()` / `streamIterable()` (`'stream'`)
 * or `sse()` / `sseIterable()` (`'sse'`).
 */
export type HttpRequestKind = 'fetch' | 'stream' | 'sse';

/**
 * Request context passed through the interceptor chain.
 *
 * Interceptors can read and modify any property to transform the request.
 * The final context is used to make the actual HTTP request.
 *
 * @example
 * ```typescript
 * const interceptor: HttpInterceptorFn = async (ctx, next) => {
 *   // Modify URL
 *   ctx.url = `https://api.example.com${ctx.url}`;
 *
 *   // Add header
 *   ctx.headers['X-Request-Id'] = generateId();
 *
 *   // Store data for later interceptors
 *   ctx.metadata = { startTime: Date.now() };
 *
 *   return next(ctx);
 * };
 * ```
 */
export interface HttpInterceptorContext {
  /** HTTP method (GET, POST, PUT, DELETE, etc.) */
  method: string;

  /** Full request URL */
  url: string;

  /** Request body - string, native body (sent as-is), JSON value (will be JSON-stringified), or null */
  body?: string | object | null;

  /** HTTP headers as key-value pairs */
  headers: Record<string, string>;

  /**
   * Native fetch options of the request (`credentials`, `mode`, `cache`, `redirect`, `keepalive`...).
   * Only the options set on the request are present. Interceptors can change them.
   */
  fetchOptions?: HttpFetchOptions;

  /**
   * The kind of call the request comes from: `'fetch'`, `'stream'` (`fetchStream()`, `streamIterable()`) or `'sse'`
   * (`sse()`, `sseIterable()`). Always set by fetchquack; optional in the type only so that contexts built by hand
   * (e.g. in interceptor unit tests) stay valid.
   *
   * @example
   * ```typescript
   * const skipSse: HttpInterceptorFn = (ctx, next) => {
   *   if (ctx.kind !== 'sse') ctx.headers['X-Trace'] = '1';
   *   return next(ctx);
   * };
   * ```
   */
  readonly kind?: HttpRequestKind;

  /**
   * Custom metadata for passing data between interceptors. Starts as a copy of the request's `metadata`.
   *
   * The library also sets `streaming: true` (fetchStream/sse requests) and `sse: true` (SSE requests) here.
   * These two keys are deprecated: use `kind` instead. They are no longer set in 2.0.
   */
  metadata?: Record<string, any>;
}
