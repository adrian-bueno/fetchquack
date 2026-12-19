import {
  executeTransport,
  executeInterceptorChain,
  invokeCallback,
  createRequestContext,
  mergeInterceptors,
  createStatusError,
  toHttpError,
  startDeadline,
  createStreamControl,
  reportCallbackError,
  type StreamHooks,
} from './fetch-common';
import { RetryPolicy } from './retry-policy';
import { SseParser } from './sse-parser';
import { deleteHeader, findHeaderName, hasHeader, toHeaderRecord } from './headers';
import { type HttpInterceptorFn, type HttpSseRequest, type HttpStreamHandle, type HttpTransport, HttpError, type SseEvent } from './types';

/**
 * Options for the {@link fetchSse} function.
 */
export interface FetchSseOptions {
  /** Interceptors applied to SSE requests made through this function */
  globalInterceptors?: Array<HttpInterceptorFn>;
  /** Base URL prepended to relative request URLs */
  baseUrl?: string;
  /** Sends the requests instead of the native `fetch` (see {@link HttpTransport}) */
  transport?: HttpTransport;
}

/**
 * Connects to a Server-Sent Events (SSE) endpoint.
 *
 * This is a lower-level function. For most use cases, prefer using `HttpClient.sse()`.
 *
 * Implements the SSE protocol (W3C EventSource) with additional features:
 * - Support for any HTTP method (not just GET like native EventSource)
 * - Request body support for POST/PUT endpoints
 * - Interceptor chain for authentication, logging, etc.
 * - Automatic reconnection with configurable exponential backoff
 * - Last-Event-ID tracking for resumable connections
 *
 * **SSE Event Format:**
 * ```
 * id: 123
 * event: message
 * data: {"text": "hello"}
 * retry: 5000
 * ```
 *
 * @typeParam T - Expected type of event data (when parseJson is true)
 * @param request - SSE request configuration
 * @param options - Global options including interceptors
 * @returns A handle: `close()` closes the connection (no reconnect), `done` resolves once it has ended for good
 *
 * @example
 * ```typescript
 * const controller = new AbortController();
 *
 * fetchSse({
 *   method: 'GET',
 *   url: '/api/events',
 *   autoReconnect: true,
 *   parseJson: true,
 *   signal: controller.signal,
 *   onEvent: (event) => {
 *     console.log(`[${event.event}] ${event.id}: ${event.data}`);
 *   },
 *   onError: (error) => console.error(error),
 *   onComplete: () => console.log('Disconnected')
 * });
 *
 * // Close connection
 * controller.abort();
 * ```
 */
export function fetchSse<T = any>(request: HttpSseRequest<T>, options?: FetchSseOptions): HttpStreamHandle {
  return runSse(request, options);
}

/**
 * {@link fetchSse}, with internal hooks (end of the connection, backpressure).
 * @internal
 */
