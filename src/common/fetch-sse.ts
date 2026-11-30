import {
  executeFetch,
  executeInterceptorChain,
  invokeCallback,
  createRequestContext,
  mergeInterceptors,
  createStatusError,
  toHttpError,
  startDeadline,
} from './fetch-common';
import { RetryPolicy, RETRY_DEFAULTS } from './retry-policy';
import { SseParser } from './sse-parser';
import { deleteHeader, findHeaderName, hasHeader } from './headers';
import { HttpInterceptorFn, HttpSseRequest, HttpError, SseEvent } from './types';


/**
 * Options for the {@link fetchSse} function.
 */
export interface FetchSseOptions {
  /** Interceptors applied to SSE requests made through this function */
  globalInterceptors?: Array<HttpInterceptorFn>;
  /** Base URL prepended to relative request URLs */
  baseUrl?: string;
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
export function fetchSse<T = any>(
  request: HttpSseRequest,
  options?: FetchSseOptions
): void {
  // Parse configuration with defaults
  const parseJson = request.parseJson ?? false;
  const stripOptionalSpace = request.stripOptionalSpace ?? true;
  const maxEventSize = request.maxEventSize;
  const autoReconnect = request.autoReconnect ?? false;

  // === Connection State ===
  // These variables maintain state across reconnection attempts
  let abortController: AbortController | null = null;
  let isAborted = false;  // True when user explicitly aborts
  // For resumable connections: seeded from a user-provided Last-Event-ID header (any casing)
  const userLastEventIdHeader = findHeaderName(request.headers ?? {}, 'Last-Event-ID');
  let lastEventId = userLastEventIdHeader ? request.headers![userLastEventIdHeader] : '';
  let retryTimer: ReturnType<typeof setTimeout> | null = null;
  let currentReader: ReadableStreamDefaultReader<Uint8Array> | null = null;
  let isFinished = false;  // True once onComplete has been called (it is called at most once)

  // Initialize retry policy with exponential backoff
  // Uses jitter to prevent thundering herd when many clients reconnect simultaneously
  const retryPolicy = new RetryPolicy({
    maxRetries: request.retryPolicy?.maxRetries ?? 0,  // 0 = unlimited
    initialInterval: request.retryPolicy?.initialInterval ?? RETRY_DEFAULTS.INITIAL_INTERVAL,
    maxInterval: request.retryPolicy?.maxInterval ?? RETRY_DEFAULTS.MAX_INTERVAL,
    backoffMultiplier: request.retryPolicy?.backoffMultiplier ?? RETRY_DEFAULTS.BACKOFF_MULTIPLIER,
    jitter: request.retryPolicy?.jitter ?? RETRY_DEFAULTS.JITTER,
  });

  // An already-aborted signal means there is nothing to do
  if (request.signal?.aborted) return;

  // Listen to external abort signal (user's AbortController); removed in finish()
  request.signal?.addEventListener('abort', cleanup, { once: true });

  /**
   * Cleans up all resources and stops reconnection attempts.
   * Called when user aborts or when max retries exceeded.
   */
  function cleanup() {
    isAborted = true;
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
    request.signal?.removeEventListener('abort', cleanup);
    invokeCallback(request.onComplete, request.onError);
  }

  /**
   * Schedules a reconnection attempt after the appropriate delay.
   * Respects max retries and uses exponential backoff with jitter.
   * Without autoReconnect, the connection is finished instead.
   */
  function scheduleReconnect() {
    if (isAborted) return;

    if (!autoReconnect) {
      finish();
      return;
    }

    if (!retryPolicy.shouldRetry()) {
      request.onError?.(new HttpError(0, `Maximum retry attempts (${retryPolicy.getRetryCount()}) reached`));
      finish();
      return;
    }

    retryTimer = setTimeout(connect, retryPolicy.getNextInterval());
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
    const headers = { ...request.headers };
    // Send Last-Event-ID for resumable connections (replacing the user's header, whatever its casing)
    deleteHeader(headers, 'Last-Event-ID');
    if (lastEventId) headers['Last-Event-ID'] = lastEventId;
    // Request SSE content type
    if (!hasHeader(headers, 'Accept')) headers['Accept'] = 'text/event-stream';

    // Flags for interceptors
    const context = createRequestContext(request, { streaming: true, sse: true }, options?.baseUrl, headers);
    const interceptors = mergeInterceptors(options?.globalInterceptors, request.interceptors);

    // Execute request through interceptor chain
    // The context actually sent (interceptors may replace it), for error details
    let sentContext = context;
    // Aborts with the connection, or when `timeout` expires before the response headers arrive
    const deadline = startDeadline(abortController.signal, request.timeout);
    executeInterceptorChain(context, interceptors, (ctx) => {
      sentContext = ctx;
      return executeFetch(ctx, deadline.signal);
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
          finish();
          return;
        }

        // Handle HTTP errors
        if (!response.ok) {
          // Releases the body (it is not read)
          const error = await createStatusError(response, sentContext, false);
          if (isAborted) return;
          request.onError?.(error);
          scheduleReconnect();
          return;
        }

        // Validate Content-Type per SSE spec
        const contentType = response.headers.get('Content-Type');
        if (contentType && !contentType.toLowerCase().includes('text/event-stream')) {
          response.response.body?.cancel().catch(() => {});
          request.onError?.(new HttpError(0, `Invalid Content-Type for SSE: ${contentType}`, undefined, {
            url: sentContext.url,
            method: sentContext.method,
            statusText: response.statusText,
            headers: response.headers,
          }));
          // Per SSE spec: wrong content-type = fail without retry
          finish();
          return;
        }

        if (!response.response.body) {
          request.onError?.(new HttpError(0, 'No response body', undefined, { url: sentContext.url, method: sentContext.method }));
          scheduleReconnect();
          return;
        }

        // Connection successful - reset retry counter
        retryPolicy.reset();
        currentReader = response.response.body.getReader();

        // Start parsing SSE events from the stream
        void readSseStream<T>(
          currentReader,
          { parseJson, stripOptionalSpace, maxEventSize },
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
            request.onError?.(error);
            scheduleReconnect();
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
          request.onError?.(deadline.error(sentContext, error));
          scheduleReconnect();
          return;
        }
        if (error.name === 'AbortError') return;
        request.onError?.(toHttpError(error, sentContext));
        scheduleReconnect();
      });
  }

  // Start initial connection
  connect();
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
  config: { parseJson: boolean; stripOptionalSpace: boolean; maxEventSize?: number },
  onEvent: (event: SseEvent<T>) => void,
  onError: (error: Error) => void,
  onComplete: () => void
): Promise<void> {
  const parser = new SseParser<T>(config);
  parser.onEvent = onEvent;

  // Each chunk may contain partial events, complete events, or multiple events
  try {
    while (true) {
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
