import { inject, Injectable, Injector } from '@angular/core';
import { Observable } from 'rxjs';
import { HttpClient, type HttpResponse, type SseEvent } from 'fetchquack';

import { wrapInterceptorsNgContext } from './wrap-interceptor-ng-context';
import type {
  NgxHttpRequest,
  NgxHttpRequestObservable,
  NgxHttpSseRequest,
  NgxHttpStreamRequest,
  NgxHttpStreamRequestBinary,
  NgxHttpStreamRequestString,
} from './ngx-http-request';

/**
 * Angular HTTP client with RxJS Observable support for streaming and SSE.
 *
 * Wraps the base `HttpClient` to provide Angular-idiomatic APIs:
 * - Observable-based responses with automatic cleanup on unsubscribe
 * - Interceptors run in Angular's injection context (can use `inject()`)
 * - Automatic AbortController management tied to Observable lifecycle
 *
 * **Injection:** Available as a root-level injectable service.
 *
 * @example
 * // In a component
 * private http = inject(NgxHttpClient);
 *
 * // Observable-based fetch
 * user$ = this.http.fetch<User>({
 *   method: 'GET',
 *   url: '/api/user',
 *   returnObservable: true
 * });
 *
 * @example
 * // Promise-based fetch
 * async loadData() {
 *   const data = await this.http.fetch({ method: 'GET', url: '/api/data' });
 * }
 *
 * @example
 * // Streaming with automatic cleanup
 * streamResponse() {
 *   return this.http.fetchStream({
 *     method: 'POST',
 *     url: '/api/stream',
 *     decodeToString: true
 *   }).pipe(takeUntilDestroyed());
 * }
 */
@Injectable({ providedIn: 'root' })
export class NgxHttpClient {
  /** Base HTTP client instance (injected or created) */
  private readonly httpClient = inject(HttpClient, { optional: true }) ?? new HttpClient();

  /** Angular injector for running interceptors in injection context */
  private readonly injector = inject(Injector);

