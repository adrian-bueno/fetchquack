import { executeWithProgress } from './fetch-with-progress';
import {
  executeFetch,
  safeJsonParse,
  executeInterceptorChain,
  createRequestContext,
  mergeInterceptors,
  createStatusError,
  toHttpError,
  startDeadline,
} from './fetch-common';
import type { HttpInterceptorFn, HttpInterceptorContext, HttpRequest, HttpResponse, HttpResponseType } from './types';

/**
 * Options for the {@link fetchHttp} function.
 */
export interface FetchHttpOptions {
  /** Interceptors applied to all requests made through this function */
  globalInterceptors?: Array<HttpInterceptorFn>;
  /** Base URL prepended to relative request URLs */
  baseUrl?: string;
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
  // Build the request context that will be passed through interceptors
  // (metadata can be used by interceptors to pass data)
  const context = createRequestContext(request, {}, options?.baseUrl);
  const interceptors = mergeInterceptors(options?.globalInterceptors, request.interceptors);

  // Progress tracking requires a different transport (XHR in browser, streams on server runtimes).
  // Both end the same interceptor chain, so interceptors, the status check and parsing are identical.
  const trackProgress = Boolean(request.onUploadProgress || request.onDownloadProgress);
  // Aborts on the user's signal or when `timeout` expires (covers the whole call; with 'raw', until the response headers)
  const deadline = startDeadline(request.signal, request.timeout);
  // The context actually sent (interceptors may replace it), for error details
  let sentContext = context;
  const finalHandler = (ctx: HttpInterceptorContext) => {
    sentContext = ctx;
    return trackProgress
      ? executeWithProgress(ctx, decodeToString, request.onUploadProgress, request.onDownloadProgress, deadline.signal)
      : executeFetch(ctx, deadline.signal);
  };

  try {
    const response = await executeInterceptorChain(context, interceptors, finalHandler);

    if (!response.ok) {
      throw await createStatusError(response, sentContext, true);
    }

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
  } catch (error) {
    if (deadline.timedOut() && !request.signal?.aborted) throw deadline.error(sentContext, error);
    // HttpErrors are re-thrown as-is; aborts become HttpAbortError; other errors are wrapped
    throw toHttpError(error, sentContext, request.signal);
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
 * Reads a successful response body as `responseType`.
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
