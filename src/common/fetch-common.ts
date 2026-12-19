import {
  type HttpInterceptorContext,
  type HttpRequestKind,
  type HttpRequestBase,
  type HttpInterceptorFn,
  type HttpInterceptorNext,
  type HttpInterceptorResponse,
  HttpJsonParseError,
  HttpError,
  HttpAbortError,
  HttpTimeoutError,
  type HttpFetchOptions,
  type HttpStreamHandle,
  type HttpTransport,
} from './types';
import { hasHeader, toHeaderRecord } from './headers';
import { buildUrl } from './url';

/**
 * Maximum response text length to include in error messages.
 * Prevents large responses from bloating error logs.
 * @internal
 */
const MAX_ERROR_TEXT_LENGTH = 500;

/**
 * Truncates text for safe inclusion in error messages.
 *
 * @param text - Text to truncate
 * @param maxLength - Maximum allowed length
 * @returns Truncated text with '...' suffix if needed
 * @internal
 */
export function truncateText(text: string, maxLength: number = MAX_ERROR_TEXT_LENGTH): string {
  return text.length > maxLength ? `${text.substring(0, maxLength)}...` : text;
}

/**
 * Safely parses JSON with enhanced error reporting.
 *
 * On parse failure, throws HttpJsonParseError with truncated response text
 * for debugging without exposing full potentially-large responses.
 *
 * @typeParam T - Expected parsed type
 * @param text - JSON string to parse
 * @returns Parsed value
 * @throws {HttpJsonParseError} If JSON parsing fails
 * @internal
 */
export function safeJsonParse<T>(text: string): T {
  try {
    return JSON.parse(text) as T;
  } catch (error) {
    const truncatedText = truncateText(text);
    throw new HttpJsonParseError(
      `Failed to parse JSON response: ${error instanceof Error ? error.message : String(error)}`,
      truncatedText,
      error instanceof Error ? error : undefined
    );
  }
}

/**
 * Calls a user callback (onData, onEvent, onComplete...) so that its exceptions cannot be
 * mistaken for transport errors: the request keeps going and the exception is passed, unchanged,
 * to `onError`. Without `onError` (or if `onError` itself throws) it is rethrown asynchronously,
 * like an exception thrown by a DOM event listener.
 *
 * @internal
 */
export function invokeCallback<A extends unknown[]>(
  callback: ((...args: A) => void) | undefined,
  onError: ((error: Error) => void) | undefined,
  ...args: A
): void {
  if (!callback) return;
  try {
    callback(...args);
  } catch (error) {
    reportCallbackError(error, onError);
  }
}

/** @internal */
export function reportCallbackError(error: unknown, onError: ((error: Error) => void) | undefined): void {
  if (onError) {
    try {
      onError(error as Error);
      return;
    } catch (onErrorFailure) {
      error = onErrorFailure;
    }
  }
  setTimeout(() => {
    throw error;
  }, 0);
}

/**
 * Checks whether a value is a body type that `fetch`/`XMLHttpRequest` send natively
 * (FormData, URLSearchParams, Blob/File, ArrayBuffer, typed arrays/DataView, ReadableStream).
 * Such bodies must be passed through untouched, never JSON-serialized.
 *
 * @internal
 */
export function isNativeBody(body: unknown): body is BodyInit {
  return (
    (typeof FormData !== 'undefined' && body instanceof FormData) ||
    (typeof URLSearchParams !== 'undefined' && body instanceof URLSearchParams) ||
    (typeof Blob !== 'undefined' && body instanceof Blob) ||
    body instanceof ArrayBuffer ||
    ArrayBuffer.isView(body) ||
    (typeof ReadableStream !== 'undefined' && body instanceof ReadableStream)
  );
}

/**
 * Converts a request body into something `fetch`/`XMLHttpRequest` can send:
 * strings and native bodies pass through, other objects are JSON-serialized.
 *
 * @internal
 */
export function serializeBody(body: unknown): BodyInit | null {
  if (body === null || body === undefined) return null;
  if (typeof body === 'string' || isNativeBody(body)) return body;
  // Objects, arrays and other JSON values (numbers and booleans, including 0 and false)
  return JSON.stringify(body);
}

/**
 * Executes the actual fetch request with normalized parameters.
 *
 * Handles body serialization (objects → JSON, native bodies untouched) and signal extraction
 * from either AbortSignal or AbortController.
 *
 * @param context - Request context with URL, method, headers, body
 * @param signalOrController - Abort mechanism (Signal or Controller)
 * @returns Promise resolving to interceptor response wrapper
 * @internal
 */
