import type {
  HttpInterceptorFn,
  HttpObserve,
  HttpRequest,
  HttpRetry,
  HttpResponse,
  HttpStreamHandle,
  HttpStreamRequest,
  HttpSseRequest,
  HttpStreamIterableRequest,
  HttpStreamIterableRequestBinary,
  HttpStreamIterableRequestString,
  HttpSseIterableRequest,
  HttpTransport,
  SseEvent,
} from './types';
import { sendHttp } from './fetch-http';
import { fetchHttpStream, runHttpStream } from './fetch-http-stream';
import { fetchSse, runSse } from './fetch-sse';
import { createIterable } from './iterable';

/**
 * Configuration options for HttpClient.
 */
export interface HttpClientOptions {
  /**
   * Array of interceptors applied to all requests made by this client.
   * Interceptors execute in order and can modify requests/responses.
   *
   * @example
   * ```typescript
   * const client = new HttpClient({
   *   globalInterceptors: [
   *     authInterceptor({ getToken: () => localStorage.getItem('token') }),
   *     loggingInterceptor({ prefix: '[API]' })
   *   ]
   * });
   * ```
   */
  globalInterceptors?: Array<HttpInterceptorFn>;

  /**
   * Base URL for relative request URLs. Absolute URLs (`https://…`, `//host/…`) ignore it.
   * Exactly one `/` joins the two parts, so trailing and leading slashes don't matter.
   *
   * @example
   * ```typescript
   * const client = new HttpClient({ baseUrl: 'https://api.example.com/v1' });
   * await client.fetch({ method: 'GET', url: '/users' }); // https://api.example.com/v1/users
   * ```
   */
  baseUrl?: string;

  /**
   * Default `retry` for `fetch()` requests that don't set their own (`retry: false` on a request turns it off).
   *
   * @example
   * ```typescript
   * const client = new HttpClient({ retry: { maxRetries: 3 } });
   * ```
   */
  retry?: HttpRetry;

  /**
   * Sends the requests instead of the native `fetch`: the last step of every request, after the interceptors.
   * Everything else (interceptors, `timeout`, `retry`, status checks, parsing, streaming, SSE) works as usual.
   * Progress callbacks are not called for requests sent through a custom transport. See {@link HttpTransport}.
   *
   * @example
   * ```typescript
   * // Answer every request locally (e.g. in a unit test)
   * const client = new HttpClient({
   *   transport: async (context) => Response.json({ id: 1, url: context.url }),
   * });
   * await client.fetch({ method: 'GET', url: '/api/users/1' }); // { id: 1, url: '/api/users/1' }
   * ```
   */
  transport?: HttpTransport;
}

/**
 * HTTP client for making standard requests, streaming requests, and SSE connections.
 *
 * This is the main entry point for the library. It provides a unified API for:
 * - **Regular HTTP requests** (`fetch`) - Promise-based, returns parsed response
 * - **Streaming requests** (`fetchStream`) - Callback-based, receives chunks as they arrive
 * - **Server-Sent Events** (`sse`) - Callback-based, receives parsed SSE events with auto-reconnect
 *
 * All methods support interceptors for cross-cutting concerns like authentication,
 * logging, and error handling.
 *
 * @example
 * ```typescript
 * // Create a client with global interceptors
 * const client = new HttpClient({
 *   globalInterceptors: [authInterceptor({ getToken: () => token })]
 * });
 *
 * // Make a JSON request
 * const user = await client.fetch<User>({ method: 'GET', url: '/api/user/1' });
 *
 * // Stream a large response
 * client.fetchStream({
 *   method: 'GET',
 *   url: '/api/large-file',
 *   decodeToString: true,
 *   onData: (chunk) => console.log(chunk),
 *   onComplete: () => console.log('Done')
 * });
 *
 * // Connect to SSE endpoint
 * client.sse({
 *   method: 'GET',
 *   url: '/api/events',
 *   autoReconnect: true,
 *   onEvent: (event) => console.log(event.data)
 * });
 * ```
 */
export class HttpClient {
  private readonly globalInterceptors: Array<HttpInterceptorFn>;
  private readonly baseUrl: string | undefined;
  private readonly retry: HttpRetry | undefined;
  private readonly transport: HttpTransport | undefined;

