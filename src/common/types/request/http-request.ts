import type { HttpProgressEvent } from './http-progress-event';
import type { HttpRequestBase } from './http-request-base';
import type { HttpRetry } from './http-retry-options';

/**
 * How `fetch()` reads the response body:
 * - `'json'`: parsed JSON (the default)
 * - `'text'`: the body as a string
 * - `'bytes'`: the body as a `Uint8Array` (like `Response.bytes()`)
 */
export type HttpResponseType = 'json' | 'text' | 'bytes';

/**
 * What `fetch()` resolves (its `observe` option):
 * - `'body'`: the body read as `responseType` (the default)
 * - `'response'`: the body with the status and headers, as an {@link HttpResponse}
 * - `'raw'`: the native `Response` with its body unread (interceptors, `retry` and the status check still apply;
 *   `timeout` covers the wait for the response headers)
 *
 * @example
 * ```typescript
 * const { data, headers } = await client.fetch<User[]>({ method: 'GET', url: '/api/users', observe: 'response' });
 * const blob = await (await client.fetch({ method: 'GET', url: '/report.pdf', observe: 'raw' })).blob();
 * ```
 */
export type HttpObserve = 'body' | 'response' | 'raw';

/**
 * Configuration for standard HTTP requests.
 *
 * Used with `HttpClient.fetch()` for promise-based requests
 * that return the complete response body.
 *
 * @example
 * ```typescript
 * // JSON response (default)
 * const user = await client.fetch<User>({ method: 'GET', url: '/api/user/1' });
 *
 * // Binary response (images, files)
 * const imageData = await client.fetch({ method: 'GET', url: '/api/image.png', responseType: 'bytes' });
 *
 * // With progress tracking
 * await client.fetch({
 *   method: 'POST',
 *   url: '/api/upload',
 *   body: largePayload,
 *   onUploadProgress: (p) => console.log(`Upload: ${p.percentage}%`),
 *   onDownloadProgress: (p) => console.log(`Download: ${p.percentage}%`)
 * });
 * ```
 */
export interface HttpRequest extends HttpRequestBase {
  /**
   * How the response body is read: `'json'` (default), `'text'` or `'bytes'` (`Uint8Array`).
   * Takes precedence over the deprecated `parseJson` / `decodeToString` flags.
   *
   * @example
   * ```typescript
   * const html = await client.fetch({ method: 'GET', url: '/page.html', responseType: 'text' });
   * const image = await client.fetch({ method: 'GET', url: '/logo.png', responseType: 'bytes' });
   * ```
   */
  responseType?: HttpResponseType;

  /**
   * What `fetch()` resolves: `'body'` (default), `'response'` (`{ data, status, statusText, headers, url }`)
   * or `'raw'` (the native `Response` with its body unread). See {@link HttpObserve}.
   *
   * Set it as a literal on the call so the return type follows it: a request typed as the general `HttpRequest`
   * is typed as if it resolved the body.
   *
   * @example
   * ```typescript
   * const { data, headers } = await client.fetch<User[]>({ method: 'GET', url: '/api/users', observe: 'response' });
   * const response = await client.fetch({ method: 'GET', url: '/report.pdf', observe: 'raw' });
   * ```
   */
  observe?: HttpObserve;

  /**
   * Parse response as JSON. Default: true
   *
   * @deprecated Use `responseType: 'text'` instead of `parseJson: false`. Removed from `fetch()` in 2.0.
   */
  parseJson?: boolean;

  /**
   * Decode response to string vs binary.
   * - `true` (default): Return string (or parsed JSON if parseJson is true)
   * - `false`: Return Uint8Array for binary data (images, PDFs, etc.)
   *
   * @deprecated Use `responseType: 'bytes'` instead of `decodeToString: false`. Removed from `fetch()` in 2.0.
   */
  decodeToString?: boolean;

  /**
   * What `fetch()` returns for an empty 2xx body (e.g. `204 No Content`) when parsing JSON (`responseType: 'json'`)
   * (also for an empty error body with `throwHttpErrors: false`):
   * - `'error'` (default in 1.x): rejects with `HttpJsonParseError`, as `JSON.parse('')` fails
   * - `'undefined'`: resolves `undefined`
   *
   * The default becomes `'undefined'` in 2.0.
   *
   * @example
   * ```typescript
   * await client.fetch({ method: 'DELETE', url: '/api/items/1', emptyBody: 'undefined' }); // undefined on 204
   * ```
   */
  emptyBody?: 'error' | 'undefined';

  /**
   * Whether `fetch()` rejects with `HttpError` on a non-2xx response. Default: `true`.
   *
   * With `false`, a 4xx/5xx response is resolved like a 2xx one: read as `responseType` and returned as `observe` asks.
   * Use `observe: 'response'` to get the status with the body, or `observe: 'raw'` for the native `Response`.
   * - `retry` still applies: a retryable status is retried, and only the last response is resolved.
   * - The body is parsed as usual: a non-JSON error body with `responseType: 'json'` rejects with `HttpJsonParseError`
   *   (use `responseType: 'text'` or `observe: 'raw'` if error bodies may not be JSON), and an empty one follows `emptyBody`.
   * - Network errors, timeouts and aborts still reject.
   *
   * Only for `fetch()`: `fetchStream()` and `sse()` always report HTTP errors through `onError`.
   *
   * @example
   * ```typescript
   * const res = await client.fetch<User | ApiError>({ method: 'GET', url: '/api/users/1', observe: 'response', throwHttpErrors: false });
   * if (res.status === 404) showNotFound();
   * else render(res.data as User);
   * ```
   */
  throwHttpErrors?: boolean;

  /**
   * Retries failed attempts: `true` for the defaults, a number for the maximum number of retries, `HttpRetryOptions`, or `false`
   * to turn off the client's default. By default only idempotent methods are retried, after a network error or a
   * 408/425/429/500/502/503/504 response, with exponential backoff (or the server's `Retry-After`).
   * Each attempt runs the interceptors again; `timeout` covers all attempts.
   *
   * @example
   * ```typescript
   * await client.fetch({ method: 'GET', url: '/api/report', retry: 3 });
   * ```
   */
  retry?: HttpRetry;

  /** Upload progress callback (browser: XMLHttpRequest, server: limited support) */
  onUploadProgress?: (progress: HttpProgressEvent) => void;

  /** Download progress callback */
  onDownloadProgress?: (progress: HttpProgressEvent) => void;
}