export function executeFetch(
  context: HttpInterceptorContext,
  signalOrController?: AbortSignal | AbortController
): Promise<HttpInterceptorResponse> {
  // Serialize plain objects to JSON; strings and native bodies (FormData, Blob, ...) pass through
  const requestBody = serializeBody(context.body);

  // Extract signal from controller if needed
  const signal = signalOrController instanceof AbortController ? signalOrController.signal : signalOrController;

  const init: RequestInit & { duplex?: 'half'; priority?: string } = {
    ...context.fetchOptions,
    method: context.method,
    headers: context.headers,
    body: requestBody,
    signal,
  };
  // Streaming request bodies require duplex: 'half' (Node.js, Deno, Chromium)
  if (typeof ReadableStream !== 'undefined' && requestBody instanceof ReadableStream) {
    init.duplex = 'half';
  }

  return fetch(context.url, init).then((response) => ({
    status: response.status,
    statusText: response.statusText,
    headers: response.headers,
    ok: response.ok,
    response,
  }));
}

/**
 * Sends the request through the client's custom {@link HttpTransport}, or the native `fetch` when there is none.
 *
 * With a custom transport the request rejects with `signal.reason` as soon as `signal` aborts, like `fetch` does,
 * even when the transport ignores the signal. The resolved `Response` is wrapped like {@link executeFetch} wraps fetch's.
 *
 * @internal
 */
export async function executeTransport(
  context: HttpInterceptorContext,
  signal: AbortSignal | undefined,
  transport: HttpTransport | undefined
): Promise<HttpInterceptorResponse> {
  if (!transport) return executeFetch(context, signal);
  if (signal?.aborted) throw signal.reason;
  let onAbort: (() => void) | undefined;
  try {
    const response = await (signal
      ? Promise.race([
          transport(context, signal),
          new Promise<never>((_, reject) => {
            onAbort = () => reject(signal.reason);
            signal.addEventListener('abort', onAbort, { once: true });
          }),
        ])
      : transport(context, signal));
    if (!(response instanceof Response)) {
      throw new TypeError(`The transport must resolve a Response (got ${response === null ? 'null' : typeof response})`);
    }
    return { status: response.status, statusText: response.statusText, headers: response.headers, ok: response.ok, response };
  } finally {
    if (onAbort) signal?.removeEventListener('abort', onAbort);
  }
}

/**
 * Executes interceptor chain in order, then calls final handler.
 *
 * Implements middleware pattern where each interceptor can:
 * 1. Modify request context before calling next()
 * 2. Process/transform response after next() returns
 * 3. Handle errors from downstream handlers
 *
 * @param context - Initial request context
 * @param interceptors - Array of interceptor functions
 * @param finalHandler - Handler called after all interceptors (makes actual request)
 * @returns Promise resolving to final response
 * @internal
 */
export function executeInterceptorChain(
  context: HttpInterceptorContext,
  interceptors: HttpInterceptorFn[],
  finalHandler: (ctx: HttpInterceptorContext) => Promise<HttpInterceptorResponse>
): Promise<HttpInterceptorResponse> {
  // Each interceptor gets its own next(), bound to its position: an interceptor that calls next() again
  // (to retry) goes through the following interceptors again instead of skipping them
  const nextAt =
    (index: number): HttpInterceptorNext =>
    (ctx: HttpInterceptorContext): Promise<HttpInterceptorResponse> =>
      index < interceptors.length
        ? interceptors[index](ctx, nextAt(index + 1))
        : // End of chain: execute the actual request
          finalHandler(ctx);

  return nextAt(0)(context);
}

/**
 * Adds Content-Type header if missing and body is present.
 *
 * Auto-detects type:
 * - String body → 'text/plain'
 * - Objects, arrays, numbers and booleans → 'application/json'
 * - Native bodies (FormData, URLSearchParams, Blob, binary, streams) → left to the runtime,
 *   which sets e.g. the multipart boundary or the Blob type
 *
 * @param headers - Headers object to modify
 * @param body - Request body
 * @internal
 */
export function ensureContentType(headers: Record<string, string>, body: any): void {
  // No body (null/undefined) or an empty string: nothing to describe
  if (body === null || body === undefined || body === '') return;
  if (!isNativeBody(body) && !hasHeader(headers, 'Content-Type')) {
    headers['Content-Type'] = typeof body === 'string' ? 'text/plain' : 'application/json';
  }
}

