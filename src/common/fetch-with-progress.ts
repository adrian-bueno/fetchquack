import type { HttpInterceptorContext, HttpInterceptorResponse } from './types';
import type { HttpProgressEvent } from './types';
import { getStrategy } from './fetch-with-progress-registry';

/**
 * Raw HTTP response returned by a progress strategy. The body is not parsed:
 * parsing and the status check happen once, in common code, after the interceptor chain.
 * @internal
 */
export interface StrategyResponse {
  /** Response body (text, bytes or a stream), or `null` when there is none */
  body: BodyInit | null;
  status: number;
  statusText: string;
  headers: Headers;
}

/**
 * Transport for requests with progress callbacks. Implemented per platform:
 * XMLHttpRequest in browsers, fetch + ReadableStream on Node.js/Deno/Bun.
 *
 * Strategies only transport bytes. They resolve **every** HTTP response, including non-2xx ones,
 * so interceptors see error responses exactly as on the regular `fetch` path.
 * They reject only on network errors and aborts.
 * @internal
 */
export interface FetchWithProgressStrategy {
  /**
   * Sends the request and reports upload/download progress.
   * @param context The HTTP request context after interceptor processing
   * @param decodeToString Whether the body will be read as text (lets the XHR strategy pick its `responseType`)
   * @param onUploadProgress Callback for upload progress updates
   * @param onDownloadProgress Callback for download progress updates
   * @param signal Aborts the request (and the body transfer) when triggered
   */
  execute(
    context: HttpInterceptorContext,
    decodeToString: boolean,
    onUploadProgress?: (progress: HttpProgressEvent) => void,
    onDownloadProgress?: (progress: HttpProgressEvent) => void,
    signal?: AbortSignal
  ): Promise<StrategyResponse>;
}

/** Statuses whose responses can't have a body (the Response constructor rejects one). */
const NULL_BODY_STATUSES = new Set([101, 103, 204, 205, 304]);

/**
 * Final handler of the interceptor chain for requests with progress callbacks.
 *
 * Runs the request through the registered platform strategy and wraps the result in a
 * standard {@link HttpInterceptorResponse}, like {@link executeFetch} does for the regular path.
 *
 * @param context - The HTTP request context (method, url, body, headers, metadata)
 * @param decodeToString - Whether the body will be read as text
 * @param onUploadProgress - Callback for upload progress updates
 * @param onDownloadProgress - Callback for download progress updates
 * @param signal - Aborts the request when triggered
 * @internal
 */
export async function executeWithProgress(
  context: HttpInterceptorContext,
  decodeToString: boolean,
  onUploadProgress?: (progress: HttpProgressEvent) => void,
  onDownloadProgress?: (progress: HttpProgressEvent) => void,
  signal?: AbortSignal
): Promise<HttpInterceptorResponse> {
  const result = await getStrategy().execute(context, decodeToString, onUploadProgress, onDownloadProgress, signal);
  const response = new Response(NULL_BODY_STATUSES.has(result.status) ? null : result.body, {
    status: result.status,
    statusText: result.statusText,
    headers: result.headers,
  });
  return {
    status: response.status,
    statusText: response.statusText,
    headers: response.headers,
    ok: response.ok,
    response,
  };
}