  /**
   * Makes an HTTP request and returns the complete response body.
   *
   * Supports both Promise and Observable return types:
   * - `returnObservable: true` - Returns Observable with automatic abort on unsubscribe
   * - `returnObservable: false` (default) - Returns Promise, user manages AbortSignal
   *
   * @example
   * // Observable (auto-managed lifecycle)
   * this.http.fetch<User>({
   *   method: 'GET',
   *   url: '/api/user',
   *   returnObservable: true
   * }).subscribe(user => console.log(user));
   *
   * @example
   * // Promise with manual abort
   * const ctrl = new AbortController();
   * const user = await this.http.fetch<User>({
   *   method: 'GET',
   *   url: '/api/user',
   *   signal: ctrl.signal
   * });
   *
   * @example
   * // Binary response
   * this.http.fetch({
   *   method: 'GET',
   *   url: '/api/image.png',
   *   responseType: 'bytes',
   *   returnObservable: true
   * }).subscribe(bytes => processImage(bytes));
   *
   * @example
   * // Status and headers too (observe: 'response'), or the native Response (observe: 'raw')
   * const { data, headers } = await this.http.fetch<User[]>({ method: 'GET', url: '/api/users', observe: 'response' });
   * const total = Number(headers.get('X-Total-Count'));
   */
  // observe: 'raw' → the native Response with its body unread
  fetch(request: NgxHttpRequestObservable & { observe: 'raw'; returnObservable: true }): Observable<Response>;
  fetch(request: NgxHttpRequest & { observe: 'raw'; returnObservable?: false }): Promise<Response>;
  // observe: 'response' → the body with the status and headers (HttpResponse)
  fetch(
    request: NgxHttpRequestObservable & { observe: 'response'; responseType: 'text'; returnObservable: true }
  ): Observable<HttpResponse<string>>;
  fetch(request: NgxHttpRequest & { observe: 'response'; responseType: 'text'; returnObservable?: false }): Promise<HttpResponse<string>>;
  fetch(
    request: NgxHttpRequestObservable & { observe: 'response'; responseType: 'bytes'; returnObservable: true }
  ): Observable<HttpResponse<Uint8Array>>;
  fetch(
    request: NgxHttpRequest & { observe: 'response'; responseType: 'bytes'; returnObservable?: false }
  ): Promise<HttpResponse<Uint8Array>>;
  fetch<T = any>(
    request: NgxHttpRequestObservable & {
      observe: 'response';
      responseType?: 'json';
      parseJson?: true;
      decodeToString?: true;
      emptyBody: 'undefined';
      returnObservable: true;
    }
  ): Observable<HttpResponse<T | undefined>>;
  fetch<T = any>(
    request: NgxHttpRequest & {
      observe: 'response';
      responseType?: 'json';
      parseJson?: true;
      decodeToString?: true;
      emptyBody: 'undefined';
      returnObservable?: false;
    }
  ): Promise<HttpResponse<T | undefined>>;
  fetch<T = any>(
    request: NgxHttpRequestObservable & {
      observe: 'response';
      responseType?: 'json';
      parseJson?: true;
      decodeToString?: true;
      returnObservable: true;
    }
  ): Observable<HttpResponse<T>>;
  fetch<T = any>(
    request: NgxHttpRequest & {
      observe: 'response';
      responseType?: 'json';
      parseJson?: true;
      decodeToString?: true;
      returnObservable?: false;
    }
  ): Promise<HttpResponse<T>>;
  fetch(request: NgxHttpRequestObservable & { observe?: 'body'; responseType: 'text'; returnObservable: true }): Observable<string>;
  fetch(request: NgxHttpRequest & { observe?: 'body'; responseType: 'text'; returnObservable?: false }): Promise<string>;
  fetch(request: NgxHttpRequestObservable & { observe?: 'body'; responseType: 'bytes'; returnObservable: true }): Observable<Uint8Array>;
  fetch(request: NgxHttpRequest & { observe?: 'body'; responseType: 'bytes'; returnObservable?: false }): Promise<Uint8Array>;
  /** @deprecated Use `responseType: 'bytes'` instead of `decodeToString: false`. */
  fetch(
    request: NgxHttpRequestObservable & { observe?: 'body'; responseType?: undefined; decodeToString: false; returnObservable: true }
  ): Observable<Uint8Array>;
  /** @deprecated Use `responseType: 'bytes'` instead of `decodeToString: false`. */
  fetch(
    request: NgxHttpRequest & { observe?: 'body'; responseType?: undefined; decodeToString: false; returnObservable?: false }
  ): Promise<Uint8Array>;
  /** @deprecated Use `responseType: 'text'` instead of `parseJson: false`. */
  fetch(
    request: NgxHttpRequestObservable & {
      observe?: 'body';
      responseType?: undefined;
      parseJson: false;
      decodeToString?: true;
      returnObservable: true;
    }
  ): Observable<string>;
  /** @deprecated Use `responseType: 'text'` instead of `parseJson: false`. */
  fetch(
    request: NgxHttpRequest & {
      observe?: 'body';
      responseType?: undefined;
      parseJson: false;
      decodeToString?: true;
      returnObservable?: false;
    }
  ): Promise<string>;
  fetch<T = any>(
    request: NgxHttpRequestObservable & {
      observe?: 'body';
      responseType?: 'json';
      parseJson?: true;
      decodeToString?: true;
      emptyBody: 'undefined';
      returnObservable: true;
    }
  ): Observable<T | undefined>;
  fetch<T = any>(
    request: NgxHttpRequest & {
      observe?: 'body';
      responseType?: 'json';
      parseJson?: true;
      decodeToString?: true;
      emptyBody: 'undefined';
      returnObservable?: false;
    }
  ): Promise<T | undefined>;
  fetch<T = any>(
    request: NgxHttpRequestObservable & {
      observe?: 'body';
      responseType?: 'json';
      parseJson?: true;
      decodeToString?: true;
      returnObservable: true;
    }
  ): Observable<T>;
  fetch<T = any>(
    request: NgxHttpRequest & { observe?: 'body'; responseType?: 'json'; parseJson?: true; decodeToString?: true; returnObservable?: false }
  ): Promise<T>;
  fetch(request: (NgxHttpRequest | NgxHttpRequestObservable) & { returnObservable?: boolean }): Promise<unknown> | Observable<unknown> {
    return this.run(request, (req) => this.httpClient.fetch(req));
  }

  /**
   * Runs a Promise-based request in Promise or Observable mode, with the interceptors in the Angular injection context.
   * In Observable mode the request is aborted when the subscriber unsubscribes.
   */
  private run<R>(
    request: (NgxHttpRequest | NgxHttpRequestObservable) & { returnObservable?: boolean },
    send: (request: NgxHttpRequest) => Promise<R>
  ): Promise<R> | Observable<R> {
    // Wrap interceptors to run in Angular injection context
    const { returnObservable, ...rest } = request;
    const wrappedRequest: NgxHttpRequest = { ...rest, interceptors: wrapInterceptorsNgContext(request.interceptors, this.injector) };

    // Promise mode: pass through to base client
    if (!returnObservable) return send(wrappedRequest);

    // Observable mode: manage AbortController internally
    return new Observable<R>((observer) => {
      const abortController = new AbortController();
      let settled = false;

      send({ ...wrappedRequest, signal: abortController.signal })
        .then((result) => {
          settled = true;
          observer.next(result);
          observer.complete();
        })
        .catch((error: unknown) => {
          settled = true;
          observer.error(error);
        });

      // Cleanup: abort the request when unsubscribed before it settles. Not after: with observe: 'raw' the
      // emitted Response's body is still unread, and aborting the signal would cancel reading it.
      return () => {
        if (!settled) abortController.abort();
      };
    });
  }

