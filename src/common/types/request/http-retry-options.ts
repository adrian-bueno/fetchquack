import type { HttpError } from '../error';

/**
 * Retry settings for `fetch()` (the `retry` option of a request or of the client).
 * All fields are optional; see `FETCH_RETRY_DEFAULTS` for the defaults.
 *
 * By default only idempotent methods are retried, after a network error or one of the `statusCodes`.
 * Aborts, timeouts, JSON parse errors and requests with a `ReadableStream` body are never retried.
 *
 * @example
 * ```typescript
 * await client.fetch({
 *   method: 'GET',
 *   url: '/api/report',
 *   retry: { maxRetries: 3, onRetry: ({ attempt, delay }) => console.log(`retry ${attempt} in ${delay} ms`) },
 * });
 * ```
 */
export interface HttpRetryOptions {
  /** Maximum number of retries after the first attempt. Default: 2 */
  maxRetries?: number;
  /** Methods that are retried (case-insensitive). Default: the idempotent `GET`, `HEAD`, `OPTIONS`, `PUT` and `DELETE` */
  methods?: readonly string[];
  /** Response statuses that are retried. Default: 408, 425, 429, 500, 502, 503, 504 */
  statusCodes?: readonly number[];
  /** Delay before the first retry, in ms. Default: 300 */
  initialInterval?: number;
  /** Maximum delay between retries, in ms. Default: 10000 */
  maxInterval?: number;
  /** Multiplier applied to the delay after each retry. Default: 2 */
  backoffMultiplier?: number;
  /** Random extra delay, as a fraction (0–1) of each delay. Default: 0.2 */
  jitterRatio?: number;
  /**
   * A `Retry-After` response header (seconds or an HTTP date) replaces the computed delay. If it asks for more than this, in ms,
   * the request is not retried. Default: 60000
   */
  maxRetryAfter?: number;
  /**
   * Replaces the default decision (`methods`, `statusCodes`, network errors). Still limited by `maxRetries`; aborts, timeouts,
   * JSON parse errors and `ReadableStream` bodies are never retried.
   */
  shouldRetry?: (context: HttpRetryContext) => boolean;
  /** Called before each retry, with its attempt number, the delay before it and the error that caused it */
  onRetry?: (event: HttpRetryEvent) => void;
}

/**
 * Passed to `HttpRetryOptions.shouldRetry`.
 */
export interface HttpRetryContext {
  /** The retry that would happen (1 for the first retry) */
  attempt: number;
  /** The failure: an `HttpError` with the response `statusCode`, or `statusCode` 0 for a network error */
  error: HttpError;
  /** The request method */
  method: string;
  /** The request URL (with `baseUrl` and `query`) */
  url: string;
}

/**
 * Passed to `HttpRetryOptions.onRetry` before each retry.
 */
export interface HttpRetryEvent {
  /** Retry number (1 for the first retry) */
  attempt: number;
  /** Delay before the retry, in ms (backoff and jitter, or `Retry-After`) */
  delay: number;
  /** The error that caused the retry */
  error: HttpError;
}

/**
 * The `retry` option: `true` for the defaults, a number for the maximum number of retries, settings, or `false` / `0` for no retry.
 */
export type HttpRetry = boolean | number | HttpRetryOptions;
