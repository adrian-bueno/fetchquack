import { RetryPolicy } from './retry-policy';
import {
  type HttpError,
  HttpAbortError,
  HttpJsonParseError,
  HttpTimeoutError,
  type HttpInterceptorContext,
  type HttpRetry,
  type HttpRetryOptions,
} from './types';

/**
 * Default retry settings of `fetch()` (see `HttpRetryOptions`).
 */
export const FETCH_RETRY_DEFAULTS = {
  MAX_RETRIES: 2,
  METHODS: ['GET', 'HEAD', 'OPTIONS', 'PUT', 'DELETE'] as readonly string[],
  STATUS_CODES: [408, 425, 429, 500, 502, 503, 504] as readonly number[],
  INITIAL_INTERVAL: 300,
  MAX_INTERVAL: 10000,
  BACKOFF_MULTIPLIER: 2,
  JITTER_RATIO: 0.2,
  MAX_RETRY_AFTER: 60000,
} as const;

/**
 * Retry state of one `fetch()` call.
 * @internal
 */
export interface FetchRetry {
  /** The delay before the next retry, or `undefined` when the failure must not be retried */
  nextDelay(
    attempt: number,
    error: HttpError,
    context: HttpInterceptorContext,
    failure: { networkError: boolean; responseHeaders?: Headers }
  ): number | undefined;
  options: HttpRetryOptions;
}

/**
 * Resolves the `retry` option of a call, or `undefined` when it doesn't retry.
 * @param retry - The request's option, or the client's when the request has none
 * @param body - The request body (a `ReadableStream` can't be sent twice)
 * @internal
 */
export function createFetchRetry(retry: HttpRetry | undefined, body: unknown): FetchRetry | undefined {
  if (!retry) return undefined;
  if (typeof ReadableStream !== 'undefined' && body instanceof ReadableStream) return undefined;
  const options: HttpRetryOptions = retry === true ? {} : typeof retry === 'number' ? { maxRetries: retry } : retry;
  const maxRetries = options.maxRetries ?? FETCH_RETRY_DEFAULTS.MAX_RETRIES;
  if (!(maxRetries > 0)) return undefined;
  const methods = (options.methods ?? FETCH_RETRY_DEFAULTS.METHODS).map((method) => method.toUpperCase());
  const statusCodes = options.statusCodes ?? FETCH_RETRY_DEFAULTS.STATUS_CODES;
  const maxRetryAfter = options.maxRetryAfter ?? FETCH_RETRY_DEFAULTS.MAX_RETRY_AFTER;
  const backoff = new RetryPolicy({
    maxRetries: 0,
    initialInterval: options.initialInterval ?? FETCH_RETRY_DEFAULTS.INITIAL_INTERVAL,
    maxInterval: options.maxInterval ?? FETCH_RETRY_DEFAULTS.MAX_INTERVAL,
    backoffMultiplier: options.backoffMultiplier ?? FETCH_RETRY_DEFAULTS.BACKOFF_MULTIPLIER,
    jitterRatio: options.jitterRatio ?? FETCH_RETRY_DEFAULTS.JITTER_RATIO,
  });

  return {
    options,
    nextDelay(attempt, error, context, { networkError, responseHeaders }) {
      if (attempt >= maxRetries) return undefined;
      // Nothing left to wait for, or retrying would not change the outcome
      if (error instanceof HttpAbortError || error instanceof HttpTimeoutError || error instanceof HttpJsonParseError) return undefined;
      const retryable = options.shouldRetry
        ? options.shouldRetry({ attempt: attempt + 1, error, method: context.method, url: context.url })
        : methods.includes(context.method.toUpperCase()) &&
          (networkError || (error.statusCode > 0 && statusCodes.includes(error.statusCode)));
      if (!retryable) return undefined;

      const delay = backoff.getNextInterval();
      const retryAfter = parseRetryAfter(responseHeaders?.get('Retry-After'));
      if (retryAfter === undefined) return delay;
      return retryAfter > maxRetryAfter ? undefined : retryAfter;
    },
  };
}

/**
 * Parses a `Retry-After` header: delay-seconds or an HTTP date. Returns the delay in ms, or `undefined` if absent or invalid.
 * @internal
 */
export function parseRetryAfter(value: string | null | undefined): number | undefined {
  if (value == null) return undefined;
  const trimmed = value.trim();
  if (/^\d+$/.test(trimmed)) return Number(trimmed) * 1000;
  const date = Date.parse(trimmed);
  return Number.isNaN(date) ? undefined : Math.max(0, date - Date.now());
}

/**
 * Waits `ms`, or rejects with the signal's reason when it aborts first.
 * @internal
 */
export function waitForRetry(ms: number, signal: AbortSignal | undefined): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason);
      return;
    }
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal?.reason);
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}