  /**
   * Streams HTTP response body as Observable of chunks.
   *
   * Automatically manages AbortController - request is cancelled when
   * the Observable subscription is disposed (unsubscribed).
   *
   * @example
   * // Text streaming (AI chat, logs)
   * this.http.fetchStream({
   *   method: 'POST',
   *   url: '/api/chat',
   *   body: { prompt: 'Hello' },
   *   decodeToString: true
   * }).subscribe({
   *   next: (text) => this.output += text,
   *   complete: () => console.log('Stream complete')
   * });
   *
   * @example
   * // Binary streaming (file download)
   * this.http.fetchStream({
   *   method: 'GET',
   *   url: '/api/file.bin',
   *   decodeToString: false
   * }).subscribe(chunk => writer.write(chunk));
   *
   * @param request - Stream request configuration
   * @returns Observable emitting chunks (Uint8Array or string based on decodeToString)
   */
  fetchStream(request: NgxHttpStreamRequestBinary): Observable<Uint8Array>;
  fetchStream(request: NgxHttpStreamRequestString): Observable<string>;
  fetchStream(request: NgxHttpStreamRequest): Observable<Uint8Array | string> {
    return new Observable<Uint8Array | string>((observer) => {
      const abortController = new AbortController();

      // Delegate to base client with Observable callbacks
      this.httpClient.fetchStream({
        ...request,
        signal: abortController.signal,
        interceptors: wrapInterceptorsNgContext(request.interceptors, this.injector),
        onData: (chunk: Uint8Array | string) => observer.next(chunk),
        onError: (error: Error) => observer.error(error),
        onComplete: () => observer.complete(),
      });

      // Cleanup: abort stream when Observable unsubscribed
      return () => abortController.abort();
    });
  }

  /**
   * Connects to a Server-Sent Events endpoint and returns an Observable of events.
   *
   * Automatically manages AbortController - connection is closed when
   * the Observable subscription is disposed (unsubscribed).
   *
   * **Errors:**
   * - Without `autoReconnect`, the first error errors the Observable.
   * - With `autoReconnect`, transient errors (failed request, dropped stream) do not end the
   *   Observable: the base client reconnects and events keep flowing. The Observable only errors
   *   on terminal failures (maximum retries reached, invalid Content-Type).
   *
   * The Observable completes when the connection ends for good (see `HttpClient.sse` `onComplete`).
   *
   * @typeParam T - Type of parsed event data
   * @param request - SSE request configuration
   * @returns Observable emitting SseEvent objects
   *
   * @example
   * // Basic SSE subscription
   * this.http.sse<Notification>({
   *   method: 'GET',
   *   url: '/api/notifications',
   *   parseJson: true
   * }).pipe(
   *   takeUntilDestroyed()
   * ).subscribe(event => {
   *   console.log(`${event.event}: ${event.data.message}`);
   * });
   *
   * @example
   * // With auto-reconnect
   * this.http.sse<ChatMessage>({
   *   method: 'GET',
   *   url: '/api/chat/stream',
   *   parseJson: true,
   *   autoReconnect: true,
   *   retryPolicy: { maxRetries: 5, initialInterval: 1000 }
   * }).subscribe({
   *   next: (event) => this.handleMessage(event.data),
   *   error: (err) => this.handleDisconnect(err)
   * });
   */
  sse<T = any>(request: NgxHttpSseRequest<T>): Observable<SseEvent<T>> {
    return new Observable<SseEvent<T>>((observer) => {
      const abortController = new AbortController();

      // With autoReconnect, an error is only terminal when the base client finishes the
      // connection right after reporting it (it calls onComplete synchronously). Otherwise it
      // reconnects, so the error must not end the Observable (that would abort the reconnect).
      let pendingError: unknown = null;

      // Delegate to base SSE client with Observable callbacks
      this.httpClient.sse<T>({
        ...request,
        signal: abortController.signal,
        interceptors: wrapInterceptorsNgContext(request.interceptors, this.injector),
        onEvent: (event: SseEvent<T>) => observer.next(event),
        onError: (error: unknown) => {
          if (!request.autoReconnect) {
            observer.error(error);
            return;
          }
          pendingError = error;
          queueMicrotask(() => {
            // No onComplete in the same tick: transient error, the client is reconnecting
            pendingError = null;
          });
        },
        onComplete: () => {
          if (pendingError !== null) {
            observer.error(pendingError);
          } else {
            observer.complete();
          }
        },
      });

      // Cleanup: close SSE connection when Observable unsubscribed
      return () => abortController.abort();
    });
  }
}
