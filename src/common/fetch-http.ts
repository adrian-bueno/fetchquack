import { executeWithProgress } from './fetch-with-progress';
import {
  executeTransport,
  safeJsonParse,
  executeInterceptorChain,
  createRequestContext,
  mergeInterceptors,
  createStatusError,
  toHttpError,
  startDeadline,
} from './fetch-common';
import type {
  HttpError,
  HttpInterceptorFn,
  HttpInterceptorContext,
  HttpInterceptorResponse,
  HttpRequest,
  HttpResponse,
  HttpResponseType,
  HttpRetry,
  HttpTransport,
} from './types';
import { createFetchRetry, waitForRetry } from './fetch-retry';

/**
 * Options for the {@link fetchHttp} function.
 */
export interface FetchHttpOptions {
  /** Interceptors applied to all requests made through this function */
  globalInterceptors?: Array<HttpInterceptorFn>;
  /** Base URL prepended to relative request URLs */
  baseUrl?: string;
  /** Default `retry` for requests that don't set their own */
  retry?: HttpRetry;
  /** Sends the requests instead of the native `fetch` (see {@link HttpTransport}) */
  transport?: HttpTransport;
}

/**
 * Sends a standard HTTP request and returns the response.
 *
 * This is a lower-level function. For most use cases, prefer using `HttpClient.fetch()`.
 *
 * **Response handling** (`responseType`):
 * - `'json'` (default) → Response parsed as JSON
 * - `'text'` → Response returned as string
 * - `'bytes'` → Response returned as Uint8Array
 *
 * `observe: 'response'` / `'raw'` are honored too (see `HttpObserve`); the return type assumes the default `'body'`.
 *
 * **Progress tracking:**
 * Use `onUploadProgress` and `onDownloadProgress` callbacks to monitor transfer progress.
 * This uses XMLHttpRequest in browsers or ReadableStream in Node.js/Deno/Bun.
 *
 * @typeParam T - Expected type of the parsed JSON response
 * @param request - Request configuration
 * @param options - Global options including interceptors
 * @returns Promise resolving to the response data
 * @throws {HttpError} On HTTP errors (non-2xx status) or network failures
 * @throws {HttpAbortError} When the request is cancelled through `signal`
 * @throws {HttpTimeoutError} When `timeout` expires
 * @throws {HttpJsonParseError} When JSON parsing fails
 *
 * @example
 * ```typescript
 * // Simple GET request
 * const data = await fetchHttp<User>({ method: 'GET', url: '/api/user' });
 *
 * // POST with progress
 * const result = await fetchHttp({
 *   method: 'POST',
 *   url: '/api/upload',
 *   body: largeData,
 *   onUploadProgress: (p) => console.log(`${p.percentage}%`)
 * });
 * ```
 */
export async function fetchHttp<T = any>(request: HttpRequest, options?: FetchHttpOptions): Promise<T | string | Uint8Array> {
  return (await sendHttp(request, options)) as T | string | Uint8Array;
}

/**
 * Sends a standard HTTP request and resolves what its `observe` option asks for:
 * the body (`'body'`, default), `{ data, status, statusText, headers, url }` (`'response'`)
 * or the native `Response` with its body unread (`'raw'`).
 * @internal
 */