  /**
   * Creates a new HttpClient instance.
   *
   * @param options - Configuration options for the client
   *
   * @example
   * ```typescript
   * // Basic client without interceptors
   * const client = new HttpClient();
   *
   * // Client with authentication and logging
   * const client = new HttpClient({
   *   globalInterceptors: [
   *     authInterceptor({ getToken: () => getAuthToken() }),
   *     loggingInterceptor()
   *   ]
   * });
   * ```
   */
  constructor(options?: HttpClientOptions) {
    this.globalInterceptors = options?.globalInterceptors || [];
    this.baseUrl = options?.baseUrl;
    this.retry = options?.retry;
    this.transport = options?.transport;
  }

  /**
   * Sends an HTTP request and returns the native `Response` with its body unread (`observe: 'raw'`).
   * Interceptors, `retry` and the status check (non-2xx rejects with `HttpError`) still apply;
   * `timeout` covers the wait for the response headers. Read the body with any `Response` method.
   *
   * @param request - Request configuration with `observe: 'raw'`
   * @returns Promise resolving to the native `Response`
   *
   * @example
   * ```typescript
   * const response = await client.fetch({ method: 'GET', url: '/report.pdf', observe: 'raw' });
   * const blob = await response.blob();
   * ```
   */
  async fetch(request: HttpRequest & { observe: 'raw' }): Promise<Response>;

  /**
   * Sends an HTTP request and returns the body as text, with the response status and headers (`observe: 'response'`).
   *
   * @param request - Request configuration with `observe: 'response'` and `responseType: 'text'`
   * @returns Promise resolving to `{ data, status, statusText, headers, url }`
   */
  async fetch(request: HttpRequest & { observe: 'response'; responseType: 'text' }): Promise<HttpResponse<string>>;

  /**
   * Sends an HTTP request and returns the body as bytes, with the response status and headers (`observe: 'response'`).
   *
   * @param request - Request configuration with `observe: 'response'` and `responseType: 'bytes'`
   * @returns Promise resolving to `{ data, status, statusText, headers, url }`
   */
  async fetch(request: HttpRequest & { observe: 'response'; responseType: 'bytes' }): Promise<HttpResponse<Uint8Array>>;

  /**
   * Sends an HTTP request and returns parsed JSON (or `undefined` for an empty body), with the response status and headers.
   *
   * @typeParam T - The expected type of the parsed JSON response
   * @param request - Request configuration with `observe: 'response'` and `emptyBody: 'undefined'`
   * @returns Promise resolving to `{ data, status, statusText, headers, url }`
   */
  async fetch<T = any>(
    request: HttpRequest & { observe: 'response'; responseType?: 'json'; parseJson?: true; decodeToString?: true; emptyBody: 'undefined' }
  ): Promise<HttpResponse<T | undefined>>;

  /**
   * Sends an HTTP request and returns parsed JSON, with the response status and headers (`observe: 'response'`).
   *
   * @typeParam T - The expected type of the parsed JSON response
   * @param request - Request configuration with `observe: 'response'`
   * @returns Promise resolving to `{ data, status, statusText, headers, url }`
   *
   * @example
   * ```typescript
   * const { data, headers } = await client.fetch<User[]>({ method: 'GET', url: '/api/users', observe: 'response' });
   * const total = Number(headers.get('X-Total-Count'));
   * ```
   */
  async fetch<T = any>(
    request: HttpRequest & { observe: 'response'; responseType?: 'json'; parseJson?: true; decodeToString?: true }
  ): Promise<HttpResponse<T>>;

  /**
   * Sends an HTTP request and returns the body as text.
   *
   * @param request - Request configuration with `responseType: 'text'`
   * @returns Promise resolving to string
   *
   * @example
   * ```typescript
   * const html = await client.fetch({ method: 'GET', url: '/api/page.html', responseType: 'text' });
   * ```
   */
  async fetch(request: HttpRequest & { observe?: 'body'; responseType: 'text' }): Promise<string>;

