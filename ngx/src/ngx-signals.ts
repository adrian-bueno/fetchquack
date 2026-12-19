import { assertInInjectionContext, computed, DestroyRef, Injector, inject, type Signal, signal } from '@angular/core';
import type { SseEvent } from 'fetchquack';
import type { Observable, Subscription } from 'rxjs';

import { NgxHttpClient } from './ngx-http-client';
import type { NgxHttpRequestObservable, NgxHttpSseRequest, NgxHttpStreamRequestString } from './ngx-http-request';

/**
 * Options shared by {@link fetchSignal}, {@link fetchStreamSignal} and {@link sseSignal}.
 *
 * @example
 * ```typescript
 * // Outside an injection context (e.g. in ngOnInit), pass the injector explicitly
 * private readonly injector = inject(Injector);
 * ngOnInit() {
 *   this.user = fetchSignal<User>({ method: 'GET', url: '/api/user' }, { injector: this.injector });
 * }
 * ```
 */
export interface NgxSignalOptions {
  /**
   * Injector used to get `NgxHttpClient` and the `DestroyRef` that cancels the request.
   * Required when the helper is called outside an injection context.
   */
  injector?: Injector;
  /**
   * Send the request (or open the connection) right away. Default: `true`.
   * With `false` the status stays `'idle'` until `reload()` is called.
   */
  immediate?: boolean;
}

/** A request for {@link fetchSignal}, or a function that returns it (called on every load). */
export type NgxSignalRequestSource<R> = R | (() => R);

/**
 * Request accepted by {@link fetchSignal}: an Observable-mode request without `observe`, `throwHttpErrors` (HTTP errors
 * always go to `error()`) and the deprecated `parseJson`/`decodeToString` flags. Use `responseType` to read text or bytes.
 */
export interface NgxFetchSignalRequest
  extends Omit<NgxHttpRequestObservable, 'observe' | 'throwHttpErrors' | 'parseJson' | 'decodeToString'> {}

/** Status of a {@link fetchSignal}. */
export type NgxFetchSignalStatus = 'idle' | 'loading' | 'resolved' | 'error' | 'aborted';

/**
 * Signal-based state of a request made with {@link fetchSignal}.
 *
 * @example
 * ```typescript
 * readonly user = fetchSignal<User>({ method: 'GET', url: '/api/user' });
 * // template: @if (user.isLoading()) { … } @else if (user.error()) { … } @else { {{ user.value()?.name }} }
 * ```
 */
export interface NgxFetchSignal<T> {
  /** The response body of the last successful request. Kept while a reload is in flight; `undefined` before the first success. */
  readonly value: Signal<T | undefined>;
  /** The error of the last request (`HttpError`, `HttpTimeoutError`, …), or `undefined`. Cleared on reload. */
  readonly error: Signal<unknown>;
  /** `'idle'` (not started), `'loading'`, `'resolved'`, `'error'` or `'aborted'` (by `abort()`). */
  readonly status: Signal<NgxFetchSignalStatus>;
  /** `true` while a request is in flight. */
  readonly isLoading: Signal<boolean>;
  /** Sends the request again, aborting the one in flight. Pass a request to replace it for this and later loads. */
  reload(request?: NgxSignalRequestSource<NgxFetchSignalRequest>): void;
  /** Aborts the request in flight. The status becomes `'aborted'`; `value` is kept. */
  abort(): void;
}

/** Status of a {@link fetchStreamSignal}. */
export type NgxFetchStreamSignalStatus = 'idle' | 'loading' | 'streaming' | 'complete' | 'error' | 'aborted';

/** Request accepted by {@link fetchStreamSignal}: a text stream request (`decodeToString` is always `true`). */
export interface NgxFetchStreamSignalRequest extends Omit<NgxHttpStreamRequestString, 'decodeToString'> {}

/**
 * Signal-based state of a text stream opened with {@link fetchStreamSignal}.
 *
 * @example
 * ```typescript
 * readonly answer = fetchStreamSignal({ method: 'POST', url: '/api/chat', body: { prompt: 'Hi' } });
 * // template: <p>{{ answer.value() }}</p> @if (answer.isLoading()) { <spinner /> }
 * ```
 */
