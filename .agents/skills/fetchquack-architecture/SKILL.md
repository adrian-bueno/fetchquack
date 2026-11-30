---
name: fetchquack-architecture
description: Internal architecture of the fetchquack HTTP client — module responsibilities, request flow through the interceptor chain, the progress-strategy registry, build entry points and exports. Use before changing anything in src/ or scripts/build.mts.
---

# fetchquack architecture

## Layers

1. **Facade:** `src/common/http-client.ts`. `HttpClient` stores `globalInterceptors` and delegates to three functions. It holds no other state.
2. **Request functions** (`src/common/`):
   - `fetchHttp` (`fetch-http.ts`): returns a Promise. `executeInterceptorChain` ends in one of two final handlers:
     - normal: `executeFetch` → native `fetch`
     - progress (`onUploadProgress`/`onDownloadProgress` set): `executeWithProgress` → registered strategy

     Both resolve every HTTP response. The status check and parsing happen once, after the chain, for both paths.
   - `fetchHttpStream` (`fetch-http-stream.ts`): returns `void`. It reads `response.body` with a reader and calls `onData` / `onError` / `onComplete`.
   - `fetchSse` (`fetch-sse.ts`): returns `void`. It's a connection state machine: `connect()` → read the stream through `SseParser` → `scheduleReconnect()` with
     `RetryPolicy`. It tracks `lastEventId` and server `retry:`, uses an internal `AbortController` per connection, and listens to the user's signal.
3. **Shared helpers** (`fetch-common.ts`):
   - `executeFetch`: serializes object bodies to JSON and calls `fetch`.
   - `executeInterceptorChain`: index-based `next()`. The only chain implementation; every request kind uses it.
   - `createRequestContext` / `mergeInterceptors`: build the interceptor context and the interceptor list for all three request kinds.
   - `ensureContentType`: string → `text/plain`, otherwise `application/json`.
   - `safeJsonParse`: throws `HttpJsonParseError` with the response text truncated to 500 chars.
4. **Progress strategies.** `FetchWithProgressStrategy` (`fetch-with-progress.ts`) only transports bytes: it returns the raw body, status and
   headers for every HTTP response (it rejects only on network errors and aborts) and never parses. It has two implementations:
   - `src/browser/fetch-with-progress.ts`: `XMLHttpRequest` (real upload/download progress)
   - `src/server/fetch-with-progress.ts`: `fetch` + `ReadableStream` (Node/Bun/Deno)

   The entry points `src/browser/index.ts` / `src/server/index.ts` call `registerStrategy()` **as a module side effect**, and `getStrategy()` throws if nothing was registered.
5. **Types** (`src/common/types/`): `request/` (`HttpRequest`, `HttpStreamRequest` union, `HttpSseRequest`, `SseEvent`, `RetryPolicyConfig`, `HttpProgressEvent`),
   `interceptor/` (context, fn, next, response) and `error/` (`HttpError` with `statusCode` + `error`; `HttpJsonParseError extends HttpError` with `responseText`).
   Everything public is re-exported from `src/common/index.ts`: types, `HttpClient`, and the low-level `fetchHttp`, `fetchHttpStream`, `fetchSse`, `SseParser`, `RetryPolicy`,
   `RETRY_DEFAULTS` and `DEFAULT_MAX_EVENT_SIZE` (public since 1.1.0, so their signatures follow SemVer). Helpers in `fetch-common.ts`, `headers.ts` and `url.ts` stay internal.
6. **Interceptors** (`src/interceptors/`): factories returning `HttpInterceptorFn`. They mutate `ctx.headers` in place and call `next(ctx)`.
   Each is a separate build entry and import path (`fetchquack/interceptors/auth`, …), and they import only types from `../common`.

## Invariants to keep
- `src/common` must not import from `src/browser` or `src/server`, and must not use Node/Deno/Bun-specific APIs.
- The three request kinds should behave the same for headers, body serialization, error wrapping (`HttpError(0, 'Fetch failed: …', cause)` for network errors) and aborts.
- Interceptors see `metadata.streaming === true` for `fetchStream`/`sse`, and `metadata.sse === true` for `sse`. Interceptors must not read streaming bodies.
- Response bodies that aren't consumed must be cancelled or drained (Deno reports leaked resources in tests).

## Build (`scripts/build.mts`)
- bunup builds `browser` (ESM, minified), `server` (ESM+CJS) and each interceptor (ESM+CJS), with `.d.ts` and external sourcemaps.
- esbuild builds the IIFE `dist/browser/index.iife.js` (global name currently `FetchStreamSSE`).
- ng-packagr (installed in the isolated `ngx/` workspace, Angular 18 toolchain) builds `ngx/` into `dist/ngx` in **partial** compilation mode. `ngx/tsconfig.build.json` maps `fetchquack` → `dist/browser/index.d.ts`, so the core must be built first. See `fetchquack-angular`.
- `dist/package.json` gets `exports` with the `bun` / `deno` / `node` (import/require) / `browser` / `default` conditions, plus `./interceptors/*`, `./ngx`, `sideEffects` (only the four core entry files, which call `registerStrategy()` on load),
  and the `main`/`types`/`typesVersions` fallbacks for tools that ignore `exports` (TypeScript node10).
  Adding an entry point means adding it to both the build options and the `exports` map.

## Extension points
- New request option: add it to the type in `types/request/`, then handle it in **all** relevant request functions *and* both progress strategies.
- New interceptor: add `src/interceptors/<name>-interceptor.ts` and add the name to `INTERCEPTORS` in `scripts/build.mts`. In the same commit, document it in `core/interceptors.md`, `api/index.md` and `llms.txt` (see "Documentation" in `AGENTS.md`).
- New platform behavior: change the strategy interface and both implementations.
