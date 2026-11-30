---
name: fetchquack-angular
description: Rules for the fetchquack Angular wrapper (fetchquack/ngx) — Angular 18 build baseline with support up to the latest major, allowed APIs, zone/zoneless, ng-packagr build, and how to add an Angular test app. Use when changing ngx/ or Angular compatibility.
---

# Angular wrapper (`ngx/` → `fetchquack/ngx`)

## Compatibility policy
- The library is compiled with the **Angular 18 toolchain** (ng-packagr 18, partial compilation) and must work in apps from **Angular 18 to the latest major**.
  Peer dependencies are `@angular/core`/`@angular/common` `>=18.0.0` and `rxjs >=7`.
  - Libraries compiled with an older Angular link fine in newer apps. The reverse fails.
  - Until roadmap item P1 lands, the repo still builds with Angular 19 and declares `>=17`. P1 moves the toolchain to 18 without changing the public API.
- **Only use APIs available in Angular 18:**
  - DI: `inject`, `Injectable`, `Injector`, `runInInjectionContext`, `makeEnvironmentProviders`/`EnvironmentProviders`, `DestroyRef`
  - Reactivity: `signal`, `computed`, `effect`
  - RxJS interop from `@angular/core/rxjs-interop`
  - Not allowed without a major bump: `resource`, `rxResource`, `httpResource`, `linkedSignal`, and any API marked developer preview in 18.
- It must work **with zone.js and zoneless** (zoneless is the default for new apps from v21). Don't rely on `NgZone`/zone patching. Callbacks come from `fetch`/streams.

## Structure
- `ngx/src/ngx-http-client.ts`: `NgxHttpClient` (`providedIn: 'root'`). It injects the core `HttpClient` class token (optional), falling back to `new HttpClient()`.
  - `fetch()` returns a Promise, or an Observable when `returnObservable: true`. In Observable mode, unsubscribing aborts the request.
  - `fetchStream()` and `sse()` return Observables. The teardown aborts them.
- `ngx/src/provide-ngx-http-client.ts`: `provideNgxHttpClient({ globalInterceptors })` provides the core `HttpClient` with interceptors wrapped in the injection context.
- `ngx/src/wrap-interceptor-ng-context.ts`: wraps every interceptor in `runInInjectionContext(injector, …)` so interceptors can call `inject()`.
- Public types in `ngx/src/ngx-http-request.ts` are derived from the core request types (`Omit` of callbacks/signal).

## Build
`scripts/build.mts` runs ng-packagr with `ngx/ng-package.json` and `ngx/tsconfig.build.json` (`fetchquack` → `../dist/browser/index.d.ts`) into `dist/ngx`,
then deletes the generated `package.json`/`README.md`. The `./ngx` export is defined in the generated `dist/package.json`.

## Known issues
- `sse()` maps every `onError` to `observer.error()`. That ends the Observable and aborts auto-reconnect.
- When the core `onComplete` isn't fired (SSE without autoReconnect), the Observable never completes.

## Tests
Angular test apps per major (`test/angular/vNN`) share one harness and one Playwright e2e suite (see `fetchquack-add-test`).
Run them with `bun run test:angular`.
Cover at least these, on every supported major:
- `fetch` in Promise and Observable mode
- unsubscribe → abort
- `fetchStream`
- `sse` with and without reconnect
- `inject()` inside interceptors
- `provideNgxHttpClient`

When a new Angular major is released, add an app for it and add it to the CI matrix.
