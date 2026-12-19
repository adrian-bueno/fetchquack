import {
  executeTransport,
  executeInterceptorChain,
  invokeCallback,
  createRequestContext,
  mergeInterceptors,
  createStatusError,
  toHttpError,
  isAbortError,
  startDeadline,
  createStreamControl,
  type StreamHooks,
} from './fetch-common';
import { type HttpInterceptorFn, type HttpStreamHandle, type HttpStreamRequest, type HttpTransport, HttpError } from './types';

/**
 * Options for the {@link fetchHttpStream} function.
 */
export interface FetchHttpStreamOptions {
  /** Interceptors applied to all requests made through this function */
  globalInterceptors?: Array<HttpInterceptorFn>;
  /** Base URL prepended to relative request URLs */
  baseUrl?: string;
  /** Sends the requests instead of the native `fetch` (see {@link HttpTransport}) */
  transport?: HttpTransport;
}

/**
 * Sends an HTTP request and streams the response body as chunks.
 *
 * This is a lower-level function. For most use cases, prefer using `HttpClient.fetchStream()`.
 *
 * Unlike `fetchHttp()`, this function is callback-based and processes data as it arrives,
 * making it suitable for large responses or real-time data processing.
 *
 * **Chunk types:**
 * - `decodeToString: true` → Chunks delivered as strings (UTF-8 decoded)
 * - `decodeToString: false` (default) → Chunks delivered as Uint8Array
 *
 * @param request - Request configuration with streaming callbacks
 * @param options - Global options including interceptors
 * @returns A handle: `close()` stops the stream, `done` resolves once it has ended
 *
 * @example
 * ```typescript
 * const controller = new AbortController();
 *
 * fetchHttpStream({
 *   method: 'GET',
 *   url: '/api/stream',
 *   decodeToString: true,
 *   signal: controller.signal,
 *   onData: (chunk) => process(chunk),
 *   onComplete: () => console.log('Done'),
 *   onError: (err) => console.error(err)
 * });
 * ```
 */
export function fetchHttpStream(request: HttpStreamRequest, options?: FetchHttpStreamOptions): HttpStreamHandle {
  return runHttpStream(request, options);
}

/**
 * {@link fetchHttpStream}, with internal hooks (end of stream, backpressure).
 * @internal
 */
export function runHttpStream(request: HttpStreamRequest, options?: FetchHttpStreamOptions, hooks: StreamHooks = {}): HttpStreamHandle {
  // Follows the user's signal and close(); settles `done`
  const control = createStreamControl(request.signal, hooks.onEnd);
  const signal = control.signal;
  const fail = (error: Error) => {
    request.onError?.(error);
    control.end(error);
  };

  // Build request context for the interceptor chain (`streaming` lets interceptors detect streaming requests)
  const context = createRequestContext(request, 'stream', options?.baseUrl);
  const interceptors = mergeInterceptors(options?.globalInterceptors, request.interceptors);

  // Execute interceptor chain and handle response
  // Aborts on the user's signal or close(), or when `timeout` expires before the response headers arrive
  const deadline = startDeadline(signal, request.timeout);
  // The context actually sent (interceptors may replace it), for error details
  let sentContext = context;
  executeInterceptorChain(context, interceptors, (ctx) => {
    sentContext = ctx;
    return executeTransport(ctx, deadline.signal, options?.transport);
  })
    .then(async (response) => {
      // The response has started: the timeout no longer applies
      deadline.clear();
      if (signal.aborted) {
        response.response.body?.cancel().catch(() => {});
        control.end();
        return;
      }
      if (!response.ok) {
        // Release the error response body (keep-alive connections, Deno resource tracking)
        fail(await createStatusError(response, sentContext, false));
        return;
      }
      if (!response.response.body) {
        fail(new HttpError(0, 'No response body', undefined, { url: sentContext.url, method: sentContext.method }));
        return;
      }

      // Create decoder only if string output is requested (saves memory for binary)
      const reader = response.response.body.getReader();
      const decoder = request.decodeToString ? new TextDecoder() : null;

      // Read chunks until the stream ends
      // onData's chunk type matches decodeToString (string with a decoder, Uint8Array without)
      const onData = request.onData as ((chunk: Uint8Array | string) => void) | undefined;
      const error = await readStream(reader, decoder, onData, request.onError, request.onComplete, signal, hooks.beforeRead);
      control.end(error);
    })
    .catch((error) => {
      deadline.clear();
      if (deadline.timedOut() && !signal.aborted) {
        fail(deadline.error(sentContext, error));
        return;
      }
      // An abort is expected when the user cancels - don't report it as an error
      if (isAbortError(error, signal)) {
        control.end();
        return;
      }
      fail(toHttpError(error, sentContext, signal));
    });

  return control.handle;
}

/**
 * Reads a ReadableStream chunk by chunk until it ends, passing each chunk to `onData`.
 *
 * @param reader - The stream reader to read from
 * @param decoder - TextDecoder for string output, or null for binary
 * @param onData - Callback for each chunk received
 * @param onError - Callback for errors
 * @param onComplete - Callback when stream ends
 * @param signal - The request's signal: a read that fails because it was aborted is not an error
 * @param beforeRead - Awaited before each read (backpressure from an async iterator)
 * @returns The error that ended the stream, if any (already passed to `onError`)
 */
async function readStream(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  decoder: TextDecoder | null,
  onData?: (chunk: Uint8Array | string) => void,
  onError?: (error: Error) => void,
  onComplete?: () => void,
  signal?: AbortSignal,
  beforeRead?: () => Promise<void> | undefined
): Promise<Error | undefined> {
  try {
    while (true) {
      // Backpressure from an async iterator: wait until the consumer has taken the chunks already delivered
      await beforeRead?.();
      if (signal?.aborted) {
        reader.cancel().catch(() => {});
        return undefined;
      }
      const { done, value } = await reader.read();
      if (done) break;

      // User callbacks are isolated: their exceptions go to onError without stopping the stream
      if (decoder) {
        invokeCallback(onData, onError, decoder.decode(value, { stream: true }));
      } else {
        invokeCallback(onData, onError, value);
      }
    }
  } catch (error) {
    reader.cancel().catch(() => {}); // Prevent resource leaks
    // The user cancelled mid-stream: stop silently, like an abort before the response
    if (signal?.aborted) return undefined;
    const readError = new HttpError(0, 'Stream read failed', error as Error);
    onError?.(readError);
    return readError;
  }

  // Flush the decoder: an incomplete trailing UTF-8 sequence becomes U+FFFD instead of being lost
  const tail = decoder?.decode();
  if (tail) invokeCallback(onData, onError, tail);
  invokeCallback(onComplete, onError);
  return undefined;
}
