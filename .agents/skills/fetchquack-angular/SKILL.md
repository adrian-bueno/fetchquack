---
name: fetchquack-angular
description: Rules for the fetchquack Angular wrapper (fetchquack/ngx) — Angular 18 partial-compilation build that links in Angular 17 through the latest major, allowed APIs, zone/zoneless, ng-packagr build, and how to add an Angular test app. Use when changing ngx/ or Angular compatibility.
---

# Angular wrapper (`ngx/` → `fetchquack/ngx`)

## Compatibility policy
- The library is compiled with the **Angular 18 toolchain** in **partial compilation mode**. The toolchain is isolated in `ngx/package.json` (Angular 18.2, ng-packagr 18, TypeScript 5.5),
  so the core build can use newer TypeScript.
  - Partial output (`ɵɵngDeclare*`) is linked by the *consuming app's* Angular, so one build works across majors.
  - The test apps prove this from Angular **17** to the latest.
  - Never publish full-mode output (`ɵɵdefineInjectable` etc.), which calls private, version-specific instructions. The Angular runner checks for it (`checkNgxPackage` in `test/run-tests.ts`).
- Peer dependencies are `@angular/core`/`@angular/common` `>=17.0.0` and `rxjs >=7`.
  - Narrowing the range is a breaking change, so it's planned for v2.0.0 (drop 17).
  - The build toolchain must stay at or below the oldest *tested* major that matters for linking. Don't upgrade `ngx/package.json` to a newer Angular major.
- **Only use APIs available in Angular 17**, the oldest major in the peer range:
  - DI: `inject`, `Injectable`, `Injector`, `runInInjectionContext`, `makeEnvironmentProviders`/`EnvironmentProviders`, `DestroyRef`
  - Reactivity: `signal`, `computed` (`effect` exists but was developer preview in 17: don't build public APIs on it)
  - RxJS interop from `@angular/core/rxjs-interop`
  - Not allowed without a major bump: `resource`, `rxResource`, `httpResource`, `linkedSignal`, and any API that was developer preview in 17.
- It must work **with zone.js and zoneless** (zoneless is the default for new apps from v21). Don't rely on `NgZone`/zone patching. Callbacks come from `fetch`/streams.

## Structure
- `ngx/src/ngx-http-client.ts`: `NgxHttpClient` (`providedIn: 'root'`). It injects the core `HttpClient` class token (optional), falling back to `new HttpClient()`.
  - `fetch()` returns a Promise, or an Observable when `returnObservable: true`. In Observable mode, unsubscribing aborts the request.
  - `fetchStream()` and `sse()` return Observables. The teardown aborts them.
- `ngx/src/provide-ngx-http-client.ts`: `provideNgxHttpClient({ globalInterceptors })` provides the core `HttpClient` with interceptors wrapped in the injection context,
  **and `NgxHttpClient` itself** in the same injector. Without the latter, a `provideNgxHttpClient()` in a lazy route would be ignored, because the
  `providedIn: 'root'` instance only sees the root `HttpClient`. Keep both providers together.
- `ngx/src/ngx-signals.ts`: `fetchSignal()`, `fetchStreamSignal()`, `sseSignal()`. They subscribe to the `NgxHttpClient` Observables and write `signal`s; one subscription at a time,
  cancelled on `reload()`, `abort()`/`close()` and `DestroyRef.onDestroy`. They need an injection context or `{ injector }` (`assertInInjectionContext`).
  They deliberately don't use `effect()` (developer preview in 17) or `resource()` (19+), so requests aren't re-sent automatically when signals change.
- `ngx/src/wrap-interceptor-ng-context.ts`: wraps every interceptor in `runInInjectionContext(injector, …)` so interceptors can call `inject()`.
- Public types in `ngx/src/ngx-http-request.ts` are derived from the core request types (`Omit` of callbacks/signal).

## Build
1. `scripts/build.mts` runs `bun install` in `ngx/` (frozen on CI).
2. It loads ng-packagr **from `ngx/node_modules`** and builds `ngx/ng-package.json` with `ngx/tsconfig.build.json` into `dist/ngx`.
   - `tsconfig.build.json` sets `compilationMode: "partial"` and maps `fetchquack` → `../dist/browser/index.d.ts`, so the core must be built first.
   - The workspace package is named `ngx`, which makes ng-packagr emit `fesm2022/ngx.mjs`, the file the `./ngx` export points to.
3. It deletes the generated `package.json`, `README.md`, `.npmignore` and the unbundled `esm2022/`.

## SSE error semantics
- Without `autoReconnect`, `onError` → `observer.error()`.
- With `autoReconnect`, an error is terminal only if the core calls `onComplete` in the same tick (max retries, invalid Content-Type). In that case the Observable errors.
  Otherwise the error is transient (the client reconnects) and the Observable stays open. See `ngx-http-client.ts` `sse()`.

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
- the signal helpers (status transitions, reload, abort, destroy aborts, template rendering)

When a new Angular major is released, add an app for it and add it to the CI matrix.

## Docs
Any change to the `fetchquack/ngx` public interface (`NgxHttpClient` methods, `Ngx*` request types, `provideNgxHttpClient` options) or to how its Observables
emit, error or complete updates `docs/src/content/docs/integrations/angular.md` and `api/index.md` in the same commit. A change to the supported Angular range
also updates `getting-started/installation.mdx`, `README.md` and `docs/public/llms.txt`. See "Documentation" in `AGENTS.md`.