/** The deprecated `ctx.metadata` flags of each request kind. @internal */
const LEGACY_KIND_FLAGS: Record<HttpRequestKind, Record<string, true>> = {
  fetch: {},
  stream: { streaming: true },
  sse: { streaming: true, sse: true },
};

/**
 * Builds the interceptor context shared by `fetch`, `fetchStream` and `sse`:
 * resolves the URL (`baseUrl` + `query`), copies the headers, auto-sets `Content-Type` and upper-cases the method.
 *
 * @param request - The user's request
 * @param kind - The kind of call (`ctx.kind`)
 * @param baseUrl - Base URL for relative request URLs
 * @param headers - Headers to use instead of a copy of `request.headers`
 * @internal
 */
export function createRequestContext(
  request: HttpRequestBase,
  kind: HttpRequestKind,
  baseUrl?: string,
  headers: Record<string, string> = toHeaderRecord(request.headers)
): HttpInterceptorContext {
  const body = request.body ?? null;
  ensureContentType(headers, body);
  const context: HttpInterceptorContext = {
    method: request.method.toUpperCase(),
    url: buildUrl(baseUrl, request.url, request.query),
    body,
    headers,
    kind,
    // A fresh copy per context: what interceptors write doesn't reach the request or the next attempt.
    // The deprecated streaming/sse flags (replaced by `kind`) are still set in 1.x.
    metadata: { ...request.metadata, ...LEGACY_KIND_FLAGS[kind] },
  };
  const fetchOptions = pickFetchOptions(request);
  if (fetchOptions) context.fetchOptions = fetchOptions;
  return context;
}

/** Names of the {@link HttpFetchOptions} fields. @internal */
const FETCH_OPTION_NAMES = [
  'credentials',
  'mode',
  'cache',
  'redirect',
  'keepalive',
  'priority',
  'referrer',
  'referrerPolicy',
  'integrity',
] as const satisfies ReadonlyArray<keyof HttpFetchOptions>;

/**
 * Copies the native fetch options set on a request, or returns `undefined` when there are none.
 * @internal
 */
export function pickFetchOptions(request: HttpFetchOptions): HttpFetchOptions | undefined {
  let options: HttpFetchOptions | undefined;
  for (const name of FETCH_OPTION_NAMES) {
    if (request[name] !== undefined) {
      options ??= {};
      (options as Record<string, unknown>)[name] = request[name];
    }
  }
  return options;
}

/**
 * Merges the global (client) interceptors with the request's own interceptors. Global ones run first.
 * @internal
 */
export function mergeInterceptors(
  globalInterceptors: HttpInterceptorFn[] | undefined,
  requestInterceptors: HttpInterceptorFn[] | undefined
): HttpInterceptorFn[] {
  return [...(globalInterceptors ?? []), ...(requestInterceptors ?? [])];
}

/**
 * Builds the {@link HttpError} for a non-2xx response, with the request and response details.
 * With `readBody`, the body is read (which also releases it) and attached as `responseBody`, truncated.
 * Otherwise it is cancelled.
 *
 * @internal
 */
export async function createStatusError(
  response: HttpInterceptorResponse,
  context: HttpInterceptorContext,
  readBody: boolean
): Promise<HttpError> {
  let responseBody: string | undefined;
  if (readBody) {
    // Always consume the error body: prevents resource leaks (Deno tracks resources strictly)
    responseBody = await response.response.text().then(
      (text) => truncateText(text),
      () => undefined
    );
  } else {
    await response.response.body?.cancel().catch(() => {});
  }
  return new HttpError(response.status, `HTTP error! status: ${response.status}`, undefined, {
    url: context.url,
    method: context.method,
    statusText: response.statusText,
    headers: response.headers,
    responseBody,
  });
}

/**
 * Turns anything thrown while sending a request or reading its response into an {@link HttpError}.
 * `HttpError`s pass through unchanged. Aborts (the user's `signal`) become {@link HttpAbortError}.
 * Other errors are wrapped as `HttpError(0, 'Fetch failed: …')` with the original error as `cause`.
 *
 * @internal
 */
export function toHttpError(error: unknown, context: HttpInterceptorContext, signal?: AbortSignal): HttpError {
  if (error instanceof HttpError) return error;
  const cause = error instanceof Error ? error : undefined;
  const message = `Fetch failed: ${error instanceof Error ? error.message : String(error)}`;
  const details = { url: context.url, method: context.method };
  if (signal?.aborted || (error as { name?: string } | null)?.name === 'AbortError') {
    return new HttpAbortError(message, cause, details);
  }
  return new HttpError(0, message, cause, details);
}