  /**
   * Sends an HTTP request and returns the body as bytes.
   * Use this for downloading files, images, or other binary content.
   *
   * @param request - Request configuration with `responseType: 'bytes'`
   * @returns Promise resolving to Uint8Array
   *
   * @example
   * ```typescript
   * const imageData = await client.fetch({ method: 'GET', url: '/api/image.png', responseType: 'bytes' });
   * ```
   */
  async fetch(request: HttpRequest & { observe?: 'body'; responseType: 'bytes' }): Promise<Uint8Array>;

  /**
   * Sends an HTTP request and returns binary data.
   *
   * @deprecated Use `responseType: 'bytes'` instead of `decodeToString: false`.
   * @param request - Request configuration with `decodeToString: false`
   * @returns Promise resolving to Uint8Array
   *
   * @example
   * ```typescript
   * const imageData = await client.fetch({ method: 'GET', url: '/api/image.png', decodeToString: false });
   * ```
   */
  async fetch(request: HttpRequest & { observe?: 'body'; responseType?: undefined; decodeToString: false }): Promise<Uint8Array>;

  /**
   * Sends an HTTP request and returns the response as text.
   *
   * @deprecated Use `responseType: 'text'` instead of `parseJson: false`.
   * @param request - Request configuration with `parseJson: false`
   * @returns Promise resolving to string
   *
   * @example
   * ```typescript
   * const html = await client.fetch({ method: 'GET', url: '/api/page.html', parseJson: false });
   * ```
   */
  async fetch(
    request: HttpRequest & { observe?: 'body'; responseType?: undefined; parseJson: false; decodeToString?: true }
  ): Promise<string>;

  /**
   * Sends an HTTP request and returns parsed JSON, or `undefined` for an empty body (`204 No Content`).
   *
   * @typeParam T - The expected type of the parsed JSON response
   * @param request - Request configuration with `emptyBody: 'undefined'`
   * @returns Promise resolving to the parsed JSON data, or `undefined`
   *
   * @example
   * ```typescript
   * const result = await client.fetch<Item>({ method: 'DELETE', url: '/api/items/1', emptyBody: 'undefined' });
   * ```
   */
  async fetch<T = any>(
    request: HttpRequest & { observe?: 'body'; responseType?: 'json'; parseJson?: true; decodeToString?: true; emptyBody: 'undefined' }
  ): Promise<T | undefined>;

  /**
   * Sends an HTTP request and returns parsed JSON.
   * This is the default behavior - responses are automatically parsed as JSON.
   *
   * @typeParam T - The expected type of the parsed JSON response
   * @param request - Request configuration
   * @returns Promise resolving to the parsed JSON data
   *
   * @example
   * ```typescript
   * interface User { id: number; name: string; }
   *
   * const user = await client.fetch<User>({
   *   method: 'GET',
   *   url: '/api/user/1'
   * });
   *
   * // With POST body
   * const newUser = await client.fetch<User>({
   *   method: 'POST',
   *   url: '/api/users',
   *   body: { name: 'John' }
   * });
   * ```
   */
  async fetch<T = any>(
    request: HttpRequest & { observe?: 'body'; responseType?: 'json'; parseJson?: true; decodeToString?: true }
  ): Promise<T>;

  /**
   * Sends an HTTP request whose `observe` mode is only known at runtime.
   *
   * @param request - Request configuration with `observe`
   * @returns Promise resolving to the body, an `HttpResponse` or the native `Response`
   */
  async fetch<T = any>(
    request: HttpRequest & { observe: HttpObserve }
  ): Promise<T | string | Uint8Array | HttpResponse<T | string | Uint8Array> | Response>;

  /**
   * Sends an HTTP request whose response format is only known at runtime
   * (e.g. a request typed as the general `HttpRequest` and forwarded by a wrapper).
   *
   * @param request - Request configuration
   * @returns Promise resolving to parsed JSON (`T`), text or bytes
   */
  async fetch<T = any>(request: HttpRequest): Promise<T | string | Uint8Array>;