export async function sendHttp(request: HttpRequest, options?: FetchHttpOptions): Promise<unknown> {
  const observe = request.observe ?? 'body';
  const responseType = resolveResponseType(request);
  // 'raw' leaves the body unread: the XHR progress strategy reads it as bytes so any format can be read from the Response
  const decodeToString = observe !== 'raw' && (responseType === 'json' || responseType === 'text');
  const interceptors = mergeInterceptors(options?.globalInterceptors, request.interceptors);
  // The request's own `retry` wins over the client default (`retry: false` disables it)
  const retry = createFetchRetry(request.retry !== undefined ? request.retry : options?.retry, request.body);

  // Progress tracking requires a different transport (XHR in browser, streams on server runtimes).
  // Both end the same interceptor chain, so interceptors, the status check and parsing are identical.
  const trackProgress = Boolean(request.onUploadProgress || request.onDownloadProgress);
  // Aborts on the user's signal or when `timeout` expires (covers the whole call, every attempt and the waits between them;
  // with 'raw', until the response headers)
  const deadline = startDeadline(request.signal, request.timeout);
  // The context actually sent (interceptors may replace it), for error details
  let sentContext!: HttpInterceptorContext;
  // The error thrown by the transport in the current attempt: only these count as network errors for `retry`
  // (an exception thrown by an interceptor is not retried)
  let transportError: unknown;
  const finalHandler = async (ctx: HttpInterceptorContext) => {
    sentContext = ctx;
    try {
      // A custom transport replaces both the native fetch and the progress transport (no progress events)
      return await (trackProgress && !options?.transport
        ? executeWithProgress(ctx, decodeToString, request.onUploadProgress, request.onDownloadProgress, deadline.signal)
        : executeTransport(ctx, deadline.signal, options?.transport));
    } catch (error) {
      transportError = error;
      throw error;
    }
  };
  /** Timeouts become HttpTimeoutError, HttpErrors are kept, aborts become HttpAbortError, other errors are wrapped */
  const toError = (error: unknown, context: HttpInterceptorContext): HttpError => {
    if (deadline.timedOut() && !request.signal?.aborted) return deadline.error(context, error);
    return toHttpError(error, context, request.signal);
  };

  /** Resolves a response as `observe` / `responseType` ask */
  const resolveResponse = async (response: HttpInterceptorResponse): Promise<unknown> => {
    if (observe === 'raw') return response.response;
    const data = await readBody(response.response, responseType, request.emptyBody);
    if (observe !== 'response') return data;
    const result: HttpResponse = {
      data,
      status: response.status,
      statusText: response.statusText,
      headers: response.headers,
      // Responses built by the progress strategies have no url
      url: response.response.url || sentContext.url,
    };
    return result;
  };
  const resolveHttpErrors = request.throwHttpErrors === false;

  try {
    for (let attempt = 0; ; attempt++) {
      // A fresh context per attempt: interceptors run again (and may change headers) on every attempt
      // (metadata can be used by interceptors to pass data)
      const context = createRequestContext(request, 'fetch', options?.baseUrl);
      sentContext = context;
      transportError = undefined;
      let failure: HttpError;
      let delay: number | undefined;
      try {
        const response = await executeInterceptorChain(context, interceptors, finalHandler);
        if (response.ok) return await resolveResponse(response);
        // With throwHttpErrors: false the error is only built to decide on a retry, from a copy, so the body stays readable
        failure = await createStatusError(
          resolveHttpErrors ? { ...response, response: response.response.clone() } : response,
          sentContext,
          true
        );
        delay = retry?.nextDelay(attempt, failure, sentContext, { networkError: false, responseHeaders: response.headers });
        if (resolveHttpErrors) {
          if (delay === undefined) return await resolveResponse(response);
          await response.response.body?.cancel().catch(() => {});
        }
      } catch (error) {
        failure = toError(error, sentContext);
        const networkError = transportError !== undefined && (error === transportError || failure.cause === transportError);
        delay = retry?.nextDelay(attempt, failure, sentContext, { networkError, responseHeaders: undefined });
      }

      if (delay === undefined) throw failure;
      retry?.options.onRetry?.({ attempt: attempt + 1, delay, error: failure });
      try {
        await waitForRetry(delay, deadline.signal);
      } catch (error) {
        throw toError(error, sentContext);
      }
    }
  } finally {
    deadline.clear();
  }
}

/**
 * The response type of a request: `responseType` wins over the deprecated `parseJson` / `decodeToString` flags.
 * @internal
 */
export function resolveResponseType(request: HttpRequest): HttpResponseType {
  if (request.responseType) return request.responseType;
  if (request.decodeToString === false) return 'bytes';
  if (request.parseJson === false) return 'text';
  return 'json';
}

/**
 * Reads a response body as `responseType` (2xx, or any status with `throwHttpErrors: false`).
 * @internal
 */
async function readBody<T>(
  response: Response,
  responseType: HttpResponseType,
  emptyBody: HttpRequest['emptyBody']
): Promise<T | string | Uint8Array> {
  switch (responseType) {
    case 'text':
      return response.text();
    case 'bytes':
      // Uint8Array for consistent cross-platform handling (Response.bytes() is not available everywhere)
      return new Uint8Array(await response.arrayBuffer());
    default: {
      const text = await response.text();
      // Opt-in: an empty body (204, Content-Length: 0) is not JSON, but means "no data"
      if (text === '' && emptyBody === 'undefined') return undefined as T;
      return safeJsonParse<T>(text);
    }
  }
}
