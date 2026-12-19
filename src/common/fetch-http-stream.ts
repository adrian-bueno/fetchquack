import {
  executeFetch,
  executeInterceptorChain,
  invokeCallback,
  createRequestContext,
  mergeInterceptors,
  createStatusError,
  toHttpError,
  isAbortError,
  startDeadline,
} from './fetch-common';
import { type HttpInterceptorFn, type HttpStreamRequest, HttpError } from './types';

/**
 * Options for the {@link fetchHttpStream} function.
 */
export interface FetchHttpStreamOptions {
  /** Interceptors applied to all requests made through this function */
  globalInterceptors?: Array<HttpInterceptorFn>;
  /** Base URL prepended to relative request URLs */
  baseUrl?: string;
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
export function fetchHttpStream(request: HttpStreamRequest, options?: FetchHttpStreamOptions): void {
  // Build request context for the interceptor chain (`streaming` lets interceptors detect streaming requests)
  const context = createRequestContext(request, { streaming: true }, options?.baseUrl);
  const interceptors = mergeInterceptors(options?.globalInterceptors, request.interceptors);

  // Execute interceptor chain and handle response
  // Aborts on the user's signal, or when `timeout` expires before the response headers arrive
  const deadline = startDeadline(request.signal, request.timeout);
  // The context actually sent (interceptors may replace it), for error details
  let sentContext = context;
  executeInterceptorChain(context, interceptors, (ctx) => {
    sentContext = ctx;
    return executeFetch(ctx, deadline.signal);
  })
    .then(async (response) => {
      // The response has started: the timeout no longer applies
      deadline.clear();
      if (!response.ok) {
        // Release the error response body (keep-alive connections, Deno resource tracking)
        request.onError?.(await createStatusError(response, sentContext, false));
        return;
      }
      if (!response.response.body) {
        request.onError?.(new HttpError(0, 'No response body', undefined, { url: sentContext.url, method: sentContext.method }));
        return;
      }

      // Create decoder only if string output is requested (saves memory for binary)
      const reader = response.response.body.getReader();
      const decoder = request.decodeToString ? new TextDecoder() : null;

      // Read chunks until the stream ends
      // onData's chunk type matches decodeToString (string with a decoder, Uint8Array without)
      const onData = request.onData as ((chunk: Uint8Array | string) => void) | undefined;
      void readStream(reader, decoder, onData, request.onError, request.onComplete, deadline.signal);
    })
    .catch((error) => {
      deadline.clear();
      if (deadline.timedOut() && !request.signal?.aborted) {
        request.onError?.(deadline.error(sentContext, error));
        return;
      }
      // An abort is expected when the user cancels - don't report it as an error
      if (isAbortError(error, request.signal)) return;
      request.onError?.(toHttpError(error, sentContext, request.signal));
    });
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
 */
async function readStream(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  decoder: TextDecoder | null,
  onData?: (chunk: Uint8Array | string) => void,
  onError?: (error: Error) => void,
  onComplete?: () => void,
  signal?: AbortSignal
): Promise<void> {
  try {
    while (true) {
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
    if (signal?.aborted) return;
    onError?.(new HttpError(0, 'Stream read failed', error as Error));
    return;
  }

  // Flush the decoder: an incomplete trailing UTF-8 sequence becomes U+FFFD instead of being lost
  const tail = decoder?.decode();
  if (tail) invokeCallback(onData, onError, tail);
  invokeCallback(onComplete, onError);
}