  /**
   * Sends a standard HTTP request.
   *
   * The response type depends on `responseType`:
   * - `'json'` (default): Returns parsed JSON as type T
   * - `'text'`: Returns raw text as string
   * - `'bytes'`: Returns binary data as Uint8Array
   *
   * What it resolves depends on `observe`:
   * - `'body'` (default): the body read as `responseType`
   * - `'response'`: `{ data, status, statusText, headers, url }` (`HttpResponse`)
   * - `'raw'`: the native `Response` with its body unread
   *
   * Supports progress tracking for uploads and downloads via callbacks.
   *
   * @param request - Request configuration
   * @returns Promise resolving to the response data
   * @throws {HttpError} When the request fails or returns a non-2xx status
   * @throws {HttpJsonParseError} When JSON parsing fails
   */
  async fetch(request: HttpRequest): Promise<unknown> {
    return sendHttp(request, {
      globalInterceptors: this.globalInterceptors,
      baseUrl: this.baseUrl,
      transport: this.transport,
      retry: this.retry,
    });
  }

  /**
   * Sends an HTTP request and streams the response body as chunks.
   *
   * Use this for large responses where you want to process data as it arrives,
   * rather than waiting for the complete response. Chunks can be received as
   * raw binary (Uint8Array) or decoded text (string).
   *
   * **Important:** This method is callback-based and returns immediately.
   * Cancel the stream with the returned handle's `close()` or with an AbortController.
   *
   * @param request - Request configuration with streaming callbacks
   * @returns A handle: `close()` stops the stream silently, `done` resolves once it has ended (completed, failed or closed)
   *
   * @example
   * ```typescript
   * const controller = new AbortController();
   *
   * // Stream as text
   * client.fetchStream({
   *   method: 'GET',
   *   url: '/api/large-file.txt',
   *   decodeToString: true,
   *   signal: controller.signal,
   *   onData: (chunk) => console.log('Received:', chunk),
   *   onError: (error) => console.error('Error:', error),
   *   onComplete: () => console.log('Stream complete')
   * });
   *
   * // Stream as binary
   * client.fetchStream({
   *   method: 'GET',
   *   url: '/api/file.bin',
   *   onData: (chunk) => processBytes(chunk),
   *   onComplete: () => console.log('Done')
   * });
   *
   * // Cancel the stream
   * controller.abort();
   *
   * // Or use the returned handle
   * const stream = client.fetchStream({ method: 'GET', url: '/api/logs', decodeToString: true, onData: print });
   * stopButton.onclick = () => stream.close();
   * await stream.done;
   * ```
   */
  fetchStream(request: HttpStreamRequest): HttpStreamHandle {
    return fetchHttpStream(request, { globalInterceptors: this.globalInterceptors, baseUrl: this.baseUrl, transport: this.transport });
  }

  /**
   * Connects to a Server-Sent Events (SSE) endpoint.
   *
   * SSE provides real-time server-to-client communication over HTTP. Events are
   * automatically parsed according to the SSE specification (W3C EventSource).
   *
   * **Features:**
   * - Automatic event parsing with optional JSON data parsing
   * - Auto-reconnect with exponential backoff
   * - Last-Event-ID tracking for resumable connections
   * - Support for custom event types
   *
   * **Important:** This method is callback-based and returns immediately.
   * Close the connection with the returned handle's `close()` or with an AbortController.
   *
   * @typeParam T - The expected type of the event data (when parseJson is true)
   * @param request - SSE request configuration with event callbacks
   * @returns A handle: `close()` closes the connection (no reconnect), `done` resolves once it has ended for good
   *
   * @example
   * ```typescript
   * const controller = new AbortController();
   *
   * // Basic SSE connection
   * client.sse({
   *   method: 'GET',
   *   url: '/api/events',
   *   signal: controller.signal,
   *   onEvent: (event) => {
   *     console.log('Event type:', event.event);
   *     console.log('Data:', event.data);
   *     console.log('ID:', event.id);
   *   },
   *   onError: (error) => console.error(error),
   *   onComplete: () => console.log('Connection closed')
   * });
   *
   * // With auto-reconnect and JSON parsing
   * client.sse<{ message: string }>({
   *   method: 'GET',
   *   url: '/api/notifications',
   *   parseJson: true,
   *   autoReconnect: true,
   *   retryPolicy: {
   *     maxRetries: 5,
   *     initialInterval: 1000
   *   },
   *   onEvent: (event) => showNotification(event.data.message)
   * });
   *
   * // Close the connection
   * controller.abort();
   *
   * // Or use the returned handle
   * const events = client.sse({ method: 'GET', url: '/api/events', autoReconnect: true, onEvent: console.log });
   * events.close();
   * ```
   */
  sse<T = any>(request: HttpSseRequest<T>): HttpStreamHandle {
    return fetchSse<T>(request, { globalInterceptors: this.globalInterceptors, baseUrl: this.baseUrl, transport: this.transport });
  }