/**
 * Checks whether an error comes from an abort (the user's signal, or a runtime AbortError).
 * @internal
 */
export function isAbortError(error: unknown, signal?: AbortSignal): boolean {
  return Boolean(signal?.aborted) || error instanceof HttpAbortError || (error as { name?: string } | null)?.name === 'AbortError';
}

/**
 * A request deadline: `signal` aborts when the user's signal aborts or when the timeout expires.
 * @internal
 */
export interface RequestDeadline {
  /** Signal to pass to fetch/XHR (the user's signal when there is no timeout) */
  readonly signal: AbortSignal | undefined;
  /** True once the timeout expired */
  timedOut(): boolean;
  /** Stops the timer (call when the request no longer needs it) */
  clear(): void;
  /** The error to report once the timeout expired */
  error(context: HttpInterceptorContext, cause?: unknown): HttpTimeoutError;
}

/**
 * Starts the `timeout` of a request, combined with the user's signal.
 * Without a positive timeout it only forwards the user's signal.
 * @internal
 */
export function startDeadline(signal: AbortSignal | undefined, timeout: number | undefined): RequestDeadline {
  if (!timeout || !(timeout > 0)) {
    return {
      signal,
      timedOut: () => false,
      clear: () => {},
      error: (context, cause) => new HttpTimeoutError('Request timed out', cause as Error, { url: context.url, method: context.method }),
    };
  }
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort(new DOMException(`Request timed out after ${timeout} ms`, 'TimeoutError'));
  }, timeout);
  return {
    signal: signal ? anySignal(signal, controller.signal) : controller.signal,
    timedOut: () => timedOut,
    clear: () => clearTimeout(timer),
    error: (context, cause) =>
      new HttpTimeoutError(`Request timed out after ${timeout} ms`, cause instanceof Error ? cause : undefined, {
        url: context.url,
        method: context.method,
      }),
  };
}

/**
 * A signal that aborts when either signal aborts (`AbortSignal.any` where available).
 * @internal
 */
function anySignal(a: AbortSignal, b: AbortSignal): AbortSignal {
  if (typeof AbortSignal.any === 'function') return AbortSignal.any([a, b]);
  const controller = new AbortController();
  const abortFrom = (source: AbortSignal) => () => controller.abort(source.reason);
  if (a.aborted) controller.abort(a.reason);
  else if (b.aborted) controller.abort(b.reason);
  else {
    a.addEventListener('abort', abortFrom(a), { once: true, signal: controller.signal });
    b.addEventListener('abort', abortFrom(b), { once: true, signal: controller.signal });
  }
  return controller.signal;
}

/**
 * Internal hooks of `fetchStream()` / `sse()`, used by the async iterators.
 * @internal
 */
export interface StreamHooks {
  /** Called once when the stream ends for good, with the error that ended it (if any) */
  onEnd?: (error?: Error) => void;
  /** Awaited (when it returns a promise) before each read from the response body: lets a slow consumer pause the download */
  beforeRead?: () => Promise<void> | undefined;
}

/**
 * Lifecycle of a `fetchStream()` / `sse()` call: an internal signal that follows the user's signal and `close()`,
 * and the `done` promise, settled once by `end()`.
 * @internal
 */
export interface StreamControl {
  /** Aborts when the user's signal aborts or `close()` is called */
  signal: AbortSignal;
  /** The public handle */
  handle: HttpStreamHandle;
  /** Marks the stream as ended for good (first call wins); `error` is the error that ended it, if any */
  end(error?: Error): void;
}

/**
 * Creates the {@link StreamControl} of a `fetchStream()` / `sse()` call.
 * @param userSignal - The request's `signal`
 * @param onEnd - Internal hook, called once with the error that ended the stream (if any)
 * @internal
 */
export function createStreamControl(userSignal: AbortSignal | undefined, onEnd?: (error?: Error) => void): StreamControl {
  const controller = new AbortController();
  let ended = false;
  let resolveDone!: () => void;
  const done = new Promise<void>((resolve) => {
    resolveDone = resolve;
  });
  const followUser = () => controller.abort(userSignal?.reason);
  if (userSignal?.aborted) controller.abort(userSignal.reason);
  else userSignal?.addEventListener('abort', followUser, { once: true });

  return {
    signal: controller.signal,
    handle: { close: () => controller.abort(), done },
    end(error?: Error) {
      if (ended) return;
      ended = true;
      userSignal?.removeEventListener('abort', followUser);
      onEnd?.(error);
      resolveDone();
    },
  };
}
