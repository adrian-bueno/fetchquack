import { type Injector, inject } from '@angular/core';
import { NgxHttpClient } from 'fetchquack/ngx';
import type { HttpInterceptorFn } from 'fetchquack';
import { firstValueFrom, lastValueFrom, take, toArray } from 'rxjs';

import { API_URL } from './app.config';

/**
 * Exposes NgxHttpClient scenarios on `window.ngxHarness` so the Playwright
 * e2e suite (test/angular/e2e) can run the same checks on every Angular major.
 * Every function returns a JSON-serializable result.
 */
export function installHarness(injector: Injector, angularVersion: string): void {
  const http = injector.get(NgxHttpClient);
  const api = injector.get(API_URL);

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
  };

  (window as any).ngxHarness = harness;
  (window as any).ngxHarnessReady = true;
}