  /**
   * Streams the response body as an async iterator of string chunks (`decodeToString: true`).
   *
   * @param request - Streaming request without callbacks
   * @returns An async iterator of chunks
   */
  streamIterable(request: HttpStreamIterableRequestString): AsyncIterableIterator<string>;

  /**
   * Streams the response body as an async iterator of `Uint8Array` chunks.
   *
   * @param request - Streaming request without callbacks
   * @returns An async iterator of chunks
   */
  streamIterable(request: HttpStreamIterableRequestBinary): AsyncIterableIterator<Uint8Array>;

  /**
   * Streams the response body as an async iterator: the `for await` version of {@link HttpClient.fetchStream}.
   *
   * - Nothing is sent until the iteration starts.
   * - The download waits while the loop body is busy (backpressure): chunks are not buffered ahead of the consumer.
   * - `break` (or `return`, or an exception in the loop) cancels the stream. So does the request's `signal`, which ends the loop without an error.
   * - An error that ends the stream (`HttpError` for a non-2xx status, `HttpTimeoutError`, a network error) is thrown by the loop.
   *
   * @param request - Streaming request without callbacks
   * @returns An async iterator of chunks (`string` with `decodeToString: true`, `Uint8Array` otherwise)
   *
   * @example
   * ```typescript
   * for await (const chunk of client.streamIterable({ method: 'POST', url: '/api/chat', body: { prompt }, decodeToString: true })) {
   *   output.textContent += chunk;
   * }
   * ```
   */
  streamIterable(request: HttpStreamIterableRequest): AsyncIterableIterator<string | Uint8Array> {
    return createIterable<string | Uint8Array>((sink) =>
      runHttpStream(
        { ...request, onData: (chunk: string | Uint8Array) => sink.push(chunk) } as HttpStreamRequest,
        { globalInterceptors: this.globalInterceptors, baseUrl: this.baseUrl, transport: this.transport },
        sink.hooks
      )
    );
  }

  /**
   * Connects to a Server-Sent Events endpoint and returns the events as an async iterator: the `for await` version of {@link HttpClient.sse}.
   *
   * - Nothing is sent until the iteration starts.
   * - Reading waits while the loop body is busy (backpressure).
   * - `break` (or `return`, or an exception in the loop) closes the connection and stops reconnecting. So does the request's `signal`,
   *   which ends the loop without an error.
   * - The loop ends when the connection ends for good (see `onComplete` in {@link HttpClient.sse}), and throws the error that ended it,
   *   if any (wrong `Content-Type`, maximum retries reached, or any failure without `autoReconnect`). With `autoReconnect`, errors it
   *   recovers from are not thrown.
   *
   * @typeParam T - The expected type of the event data (when parseJson is true)
   * @param request - SSE request without `onEvent`, `onError` and `onComplete`
   * @returns An async iterator of events
   *
   * @example
   * ```typescript
   * for await (const event of client.sseIterable<Notification>({ method: 'GET', url: '/api/notifications', parseJson: true, autoReconnect: true })) {
   *   show(event.data);
   * }
   * ```
   */
  sseIterable<T = any>(request: HttpSseIterableRequest<T>): AsyncIterableIterator<SseEvent<T>> {
    return createIterable<SseEvent<T>>((sink) =>
      runSse<T>(
        { ...request, onEvent: (event) => sink.push(event) },
        { globalInterceptors: this.globalInterceptors, baseUrl: this.baseUrl, transport: this.transport },
        sink.hooks
      )
    );
  }
}
