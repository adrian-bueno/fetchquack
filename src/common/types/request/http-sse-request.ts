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

  /** Event callback - receives each parsed SSE event */
  onEvent?: (event: SseEvent<T>) => void;

  /** Error callback - receives connection and parse errors */
  onError?: (error: Error) => void;

  /** Completion callback - called on normal stream end */
  onComplete?: () => void;
}

/**
 * Request for `sseIterable()`: an {@link HttpSseRequest} without `onEvent`, `onError` and `onComplete` (events are read with `for await`).
 * Errors that end the connection are thrown by the loop; with `autoReconnect`, errors it recovers from are not.
 */
export type HttpSseIterableRequest<T = any> = Omit<HttpSseRequest<T>, 'onEvent' | 'onError' | 'onComplete'>;