export interface NgxFetchStreamSignal {
  /** All the text received so far. Reset to `''` on reload. */
  readonly value: Signal<string>;
  /** The error that ended the stream, or `undefined`. */
  readonly error: Signal<unknown>;
  /** `'idle'`, `'loading'` (no chunk yet), `'streaming'`, `'complete'`, `'error'` or `'aborted'` (by `abort()`). */
  readonly status: Signal<NgxFetchStreamSignalStatus>;
  /** `true` while the stream is loading or streaming. */
  readonly isLoading: Signal<boolean>;
  /** Starts the stream again from scratch, aborting the current one. Pass a request to replace it. */
  reload(request?: NgxSignalRequestSource<NgxFetchStreamSignalRequest>): void;
  /** Aborts the stream. The status becomes `'aborted'`; the text received so far is kept. */
  abort(): void;
}

/** Status of an {@link sseSignal}. */
export type NgxSseSignalStatus = 'idle' | 'connecting' | 'open' | 'closed' | 'error';

/**
 * Signal-based state of an SSE connection opened with {@link sseSignal}.
 *
 * @example
 * ```typescript
 * readonly prices = sseSignal<Price>({ method: 'GET', url: '/api/prices', parseJson: true, autoReconnect: true });
 * // template: {{ prices.status() }} — {{ prices.value()?.data.amount }}
 * ```
 */
export interface NgxSseSignal<T> {
  /** The latest event, or `undefined` before the first one. Kept on reconnect and after the connection ends. */
  readonly value: Signal<SseEvent<T> | undefined>;
  /** The error that ended the connection, or `undefined`. Transient errors with `autoReconnect` don't set it. */
  readonly error: Signal<unknown>;
  /**
   * `'idle'`, `'connecting'` (first connection or waiting to reconnect), `'open'`, `'closed'` (the server ended the
   * stream, or `close()` was called) or `'error'`.
   */
  readonly status: Signal<NgxSseSignalStatus>;
  /** Opens a new connection, closing the current one. Pass a request to replace it. */
  reload(request?: NgxSignalRequestSource<NgxHttpSseRequest<T>>): void;
  /** Closes the connection. The status becomes `'closed'`. */
  close(): void;
}

/** @internal Shared lifecycle: one subscription at a time, cancelled on reload, abort and destroy. */
class SignalRequestRunner<R> {
  private subscription: Subscription | null = null;
  private destroyed = false;

  constructor(
    destroyRef: DestroyRef,
    private source: NgxSignalRequestSource<R>
  ) {
    destroyRef.onDestroy(() => {
      this.destroyed = true;
      this.cancel();
    });
  }

  /** Cancels the current request and starts a new one. Returns `false` once destroyed. */
  start(source: NgxSignalRequestSource<R> | undefined, subscribe: (request: R) => Subscription): boolean {
    if (this.destroyed) return false;
    if (source !== undefined) this.source = source;
    this.cancel();
    const request = typeof this.source === 'function' ? (this.source as () => R)() : this.source;
    const subscription = subscribe(request);
    // A synchronous completion already ran; keep the subscription only while it can still emit
    this.subscription = subscription.closed ? null : subscription;
    return true;
  }

  /** Unsubscribes (which aborts the request). Returns `true` if a request was in flight. */
  cancel(): boolean {
    const active = this.subscription !== null && !this.subscription.closed;
    this.subscription?.unsubscribe();
    this.subscription = null;
    return active;
  }

  /** Called when the current request settles. */
  done(): void {
    this.subscription = null;
  }
}

/** @internal */
function resolveInjector(fn: (...args: never[]) => unknown, options: NgxSignalOptions | undefined): Injector {
  if (options?.injector) return options.injector;
  assertInInjectionContext(fn);
  return inject(Injector);
}