export function runSse<T = any>(request: HttpSseRequest<T>, options?: FetchSseOptions, hooks: StreamHooks = {}): HttpStreamHandle {
  // Parse configuration with defaults
  const parseJson = request.parseJson ?? false;
  const stripOptionalSpace = request.stripOptionalSpace ?? true;
  const maxEventSize = request.maxEventSize;
  const autoReconnect = request.autoReconnect ?? false;

  // === Connection State ===
  // These variables maintain state across reconnection attempts
  let abortController: AbortController | null = null;
  let isAborted = false; // True when user explicitly aborts
  // For resumable connections: seeded from a user-provided Last-Event-ID header (any casing)
  const requestHeaders = toHeaderRecord(request.headers);
  const userLastEventIdHeader = findHeaderName(requestHeaders, 'Last-Event-ID');
  let lastEventId = userLastEventIdHeader ? requestHeaders[userLastEventIdHeader] : '';
  let retryTimer: ReturnType<typeof setTimeout> | null = null;
  let currentReader: ReadableStreamDefaultReader<Uint8Array> | null = null;
  let isFinished = false; // True once onComplete has been called (it is called at most once)

  // Follows the user's signal and close(); settles `done`
  const control = createStreamControl(request.signal, hooks.onEnd);
  // The error of the latest failed connection attempt, cleared when a connection opens (the error that ends the connection, if any)
  let lastError: Error | undefined;
  // Whether a connection has opened before (for onOpen's `reconnected`)
  let hasOpened = false;
  /** Reports a connection error to onError and remembers it */
  function reportError(error: Error) {
    lastError = error;
    request.onError?.(error);
  }

  // Initialize retry policy with exponential backoff
  // Uses jitter to prevent thundering herd when many clients reconnect simultaneously
  // (RetryPolicy applies the RETRY_DEFAULTS for missing options)
  const retryPolicy = new RetryPolicy(request.retryPolicy);

  // An already-aborted signal means there is nothing to do
  if (control.signal.aborted) {
    control.end();
    return control.handle;
  }

  // The user's signal and close() both abort control.signal
  control.signal.addEventListener('abort', cleanup, { once: true });

  /**
   * Cleans up all resources and stops reconnection attempts.
   * Called when the user aborts or closes the connection.
   */
  function cleanup() {
    isAborted = true;
    control.end();
    if (retryTimer) {
      clearTimeout(retryTimer);
      retryTimer = null;
    }
    // Cancel reader before aborting controller to prevent Deno resource leaks
    const reader = currentReader;
    currentReader = null;
    reader?.cancel().catch(() => {});
    abortController?.abort();
  }

  /**
   * Ends the SSE connection for good (no more reconnects) and calls onComplete once.
   * Not called when the user aborts.
   */
  function finish() {
    if (isFinished || isAborted) return;
    isFinished = true;
    control.signal.removeEventListener('abort', cleanup);
    invokeCallback(request.onComplete, request.onError);
    control.end(lastError);
  }

  /**
   * Schedules a reconnection attempt after the appropriate delay.
   * Respects max retries and uses exponential backoff with jitter.
   * Without autoReconnect, the connection is finished instead.
   */
  function scheduleReconnect(cause?: Error) {
    if (isAborted) return;

    if (!autoReconnect) {
      finish();
      return;
    }

    if (!retryPolicy.shouldRetry()) {
      reportError(new HttpError(0, `Maximum retry attempts (${retryPolicy.getRetryCount()}) reached`));
      finish();
      return;
    }

    const delay = retryPolicy.getNextInterval();
    invokeCallback(request.onRetry, request.onError, { attempt: retryPolicy.getRetryCount(), delay, error: cause });
    // onRetry may have closed the connection
    if (isAborted) return;
    retryTimer = setTimeout(connect, delay);
  }

  /**
   * Whether a non-2xx status reconnects (`retryOnStatus`, default: yes). If `retryOnStatus` throws, the exception goes to onError
   * and the connection is not retried.
   */
  function shouldRetryStatus(status: number): boolean {
    if (!request.retryOnStatus) return true;
    try {
      return request.retryOnStatus(status);
    } catch (error) {
      reportCallbackError(error, request.onError);
      return false;
    }
  }

  /**
   * Establishes connection to the SSE endpoint.
   * Called initially and on each reconnection attempt.
   */
  function connect() {
    if (isAborted) return;

    // Abort previous connection attempt if still pending
    abortController?.abort();
    abortController = new AbortController();

    // Build headers with SSE-specific values
    const headers = { ...requestHeaders };
    // Send Last-Event-ID for resumable connections (replacing the user's header, whatever its casing)
    deleteHeader(headers, 'Last-Event-ID');
    if (lastEventId) headers['Last-Event-ID'] = lastEventId;
    // Request SSE content type
    if (!hasHeader(headers, 'Accept')) headers.Accept = 'text/event-stream';

    // Flags for interceptors
    const context = createRequestContext(request, 'sse', options?.baseUrl, headers);
    const interceptors = mergeInterceptors(options?.globalInterceptors, request.interceptors);

    // Execute request through interceptor chain
    // The context actually sent (interceptors may replace it), for error details
    let sentContext = context;
    // Aborts with the connection, or when `timeout` expires before the response headers arrive
    const deadline = startDeadline(abortController.signal, request.timeout);
    executeInterceptorChain(context, interceptors, (ctx) => {
      sentContext = ctx;
      return executeTransport(ctx, deadline.signal, options?.transport);
    })
      .then(async (response) => {
        // The response has started: the timeout no longer applies
        deadline.clear();
        // Check if aborted while waiting for response
        if (isAborted) {
          response.response.body?.cancel().catch(() => {});
          return;
        }

        // 204 No Content = the server asks the client to stop reconnecting
        if (response.status === 204) {
          response.response.body?.cancel().catch(() => {});
          lastError = undefined;
          finish();
          return;
        }

        // Handle HTTP errors
        if (!response.ok) {
          // Releases the body (it is not read)
          const error = await createStatusError(response, sentContext, false);
          if (isAborted) return;
          reportError(error);
          if (!shouldRetryStatus(response.status)) {
            finish();
            return;
          }
          scheduleReconnect(error);
          return;
        }

        // Validate Content-Type per SSE spec
        const contentType = response.headers.get('Content-Type');
        if (contentType && !contentType.toLowerCase().includes('text/event-stream')) {
          response.response.body?.cancel().catch(() => {});
          reportError(
            new HttpError(0, `Invalid Content-Type for SSE: ${contentType}`, undefined, {
              url: sentContext.url,
              method: sentContext.method,
              statusText: response.statusText,
              headers: response.headers,
            })
          );
          // Per SSE spec: wrong content-type = fail without retry
          finish();
          return;
        }

        if (!response.response.body) {
          const error = new HttpError(0, 'No response body', undefined, { url: sentContext.url, method: sentContext.method });
          reportError(error);
          scheduleReconnect(error);
          return;
        }

        // Connection successful - reset retry counter
        retryPolicy.reset();
        lastError = undefined;
        currentReader = response.response.body.getReader();
        const reconnected = hasOpened;
        hasOpened = true;
        invokeCallback(request.onOpen, request.onError, {
          status: response.status,
          statusText: response.statusText,
          headers: response.headers,
          url: response.response.url || sentContext.url,
          reconnected,
        });
        // onOpen may have closed the connection (cleanup() cancelled the reader)
        if (isAborted) return;

        // Start parsing SSE events from the stream
        void readSseStream<T>(
          currentReader,
          { parseJson, stripOptionalSpace, maxEventSize, beforeRead: hooks.beforeRead },
          (event) => {
            // Track event ID for resumable connections (an empty id field resets it)
            if (event.id !== undefined) lastEventId = event.id;
            // Server can override retry interval
            if (event.retry !== undefined) retryPolicy.setCustomInterval(event.retry);
            // User callback is isolated: its exceptions go to onError, the connection is not affected
            invokeCallback(request.onEvent, request.onError, event);
          },
          (error) => {
            currentReader = null;
            if (isAborted) return;
            reportError(error);
            scheduleReconnect(error);
          },
          () => {
            // Stream ended normally - server closed connection
            currentReader = null;
            if (isAborted) return;
            scheduleReconnect();
          }
        );
      })
      .catch((error) => {
        deadline.clear();
        if (isAborted) return;
        if (deadline.timedOut()) {
          // A connection attempt that timed out is a failed attempt: report it and reconnect if enabled
          const timeoutError = deadline.error(sentContext, error);
          reportError(timeoutError);
          scheduleReconnect(timeoutError);
          return;
        }
        if (error.name === 'AbortError') return;
        const httpError = toHttpError(error, sentContext);
        reportError(httpError);
        scheduleReconnect(httpError);
      });
  }

  // Start initial connection
  connect();
  return control.handle;
}

