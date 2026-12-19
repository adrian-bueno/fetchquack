import type { HttpInterceptorContext } from '../interceptor';

/**
 * Sends a request and resolves its response: the last step of every request, after the interceptor chain.
 * The default transport is the native `fetch` (or the platform's progress transport when progress callbacks are set).
 *
 * A custom transport replaces only that step: interceptors, `timeout`, `retry`, the status check, body parsing,
 * streaming and SSE parsing/reconnection work exactly as with the network. Typical uses: a mock server in unit tests,
 * or routing requests through another `fetch` implementation.
 *
 * - `context` is the final request, after every interceptor. `context.body` is the request body as given
 *   (plain objects are **not** serialized to JSON) and `context.headers` already holds the computed `Content-Type`.
 * - `signal` aborts when the request is cancelled or times out. A transport that ignores it still stops the request:
 *   the library rejects with the abort as soon as `signal` fires. Honor it anyway to stop pending work (timers, streams).
 * - Resolve every HTTP response, non-2xx included (the library turns those into `HttpError`). Reject only for
 *   network-level failures: those become `HttpError` with `statusCode` 0, and `retry` treats them as network errors.
 *
 * Progress callbacks (`onUploadProgress`, `onDownloadProgress`) are not called for requests sent through a custom transport.
 *
 * @example
 * ```typescript
 * // Answer every request locally
 * const client = new HttpClient({
 *   transport: async (context) => Response.json({ url: context.url, method: context.method }),
 * });
 * ```
 */
export type HttpTransport = (context: HttpInterceptorContext, signal: AbortSignal | undefined) => Promise<Response>;