/**
 * Makes an HTTP request with `NgxHttpClient` and exposes the result as Angular signals.
 *
 * - Must be called in an injection context (a field initializer, a constructor, or `runInInjectionContext`),
 *   or with `{ injector }`.
 * - The request is aborted when the injection context is destroyed (e.g. the component), on `abort()` and on `reload()`.
 * - The request is not reactive: it isn't re-sent when signals it reads change. Pass a function and call `reload()`
 *   to send it again with fresh values.
 * - Uses only Angular 17 APIs (`signal`, `computed`, `DestroyRef`), so it works with zone.js and zoneless.
 *
 * @typeParam T - Type of the parsed JSON body (ignored for `responseType: 'text' | 'bytes'`)
 * @param request - The request, or a function that returns it (evaluated on every load)
 * @param options - `injector` and `immediate`
 *
 * @example
 * ```typescript
 * @Component({
 *   template: `
 *     @switch (user.status()) {
 *       @case ('loading') { <p>Loading…</p> }
 *       @case ('error') { <p>Failed: {{ user.error() }}</p> }
 *       @case ('resolved') { <p>{{ user.value()?.name }}</p> }
 *     }
 *     <button (click)="user.reload()">Refresh</button>
 *   `,
 * })
 * export class UserComponent {
 *   readonly id = signal(1);
 *   readonly user = fetchSignal<User>(() => ({ method: 'GET', url: `/api/users/${this.id()}` }));
 * }
 * ```
 */
export function fetchSignal(
  request: NgxSignalRequestSource<NgxFetchSignalRequest & { responseType: 'text' }>,
  options?: NgxSignalOptions
): NgxFetchSignal<string>;
export function fetchSignal(
  request: NgxSignalRequestSource<NgxFetchSignalRequest & { responseType: 'bytes' }>,
  options?: NgxSignalOptions
): NgxFetchSignal<Uint8Array>;
export function fetchSignal<T = any>(
  request: NgxSignalRequestSource<NgxFetchSignalRequest & { responseType?: 'json' }>,
  options?: NgxSignalOptions
): NgxFetchSignal<T>;
export function fetchSignal<T = any>(
  request: NgxSignalRequestSource<NgxFetchSignalRequest>,
  options?: NgxSignalOptions
): NgxFetchSignal<T> {
  const injector = resolveInjector(fetchSignal, options);
  const http = injector.get(NgxHttpClient);
  const runner = new SignalRequestRunner(injector.get(DestroyRef), request);

  const value = signal<T | undefined>(undefined);
  const error = signal<unknown>(undefined);
  const status = signal<NgxFetchSignalStatus>('idle');

  const load = (source?: NgxSignalRequestSource<NgxFetchSignalRequest>) => {
    runner.start(source, (req) => {
      error.set(undefined);
      status.set('loading');
      const result$ = http.fetch({ ...req, returnObservable: true } as never) as Observable<T>;
      return result$.subscribe({
        next: (data) => {
          runner.done();
          value.set(data);
          status.set('resolved');
        },
        error: (err: unknown) => {
          runner.done();
          error.set(err);
          status.set('error');
        },
      });
    });
  };

  if (options?.immediate !== false) load();

  return {
    value: value.asReadonly(),
    error: error.asReadonly(),
    status: status.asReadonly(),
    isLoading: computed(() => status() === 'loading'),
    reload: load,
    abort: () => {
      if (runner.cancel()) status.set('aborted');
    },
  };
}

/**
 * Streams a text response with `NgxHttpClient.fetchStream` and exposes the accumulated text as Angular signals.
 * Handy for AI chat completions and logs.
 *
 * Same lifecycle as {@link fetchSignal}: needs an injection context (or `{ injector }`), and the stream is
 * aborted on destroy, `abort()` and `reload()`.
 *
 * @param request - The text stream request (`decodeToString` is always `true`), or a function that returns it
 * @param options - `injector` and `immediate`
 *
 * @example
 * ```typescript
 * @Component({
 *   template: `
 *     <button (click)="answer.reload()" [disabled]="answer.isLoading()">Ask</button>
 *     <pre>{{ answer.value() }}</pre>
 *   `,
 * })
 * export class ChatComponent {
 *   readonly prompt = signal('Hello');
 *   readonly answer = fetchStreamSignal(() => ({ method: 'POST', url: '/api/chat', body: { prompt: this.prompt() } }), { immediate: false });
 * }
 * ```
 */
