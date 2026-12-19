import { createEnvironmentInjector, EnvironmentInjector, type Injector, inject, runInInjectionContext } from '@angular/core';
import { fetchSignal, NgxHttpClient, type NgxSseSignal, provideNgxHttpClient, sseSignal, fetchStreamSignal } from 'fetchquack/ngx';
import type { HttpInterceptorFn } from 'fetchquack';
import { firstValueFrom, lastValueFrom, take, toArray } from 'rxjs';

import { API_URL } from './app.config';

/** Polls `predicate` (signals are read without an effect) until it is true or the timeout ends. */
async function waitFor(predicate: () => boolean, timeout = 5000): Promise<void> {
  const end = Date.now() + timeout;
  while (!predicate()) {
    if (Date.now() > end) throw new Error('waitFor timed out');
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

/**
 * Exposes NgxHttpClient scenarios on `window.ngxHarness` so the Playwright
 * e2e suite (test/angular/e2e) can run the same checks on every Angular major.
 * Every function returns a JSON-serializable result.
 */
export function installHarness(injector: Injector, angularVersion: string): void {
  const http = injector.get(NgxHttpClient);
  const api = injector.get(API_URL);
  const envInjector = injector.get(EnvironmentInjector);
  /** Runs `fn` in a child injector, like a component would, so the test can destroy it. */
  const inChildContext = <T>(fn: () => T): { result: T; destroy: () => void } => {
    const child = createEnvironmentInjector([], envInjector);
    return { result: runInInjectionContext(child, fn), destroy: () => child.destroy() };
  };

  const harness = {
    angularVersion,

    async fetchPromise() {
      return http.fetch<{ message: string }>({ method: 'GET', url: `${api}/json` });
    },

    async fetchObservable() {
      return firstValueFrom(http.fetch<{ message: string }>({ method: 'GET', url: `${api}/json`, returnObservable: true }));
    },

    async fetchText() {
      return http.fetch({ method: 'GET', url: `${api}/json`, parseJson: false });
    },

    async fetchResponseType() {
      const text = await http.fetch({ method: 'GET', url: `${api}/json`, responseType: 'text' });
      const bytes = await firstValueFrom(
        http.fetch({ method: 'GET', url: `${api}/download?size=5`, responseType: 'bytes', returnObservable: true })
      );
      return { text: typeof text, bytes: bytes instanceof Uint8Array ? bytes.length : -1 };
    },

    async fetchObserveResponsePromise() {
      const response = await http.fetch<{ status: number }>({ method: 'GET', url: `${api}/status?code=201`, observe: 'response' });
      return { data: response.data, status: response.status, contentType: response.headers.get('content-type') };
    },

    async fetchObserveResponseObservable() {
      const response = await firstValueFrom(
        http.fetch({ method: 'GET', url: `${api}/download?size=4`, responseType: 'text', observe: 'response', returnObservable: true })
      );
      return { data: response.data, status: response.status };
    },

    async fetchObserveRaw() {
      const promised = await http.fetch({ method: 'GET', url: `${api}/download?size=6`, observe: 'raw' });
      const observed = await firstValueFrom(
        http.fetch({ method: 'GET', url: `${api}/download?size=2`, observe: 'raw', returnObservable: true })
      );
      return { promised: (await promised.blob()).size, observed: await observed.text() };
    },

    async fetchHeadersInit() {
      const fromHeaders = await http.fetch<Record<string, string>>({
        method: 'GET',
        url: `${api}/headers`,
        headers: new Headers({ 'X-Ngx': 'a' }),
      });
      const fromPairs = await firstValueFrom(
        http.fetch<Record<string, string>>({ method: 'GET', url: `${api}/headers`, headers: [['X-Ngx', 'b']], returnObservable: true })
      );
      return [fromHeaders['x-ngx'], fromPairs['x-ngx']];
    },

    async fetchPost() {
      return http.fetch<{ hello: string }>({ method: 'POST', url: `${api}/echo`, body: { hello: 'angular' } });
    },

    async fetchError() {
      try {
        await http.fetch({ method: 'GET', url: `${api}/status?code=404` });
        return { thrown: false };
      } catch (error: any) {
        return { thrown: true, name: error?.name, statusCode: error?.statusCode };
      }
    },

    async globalInterceptorInject() {
      return http.fetch<Record<string, string>>({ method: 'GET', url: `${api}/headers` });
    },

    async requestInterceptorInject() {
      const requestInterceptor: HttpInterceptorFn = (ctx, next) => {
        ctx.headers['X-Request-Inject'] = inject(API_URL) === api ? 'ok' : 'wrong';
        return next(ctx);
      };
      return http.fetch<Record<string, string>>({ method: 'GET', url: `${api}/headers`, interceptors: [requestInterceptor] });
    },

    async requestMetadata() {
      const seen: unknown[] = [];
      const record: HttpInterceptorFn = (ctx, next) => {
        seen.push(ctx.metadata?.tag);
        return next(ctx);
      };
      await http.fetch({ method: 'GET', url: `${api}/json`, metadata: { tag: 'promise' }, interceptors: [record] });
      await firstValueFrom(
        http.fetch({ method: 'GET', url: `${api}/json`, metadata: { tag: 'observable' }, interceptors: [record], returnObservable: true })
      );
      await firstValueFrom(http.fetchStream({ method: 'GET', url: `${api}/stream`, metadata: { tag: 'stream' }, interceptors: [record] }), {
        defaultValue: undefined,
      });
      return seen;
    },

    async unsubscribeAbortsFetch() {
      let aborted = false;
      const detectAbort: HttpInterceptorFn = async (ctx, next) => {
        try {
          return await next(ctx);
        } catch (error: any) {
          aborted = error?.name === 'AbortError';
          throw error;
        }
      };
      let emitted = false;
      const subscription = http
        .fetch({ method: 'GET', url: `${api}/json-delayed?delay=1000`, returnObservable: true, interceptors: [detectAbort] })
        .subscribe({ next: () => (emitted = true), error: () => undefined });
      await new Promise((resolve) => setTimeout(resolve, 100));
      subscription.unsubscribe();
      await new Promise((resolve) => setTimeout(resolve, 100));
      return { aborted, emitted };
    },

    async streamText() {
      const chunks = await lastValueFrom(
        http.fetchStream({ method: 'GET', url: `${api}/stream?chunks=3&delay=10`, decodeToString: true }).pipe(toArray())
      );
      return chunks.join('');
    },

    async streamBinary() {
      const chunks = await lastValueFrom(
        http.fetchStream({ method: 'GET', url: `${api}/stream-binary?chunks=3&delay=10` }).pipe(toArray())
      );
      return chunks.map((chunk) => Array.from(chunk as Uint8Array));
    },

    async sseEvents() {
      const events = await lastValueFrom(
        http
          .sse<{ message: string }>({ method: 'GET', url: `${api}/sse?count=3&delay=10&includeId=true`, parseJson: true })
          .pipe(take(3), toArray())
      );
      return events.map((event) => ({ id: event.id, data: event.data }));
    },

    /** SSE with autoReconnect: the first request fails (HTTP 500), the reconnect succeeds. */
    async sseReconnectAfterError() {
      const key = Math.random().toString(36).slice(2);
      try {
        const events = await lastValueFrom(
          http
            .sse({
              method: 'GET',
              url: `${api}/sse-flaky?key=${key}&failures=1&count=2`,
              autoReconnect: true,
              retryPolicy: { initialInterval: 50, jitter: 0, maxRetries: 3 },
            })
            .pipe(take(2), toArray())
        );
        return { data: events.map((event) => event.data) };
      } catch (error: any) {
        return { error: String(error?.message ?? error) };
      }
    },

    /** SSE with autoReconnect against an endpoint that always fails: errors once retries are exhausted. */
    async sseMaxRetriesError() {
      try {
        await lastValueFrom(
          http.sse({
            method: 'GET',
            url: `${api}/sse-always-fail`,
            autoReconnect: true,
            retryPolicy: { initialInterval: 20, jitter: 0, maxRetries: 2 },
          })
        );
        return { error: null };
      } catch (error: any) {
        return { error: String(error?.message ?? error) };
      }
    },

    /** SSE without autoReconnect completes when the server closes the stream. */
    async sseCompletes() {
      const events = await lastValueFrom(http.sse({ method: 'GET', url: `${api}/sse?count=2&delay=10` }).pipe(toArray()));
      return events.length;
    },

    /**
     * A lazy route with its own provideNgxHttpClient(): Router creates an environment injector from the route's
     * providers, as createEnvironmentInjector does here. NgxHttpClient and the signal helpers must use the route's client.
     */
    async routeLevelProvider() {
      const routeInterceptor: HttpInterceptorFn = (ctx, next) => {
        ctx.headers['X-Route-Client'] = 'admin';
        return next(ctx);
      };
      const route = createEnvironmentInjector([provideNgxHttpClient({ globalInterceptors: [routeInterceptor] })], envInjector);
      const viaClient = await route.get(NgxHttpClient).fetch<Record<string, string>>({ method: 'GET', url: `${api}/headers` });
      const ref = fetchSignal<Record<string, string>>({ method: 'GET', url: `${api}/headers` }, { injector: route });
      await waitFor(() => ref.status() !== 'loading');
      const viaSignal = ref.value() ?? {};
      const viaRoot = await http.fetch<Record<string, string>>({ method: 'GET', url: `${api}/headers` });
      route.destroy();
      const pick = (headers: Record<string, string>) => ({
        route: headers['x-route-client'] ?? null,
        global: headers['x-global-inject'] ?? null,
      });
      return { viaClient: pick(viaClient), viaSignal: pick(viaSignal), viaRoot: pick(viaRoot) };
    },

    async signalFetch() {
      const { result: ref, destroy } = inChildContext(() => fetchSignal<{ message: string }>({ method: 'GET', url: `${api}/json` }));
      const initial = { status: ref.status(), isLoading: ref.isLoading() };
      await waitFor(() => ref.status() !== 'loading');
      const final = { status: ref.status(), isLoading: ref.isLoading(), message: ref.value()?.message, error: ref.error() ?? null };
      destroy();
      return { initial, final };
    },

    async signalFetchError() {
      const { result: ref, destroy } = inChildContext(() => fetchSignal({ method: 'GET', url: `${api}/status?code=404` }));
      await waitFor(() => ref.status() !== 'loading');
      const error = ref.error() as any;
      destroy();
      return { status: ref.status(), value: ref.value() ?? null, name: error?.name, statusCode: error?.statusCode };
    },

    async signalFetchReload() {
      let code = 201;
      const { result: ref, destroy } = inChildContext(() =>
        fetchSignal<{ status: number }>(() => ({ method: 'GET', url: `${api}/status?code=${code}` }))
      );
      await waitFor(() => ref.status() === 'resolved');
      const first = ref.value()?.status;
      code = 202;
      ref.reload();
      const duringReload = { status: ref.status(), value: ref.value()?.status };
      await waitFor(() => ref.status() === 'resolved');
      const second = ref.value()?.status;
      ref.reload({ method: 'GET', url: `${api}/json`, responseType: 'text' });
      await waitFor(() => ref.status() === 'resolved');
      const third = typeof ref.value();
      destroy();
      return { first, duringReload, second, third };
    },

    async signalFetchIdleAbort() {
      let aborted = false;
      const detectAbort: HttpInterceptorFn = async (ctx, next) => {
        try {
          return await next(ctx);
        } catch (error: any) {
          aborted = error?.name === 'AbortError';
          throw error;
        }
      };
      const { result: ref, destroy } = inChildContext(() =>
        fetchSignal({ method: 'GET', url: `${api}/json-delayed?delay=1000`, interceptors: [detectAbort] }, { immediate: false })
      );
      const initial = ref.status();
      ref.reload();
      const loading = ref.status();
      await new Promise((resolve) => setTimeout(resolve, 100));
      ref.abort();
      await waitFor(() => aborted, 2000).catch(() => undefined);
      destroy();
      return { initial, loading, final: ref.status(), aborted };
    },

    async signalDestroyAborts() {
      let aborted = false;
      const detectAbort: HttpInterceptorFn = async (ctx, next) => {
        try {
          return await next(ctx);
        } catch (error: any) {
          aborted = error?.name === 'AbortError';
          throw error;
        }
      };
      const child = createEnvironmentInjector([], envInjector);
      const ref = fetchSignal({ method: 'GET', url: `${api}/json-delayed?delay=1000`, interceptors: [detectAbort] }, { injector: child });
      await new Promise((resolve) => setTimeout(resolve, 100));
      child.destroy();
      await waitFor(() => aborted, 2000).catch(() => undefined);
      return { aborted, status: ref.status() };
    },

    async signalOutsideInjectionContext() {
      try {
        fetchSignal({ method: 'GET', url: `${api}/json` });
        return { thrown: false };
      } catch (error: any) {
        return { thrown: true, message: String(error?.message ?? error) };
      }
    },

    async signalStream() {
      const { result: ref, destroy } = inChildContext(() =>
        fetchStreamSignal({ method: 'GET', url: `${api}/stream?chunks=3&delay=10` }, { immediate: false })
      );
      const initial = ref.status();
      ref.reload();
      await waitFor(() => !ref.isLoading());
      destroy();
      return { initial, status: ref.status(), value: ref.value() };
    },

    async signalSse() {
      const statusesInCallbacks: string[] = [];
      let ref!: NgxSseSignal<{ message: string }>;
      const { destroy } = inChildContext(() => {
        ref = sseSignal<{ message: string }>({
          method: 'GET',
          url: `${api}/sse?count=3&delay=10&includeId=true`,
          parseJson: true,
          onOpen: () => statusesInCallbacks.push(ref.status()),
        });
        return ref;
      });
      const initial = ref.status();
      await waitFor(() => ref.status() === 'closed' || ref.status() === 'error');
      destroy();
      return { initial, statusesInCallbacks, status: ref.status(), lastId: ref.value()?.id, error: ref.error() ?? null };
    },

    async signalSseReconnect() {
      const key = Math.random().toString(36).slice(2);
      const statusesInRetry: string[] = [];
      let ref!: NgxSseSignal<string>;
      const { destroy } = inChildContext(() => {
        ref = sseSignal<string>({
          method: 'GET',
          url: `${api}/sse-flaky?key=${key}&failures=1&count=2`,
          autoReconnect: true,
          retryPolicy: { initialInterval: 50, jitter: 0, maxRetries: 3 },
          onRetry: () => statusesInRetry.push(ref.status()),
        });
        return ref;
      });
      await waitFor(() => ref.value()?.data === 'flaky 2');
      const beforeClose = { error: ref.error() ?? null };
      ref.close();
      destroy();
      return { statusesInRetry, beforeClose, status: ref.status() };
    },
  };

  (window as any).ngxHarness = harness;
  (window as any).ngxHarnessReady = true;
}