/**
 * Reads and parses an SSE stream using the SseParser.
 *
 * Feeds raw bytes to the parser which handles:
 * - Line-based parsing per SSE spec
 * - Field extraction (event, data, id, retry)
 * - Multi-line data concatenation
 * - Optional JSON parsing of data field
 *
 * @param reader - Stream reader to read from
 * @param config - Parser configuration
 * @param onEvent - Called for each complete event
 * @param onError - Called on stream read errors
 * @param onComplete - Called when stream ends
 */
async function readSseStream<T>(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  config: { parseJson: boolean; stripOptionalSpace: boolean; maxEventSize?: number; beforeRead?: () => Promise<void> | undefined },
  onEvent: (event: SseEvent<T>) => void,
  onError: (error: Error) => void,
  onComplete: () => void
): Promise<void> {
  const parser = new SseParser<T>(config);
  parser.onEvent = onEvent;

  // Each chunk may contain partial events, complete events, or multiple events
  try {
    while (true) {
      // Backpressure from an async iterator: wait until the consumer has taken the events already parsed
      await config.beforeRead?.();
      const { done, value } = await reader.read();
      if (done) {
        // Stream ended - flush any remaining buffered data
        parser.finish();
        break;
      }
      // Feed bytes to parser - it will emit events via onEvent callback
      parser.feedBytes(value);
    }
  } catch (error) {
    // Stop downloading (e.g. after exceeding maxEventSize) and release the connection
    reader.cancel().catch(() => {});
    onError(error instanceof HttpError ? error : new HttpError(0, 'Stream read failed', error as Error));
    return;
  }

  onComplete();
}