export function fetchStreamSignal(
  request: NgxSignalRequestSource<NgxFetchStreamSignalRequest>,
  options?: NgxSignalOptions
): NgxFetchStreamSignal {
  const injector = resolveInjector(fetchStreamSignal, options);
  const http = injector.get(NgxHttpClient);
  const runner = new SignalRequestRunner(injector.get(DestroyRef), request);

  const value = signal('');
  const error = signal<unknown>(undefined);
  const status = signal<NgxFetchStreamSignalStatus>('idle');

  const load = (source?: NgxSignalRequestSource<NgxFetchStreamSignalRequest>) => {
    runner.start(source, (req) => {
      value.set('');
      error.set(undefined);
      status.set('loading');
      return http.fetchStream({ ...req, decodeToString: true }).subscribe({
        next: (chunk) => {
          value.update((text) => text + chunk);
          status.set('streaming');
        },
        error: (err: unknown) => {
          runner.done();
          error.set(err);
          status.set('error');
        },
        complete: () => {
          runner.done();
          status.set('complete');
        },
      });
    });
  };

  if (options?.immediate !== false) load();

  return {
    value: value.asReadonly(),
    error: error.asReadonly(),
    status: status.asReadonly(),
    isLoading: computed(() => status() === 'loading' || status() === 'streaming'),
    reload: load,
    abort: () => {
      if (runner.cancel()) status.set('aborted');
    },
  };
}

/**
 * Opens a Server-Sent Events connection with `NgxHttpClient.sse` and exposes the latest event and the
 * connection status as Angular signals.
 *
 * - Same lifecycle as {@link fetchSignal}: needs an injection context (or `{ injector }`), and the connection is
 *   closed on destroy, `close()` and `reload()`.
 * - The status follows the connection: `'connecting'` → `'open'` (the request's `onOpen`), back to `'connecting'`
 *   while waiting to reconnect (`onRetry`, with `autoReconnect`), then `'closed'` or `'error'`.
 *   Your own `onOpen`/`onRetry` callbacks still run.
 *
 * @typeParam T - Type of the parsed event data
 * @param request - The SSE request, or a function that returns it
 * @param options - `injector` and `immediate`
 *
 * @example
 * ```typescript
 * @Component({
 *   template: `
 *     <span>{{ notifications.status() }}</span>
 *     <p>{{ notifications.value()?.data.message }}</p>
 *   `,
 * })
 * export class NotificationsComponent {
 *   readonly notifications = sseSignal<Notification>({
 *     method: 'GET',
 *     url: '/api/notifications',
 *     parseJson: true,
 *     autoReconnect: true,
 *   });
 * }
 * ```
 */
export function sseSignal<T = any>(request: NgxSignalRequestSource<NgxHttpSseRequest<T>>, options?: NgxSignalOptions): NgxSseSignal<T> {
  const injector = resolveInjector(sseSignal, options);
  const http = injector.get(NgxHttpClient);
  const runner = new SignalRequestRunner(injector.get(DestroyRef), request);

  const value = signal<SseEvent<T> | undefined>(undefined);
  const error = signal<unknown>(undefined);
  const status = signal<NgxSseSignalStatus>('idle');

  const load = (source?: NgxSignalRequestSource<NgxHttpSseRequest<T>>) => {
    runner.start(source, (req) => {
      error.set(undefined);
      status.set('connecting');
      // Each connection gets its own flag, so callbacks from a replaced connection can't change the status
      let current = true;
      const subscription = http
        .sse<T>({
          ...req,
          onOpen: (event) => {
            if (current) status.set('open');
            req.onOpen?.(event);
          },
          onRetry: (event) => {
            if (current) status.set('connecting');
            req.onRetry?.(event);
          },
        })
        .subscribe({
          next: (event) => value.set(event),
          error: (err: unknown) => {
            runner.done();
            error.set(err);
            status.set('error');
          },
          complete: () => {
            runner.done();
            status.set('closed');
          },
        });
      subscription.add(() => {
        current = false;
      });
      return subscription;
    });
  };

  if (options?.immediate !== false) load();

  return {
    value: value.asReadonly(),
    error: error.asReadonly(),
    status: status.asReadonly(),
    reload: load,
    close: () => {
      if (runner.cancel()) status.set('closed');
    },
  };
}
