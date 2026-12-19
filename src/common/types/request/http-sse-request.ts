import type { HttpRequestBase } from './http-request-base';
import type { RetryPolicyConfig } from './retry-policy-config';
import type { SseEvent } from './sse-event';

/**
 * Configuration for Server-Sent Events (SSE) connections.
 *
 * Used with `HttpClient.sse()` for real-time event streaming.
 * Supports automatic reconnection with exponential backoff and
 * Last-Event-ID tracking for resumable connections.
 *
 * **Key features:**
 * - Auto-reconnect with configurable retry policy
 * - Last-Event-ID tracking for missed event recovery
 * - Server-sent retry interval support
 * - JSON parsing of event data
 *
 * @typeParam T - Type of the event `data` (when `parseJson` is true). `sse<T>()` uses it to type `onEvent`.
 *
 * @example
 * ```typescript
 * // Basic SSE connection
 * const abort = await client.sse({
 *   method: 'GET',
 *   url: '/api/events',
 *   onEvent: (event) => {
 *     console.log(`${event.event}: ${event.data}`);
 *   }
 * });
 *
 * // With auto-reconnect and JSON parsing
 * await client.sse<NotificationEvent>({
 *   method: 'GET',
 *   url: '/api/notifications',
 *   parseJson: true,
 *   autoReconnect: true,
 *   retryPolicy: {
 *     maxRetries: 10,
 *     initialInterval: 1000,
 *     maxInterval: 30000,
 *     backoffMultiplier: 2
 *   },
 *   onEvent: (event) => showNotification(event.data),
 *   onError: (err) => console.error('SSE error:', err)
 * });
 *
 * // Cancel connection
 * abort();
 * ```
 */
export interface HttpSseRequest<T = any> extends HttpRequestBase {
  /** Parse event data as JSON. Default: false (data is string) */
  parseJson?: boolean;

  /**
   * Strip optional space after colon in SSE fields.
   * SSE spec allows "data: value" or "data:value".
   * Default: true (normalize to consistent format)
   */
  stripOptionalSpace?: boolean;

  /**
   * Maximum size, in characters, of a single SSE line and of one event's data.
   * Larger events are reported through `onError` (and the connection is closed) instead of
   * being buffered without limit. Default: 16 MiB (16777216 characters)
   */
  maxEventSize?: number;

  /** Enable automatic reconnection on disconnect. Default: false */
  autoReconnect?: boolean;

  /** Retry policy for reconnection (exponential backoff, limits) */
  retryPolicy?: RetryPolicyConfig;

  /**
   * With `autoReconnect`, decides whether a non-2xx response is worth reconnecting for. Return `false` to end the
   * connection instead (the `HttpError` goes to `onError`, then `onComplete` is called). Default: every status reconnects.
   *
   * @example
   * ```typescript
   * // Don't retry client errors such as 401 or 404
   * retryOnStatus: (status) => status >= 500 || status === 429
   * ```
   */
  retryOnStatus?: (status: number) => boolean;

  /**
   * Called each time a connection opens (a 2xx `text/event-stream` response), before its events are read.
   * `reconnected` is `true` for every connection after the first one.
   *
   * @example
   * ```typescript
   * onOpen: ({ reconnected }) => setStatus(reconnected ? 'Reconnected' : 'Connected')
   * ```
   */
  onOpen?: (event: HttpSseOpenEvent) => void;

  /**
   * With `autoReconnect`, called each time a reconnection is scheduled, with the attempt number (1, 2, …, reset once a
   * connection opens), the delay before it in ms, and the error that caused it (`undefined` when the server just closed the stream).
   *
   * @example
   * ```typescript
   * onRetry: ({ attempt, delay }) => setStatus(`Reconnecting in ${Math.round(delay / 1000)} s (attempt ${attempt})`)
   * ```
   */
  onRetry?: (event: HttpSseRetryEvent) => void;

  /** Event callback - receives each parsed SSE event */
  onEvent?: (event: SseEvent<T>) => void;

  /** Error callback - receives connection and parse errors */
  onError?: (error: Error) => void;

  /** Completion callback - called on normal stream end */
  onComplete?: () => void;
}

/**
 * Passed to `onOpen` when an SSE connection opens.
 */
export interface HttpSseOpenEvent {
  /** HTTP status code (2xx) */
  status: number;
  /** HTTP status text (may be empty) */
  statusText: string;
  /** Response headers */
  headers: Headers;
  /** Final URL of the response, or the requested URL */
  url: string;
  /** `false` for the first connection, `true` for reconnections */
  reconnected: boolean;
}

/**
 * Passed to `onRetry` when a reconnection is scheduled.
 */
export interface HttpSseRetryEvent {
  /** Reconnection attempt number since the last successful connection (starts at 1) */
  attempt: number;
  /** Delay before the reconnection, in ms (backoff and jitter included) */
  delay: number;
  /** The error that caused the reconnection, or `undefined` when the server closed the stream */
  error?: Error;
}

/**
 * Request for `sseIterable()`: an {@link HttpSseRequest} without `onEvent`, `onError` and `onComplete` (events are read with `for await`).
 * Errors that end the connection are thrown by the loop; with `autoReconnect`, errors it recovers from are not.
 */
export type HttpSseIterableRequest<T = any> = Omit<HttpSseRequest<T>, 'onEvent' | 'onError' | 'onComplete'>;
