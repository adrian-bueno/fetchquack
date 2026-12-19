# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [1.3.0]

### Added
- `transport` client option (`new HttpClient({ transport })`, also in `provideNgxHttpClient()` and the low-level `fetchHttp` / `fetchHttpStream` / `fetchSse`):
  replaces the native `fetch` at the end of the interceptor chain with `(context, signal) => Promise<Response>`. Interceptors, `timeout`, `retry`,
  status checks, parsing, streaming and SSE work as usual. New exported type: `HttpTransport`.
- Angular signal helpers in `fetchquack/ngx`: `fetchSignal()`, `fetchStreamSignal()` and `sseSignal()` expose a request's `value`, `error` and `status`
  as signals, with `reload()` and `abort()` / `close()`. They abort on destroy and work on Angular 17+ with zone.js or zoneless.
  New exported types: `NgxFetchSignal`, `NgxFetchStreamSignal`, `NgxSseSignal`, their `*Status` and `*Request` types, `NgxSignalOptions` and `NgxSignalRequestSource`.
- `throwHttpErrors: false` on `fetch()` (core and `NgxHttpClient`) resolves 4xx/5xx responses like 2xx ones instead of rejecting with `HttpError`.
  Use it with `observe: 'response'` to read the status. `retry` still applies (only the last response is resolved), and network errors still reject.

### Documentation
- New "Testing" guide: mocking fetchquack requests with MSW, fetch stubs (Vitest, Jest, Bun, Deno) or a custom `transport`.
  The test suite now checks fetchquack against MSW (MSW 3 on Node.js and browsers, MSW 2 on Bun and Deno) and against stubbed `fetch`.

### Fixed
- `fetchquack/ngx`: `provideNgxHttpClient()` in a lazy route's (or lazy module's) `providers` was ignored, because `NgxHttpClient` is a root singleton
  that only saw the root client. It now also provides `NgxHttpClient` in that injector, so `NgxHttpClient` and the signal helpers under the route use the route's client.
- Docs site: links between pages no longer 404. They were missing the `/fetchquack/` base path, and the home page buttons broke when the URL had no trailing slash.

## [1.2.0]

### Added
- `responseType: 'json' | 'text' | 'bytes'` on `fetch()` (core and `NgxHttpClient`) picks how the response body is read; `'json'` is the default.
  It takes precedence over `parseJson` / `decodeToString`. New exported type: `HttpResponseType`.
- `observe: 'body' | 'response' | 'raw'` on `fetch()` (core and `NgxHttpClient`, Promise or Observable) picks what it resolves:
  the body (`'body'`, the default), the body with the status and headers as `{ data, status, statusText, headers, url }` (`'response'`,
  new exported type `HttpResponse<T>`) or the native `Response` with its body unread (`'raw'`, e.g. for `blob()`). New exported type: `HttpObserve`.
- `fetchStream()` and `sse()` (and the low-level `fetchHttpStream()` / `fetchSse()`) return an `HttpStreamHandle` instead of `void`:
  `close()` stops them silently, like aborting `signal`, and `done` resolves once they have ended (completed, failed or closed). `done` never rejects.
- `streamIterable()` and `sseIterable()` on `HttpClient`: async iterators (`for await`) over the chunks of `fetchStream()` and the events of `sse()`.
  They are lazy, apply backpressure, close the stream on `break`, and throw the error that ends it. New types: `HttpStreamIterableRequest`
  (`…Binary`, `…String`) and `HttpSseIterableRequest`.
- SSE connection hooks: `onOpen` (each connection, with `status`, `headers`, `url` and `reconnected`), `onRetry` (each scheduled
  reconnect, with `attempt`, `delay` and the `error` that caused it) and `retryOnStatus` (return `false` to stop reconnecting after a
  status; by default every status reconnects). New types: `HttpSseOpenEvent`, `HttpSseRetryEvent`.
- `retry` for `fetch()`, on a request or as a client default (`new HttpClient({ retry })`, also through
  `provideNgxHttpClient`): `true`, a maximum number of retries, or `HttpRetryOptions`. By default only idempotent methods are retried, after a
  network error or a 408/425/429/500/502/503/504 response, with exponential backoff and jitter or the server's `Retry-After`. Each attempt
  runs the interceptors again, and `timeout` covers every attempt. New exports: `HttpRetry`, `HttpRetryOptions`, `HttpRetryContext`,
  `HttpRetryEvent`, `FETCH_RETRY_DEFAULTS`.
- `requestIdInterceptor` (`fetchquack/interceptors/request-id`): adds a unique ID header (`X-Request-Id`, a UUID v4 by default) to
  same-origin requests and `allowedOrigins`, keeps an ID the request already has, and stores it in `ctx.metadata.requestId`.
- `refreshTokenInterceptor` (`fetchquack/interceptors/refresh-token`): on a 401 (or a custom `shouldRefresh`), calls `refresh()` once for
  all concurrent requests and retries each request once, through the interceptors after it (place it before `authInterceptor`).
- `headers` on every request (`fetch()`, `fetchStream()`, `sse()` and their iterables, and `NgxHttpClient`) also accepts a `Headers`
  instance or `[name, value]` pairs, like native `fetch`. Interceptors still see a plain object (`ctx.headers`). New exported type: `HttpHeadersInit`.
- Bun 1.5 native compilation (`bun compile`) is tested on every release, and Bun 1.4 and 1.5 joined the test matrix. The docs list
  `bun compile` support (Bun 1.5+).
- `metadata` on every request (`fetch()`, `fetchStream()`, `sse()`, the iterables and `NgxHttpClient`): copied into `ctx.metadata` for
  the interceptors (e.g. `{ skipAuth: true }`), never sent over the network, with a fresh copy for every retry attempt and SSE reconnection.
- `ctx.kind` on the interceptor context: `'fetch'`, `'stream'` (`fetchStream()`, `streamIterable()`) or `'sse'` (`sse()`, `sseIterable()`).
  New exported type: `HttpRequestKind`. `loggingInterceptor` uses it.

### Deprecated
- The `streaming` and `sse` flags the library sets in `ctx.metadata`: use `ctx.kind` instead (`ctx.kind !== 'fetch'`, `ctx.kind === 'sse'`).
  They are still set in 1.x and no longer set in 2.0.
- `parseJson` and `decodeToString` on `fetch()` requests: use `responseType: 'text'` and `responseType: 'bytes'`. They keep working in 1.x and are removed
  from `fetch()` in 2.0. `fetchStream()`'s `decodeToString` and `sse()`'s `parseJson` are not affected.

### Fixed
- An interceptor that called `next()` a second time (to retry) skipped the interceptors after it, so the retry was sent without, for example,
  the header an inner `authInterceptor` adds. Each call to `next()` now runs the following interceptors again.
- `fetchStream()` called `onError` with "Stream read failed" when it was aborted while reading the body. Aborting is now silent at any point,
  as it already was before the response arrived (and as in `sse()`). `NgxHttpClient.fetchStream()` is unaffected: unsubscribing ignored the error.

## [1.1.0]

### Added
- `HttpAbortError` (extends `HttpError`, `statusCode` 0): `fetch()` rejects with it when the request is cancelled through `signal`, on every code path.
  Its `name` is `'HttpAbortError'`; `instanceof HttpError` checks keep working.
- `HttpError` describes the failed request: `url` (after interceptors), `method`, `statusText`, response `headers`, and for `fetch()` status errors
  the response body as `responseBody` (truncated to 500 characters). The underlying error is available as the standard `cause`.
- `timeout` option (milliseconds) for every request kind. It rejects with the new `HttpTimeoutError` (extends `HttpError`, `statusCode` 0).
  For `fetch()` it covers the whole call; for `fetchStream()` and `sse()` the wait for the response headers (each connection attempt for SSE).
- `query` request option: query parameters appended to the URL (`null`/`undefined` skipped, arrays repeat the key). New `HttpQueryParams` type.
- `baseUrl` client option (also in `provideNgxHttpClient()`): relative request URLs are resolved against it. Absolute URLs ignore it.
- Native fetch options on every request kind: `credentials`, `mode`, `cache`, `redirect`, `keepalive`, `priority`, `referrer`, `referrerPolicy` and `integrity`
  (new `HttpFetchOptions` type). Interceptors see and can change them in `ctx.fetchOptions`. With progress callbacks in browsers (`XMLHttpRequest`),
  only `credentials: 'include'` applies.
- Low-level building blocks are exported: `fetchHttp`, `fetchHttpStream`, `fetchSse` (with `FetchHttpOptions`, `FetchHttpStreamOptions`, `FetchSseOptions`),
  `SseParser` (`SseParserOptions`), `RetryPolicy`, `RETRY_DEFAULTS` and `DEFAULT_MAX_EVENT_SIZE`.
- `retryPolicy.jitterRatio` (0–1): proportional reconnect jitter. Each delay gets a random extra of up to `delay × jitterRatio`, so the spread grows
  with the backoff (with `0.5`, a 3 s delay becomes 3–4.5 s and a 30 s delay 30–45 s). It takes precedence over `jitter`.
- `emptyBody: 'undefined'` request option: `fetch()` resolves `undefined` for an empty 2xx body (e.g. `204 No Content`) instead of rejecting with
  `HttpJsonParseError`. The default (`'error'`) is unchanged in 1.x and becomes `'undefined'` in 2.0.
- `FetchquackClient` and `FetchquackClientOptions`: aliases of `HttpClient` and `HttpClientOptions`, for code that also imports Angular's `HttpClient`.
- The IIFE build (`browser/index.iife.js`, for `<script>` tags and CDNs) defines a `fetchquack` global.
- `loggingInterceptor`: `colors` (`true`, `false` or `'auto'`, the default), `colorPalette` and `maxBodyLogLength` (default 10000 characters) options,
  plus the `DEFAULT_COLOR_PALETTE` and `DEFAULT_MAX_BODY_LOG_LENGTH` exports.

### Changed
- `loggingInterceptor` colors request IDs only in terminals by default (`colors: 'auto'`), so browser consoles and log files no longer get raw
  ANSI escape codes. Setting `colorizeRequestId: true` keeps the previous output. Request IDs are now 8 random characters (`crypto.randomUUID()` where available).
- `loggingInterceptor` returns the response without waiting for the whole body: for `fetch()` requests the `[RES]` line is logged once the body
  has arrived. Logged bodies longer than `maxBodyLogLength` are truncated, after `redactBody`.
- `package.json` declares `engines.node` `>=20` (npm only warns on older versions). Node.js 18 has reached end of life and was never tested;
  the tested versions are 22, 24 and 26.
- `package.json` `sideEffects` lists the core entry files, which register the platform's progress transport when they load, instead of `false`.
  Bundlers keep tree-shaking everything else.
- CI measures test coverage of the sources and requires at least 90% of the lines in `src/common` (`bun run test:coverage`).
- CI lints the code with Biome and type-checks `src/`, `test/` and `ngx/` (`bun run lint`, `bun run typecheck`).
- CI also checks the tarball npm publishes: `publint`, `arethetypeswrong`, and ESM/CJS/bundled smoke tests on Node.js, Bun and Deno (`bun run test:package`).

### Deprecated
- `HttpError.error`: use the standard `cause` property. `error` will be removed in 2.0.
- `retryPolicy.jitter` (fixed milliseconds) and `RETRY_DEFAULTS.JITTER`: use `jitterRatio`. They keep working in 1.x and will be removed in 2.0,
  where the default becomes `jitterRatio: 0.5`.
- The `FetchStreamSSE` global of the IIFE build: use `fetchquack`. It still points to the same object and will be removed in 2.0.
- `loggingInterceptor`'s `colorizeRequestId`: use `colors`. It's still honored when `colors` isn't set and will be removed in 2.0.

### Fixed
- The library no longer calls `console.warn` when a progress request's `Content-Type` doesn't match `parseJson`/`decodeToString`.
- Header names are matched ignoring case, so headers are no longer sent twice: the automatic `Content-Type` and SSE `Accept` respect a user header in any casing
  (e.g. `CONTENT-TYPE`), `authInterceptor` and `headerInterceptor` replace a header written in another casing, and `csrfInterceptor` keeps it.
- Number and boolean bodies are sent as JSON with `Content-Type: application/json`, including `0` and `false`. Previously falsy values were passed
  to `fetch` unserialized and without `Content-Type` (and sent empty with progress callbacks on Node.js, Bun and Deno).
- `fetch()` with progress callbacks parses the response once. Previously JSON was parsed, serialized again and parsed a second time.
- `fetch()` with `onUploadProgress`/`onDownloadProgress` passes error responses (`4xx`/`5xx`) through the interceptors, like requests without progress callbacks.
  Previously the request failed inside the transport, so interceptors never saw the response (e.g. "refresh the token on 401 and retry" didn't work).
  On Node.js, Bun and Deno a response without a body is now parsed like on the other paths (with `parseJson` it rejects with `HttpJsonParseError` instead of resolving `null`).
- `sse()` closes without reconnecting when the server replies `204 No Content`, as documented. Previously it reported `No response body` and reconnected.
- Types: `sse<T>()` types the events passed to `onEvent` as `SseEvent<T>`, as documented. `HttpSseRequest` (and `NgxHttpSseRequest`) take the type parameter;
  it defaults to `any`, so existing code compiles unchanged. Previously `onEvent` always received `SseEvent<any>`.
- TypeScript projects using `moduleResolution: "node"` (`node10`) can resolve `fetchquack` and its subpaths: the package now has `types`, `main`
  and `typesVersions` fallbacks next to `exports`. Previously every import failed with TS2307.

## [1.0.2]

### Fixed
- `fetchquack/ngx` is now published in Angular **partial compilation** mode, built with the Angular 18 toolchain. Previous releases shipped full-mode output
  compiled against Angular 19 internals, which isn't meant for publishing and only worked across versions by chance. The peer range is unchanged (`>=17`),
  and Angular 17, 18, 19, 20, 21 and 22 are now tested.
- `fetch()` with `onUploadProgress`/`onDownloadProgress` now honors `signal`: the request (XMLHttpRequest in browsers, fetch on server runtimes) is aborted,
  and an already-aborted signal rejects immediately. Previously these requests could not be cancelled (including unsubscribing from `NgxHttpClient.fetch` Observables).
- `sse()` now calls `onComplete` (once) when the connection ends and `autoReconnect` is off: the server closed the stream or the request failed
  (after `onError`). Previously it was never called, and `NgxHttpClient.sse()` Observables never completed.
- `NgxHttpClient.sse()` with `autoReconnect: true` no longer ends the Observable on the first transient error, which aborted the reconnect.
  It now errors only on terminal failures (maximum retries reached, invalid `Content-Type`).
- Native request bodies (`FormData`, `URLSearchParams`, `Blob`/`File`, `ArrayBuffer`, typed arrays, `ReadableStream`) are sent as-is. Previously they were
  JSON-stringified (e.g. a `FormData` was sent as `{}`) and labeled `application/json`. This applies to every request kind and to the progress path.
- Server runtimes: errors while reading a response with `onDownloadProgress` (invalid JSON, network errors, aborts) are reported as-is.
  Previously a fallback re-read the already-consumed body, which replaced the real error with "body already used" and emitted fake progress events.
- Server runtimes: upload progress now follows the bytes actually read by `fetch`. Previously every chunk was queued up front, so progress hit 100% before the request was sent.
- Server runtimes: a failed upload with `onUploadProgress` is retried with a buffered body only if the runtime rejected the streamed body before sending anything.
  Previously any failure (e.g. a dropped connection or a redirect) re-sent the request, which could duplicate non-idempotent requests.
- Exceptions thrown by `onData` (`fetchStream`) or `onEvent`/`onComplete` (`sse`) are passed unchanged to `onError`, and the stream continues.
  Previously they were reported as `HttpError('Stream read failed')`, cancelled the stream, and made `sse()` reconnect.
- `sse()` no longer connects when it receives an already-aborted `signal`, and it removes its abort listener once the connection is finished.
- `fetchStream()` with `decodeToString: true` flushes its text decoder when the stream ends. An incomplete trailing UTF-8 sequence is now emitted as U+FFFD instead of being dropped.
- `fetchStream()` releases the body of non-2xx responses (as `fetch()` and `sse()` already did), so connections and resources aren't leaked.
- SSE: the reconnection interval sent by the server (`retry:`) now persists after a successful reconnection. Previously it fell back to `initialInterval`.
- SSE: an empty `id:` field resets the last event ID, as the spec requires, so `Last-Event-ID` is no longer sent on later reconnects.
- SSE: a `Last-Event-ID` header passed in any casing (e.g. `last-event-id`) now seeds the last event ID and is replaced on reconnect.
  Previously it was ignored and sent next to the new value, producing a duplicated header.
- `csrfInterceptor` no longer fails the request with `URIError` when the token cookie isn't valid percent-encoding. The raw value is used instead.
- `sse()` uses the documented default reconnect jitter of 1000 ms (`retryPolicy.jitter`). It used 100 ms, so clients dropped by the same
  server restart reconnected almost at the same time.
- Types: `HttpClient.fetch()` accepts a request typed as the general `HttpRequest` (boolean `parseJson`/`decodeToString`) and returns
  `Promise<T | string | Uint8Array>`. Previously no overload matched, so wrappers that forward requests didn't compile.

### Security
- GitHub Actions are pinned by commit SHA and run with least-privilege permissions. Lockfiles are frozen in CI. Dependabot, CodeQL and dependency review are enabled.
- Releases are published only after the full CI matrix passes, from the exact build that was tested, after checking that the tag matches the package version.
- `csrfInterceptor` only adds the token to same-origin and relative URLs by default (like Angular), so it no longer leaks to third-party origins.
  Use the new `allowedOrigins` option for APIs on other origins. **Behavior change** (allowed in a patch as a security fix): cross-origin requests
  that relied on receiving the token must list their origin in `allowedOrigins`.
- `authInterceptor` has a new `allowedOrigins` option. When set, the token is only added to those origins (and to same-origin/relative URLs), so it can't
  leak to third-party APIs. The default is unchanged in 1.x. Setting it is recommended.
- `loggingInterceptor` masks more credential headers by default (`Proxy-Authorization`, `Cookie`, `Set-Cookie`, `X-API-Key`, `X-XSRF-TOKEN`, `X-CSRF-Token`, plus `Authorization`)
  and now masks **response** headers too (e.g. `Set-Cookie`). New `redactUrl` and `redactBody` options hide tokens in URLs and sensitive body fields.
- SSE: lines and event data are capped by the new `maxEventSize` option (default 16 MiB characters). A stream that never sends a line break, or a huge event,
  is reported through `onError` and closed instead of growing memory without limit. Long lines are also parsed in linear time (previously quadratic).

### Added
- `llms.txt` for LLM-friendly documentation discovery.
- The npm package includes `CHANGELOG.md`.

### Changed
- Brand name written in lowercase ("fetchquack") throughout the docs.
- CI runs on pushes to `main`, `release/**` and `hotfix/**` branches and on pull requests to `main` (no longer on `develop`), across Node.js 22, 24 and 26,
  Bun 1.2–latest, Deno 2.0–latest, Chromium/Firefox/WebKit (plus Chrome and Edge), Angular 17–22 and TypeScript 5.5–7.0.
- The docs list the versions that are tested: Node.js 22+, Bun 1.2+, Deno 2.x, evergreen browsers and Angular 17+ (previously Node.js 18+, Bun 1.0+, Deno 1.x, which were never tested).
- The docs site is deployed when a release is published, so it always describes the latest version on npm.

## [1.0.1]

### Added
- Documentation website (Astro) with guides for core usage, streaming, SSE, interceptors and Angular.
- GitHub Pages deployment workflow for the documentation site.

### Changed
- README simplified; it now links to the documentation site.
- Updated README header image.
- Improved source code comments.
- `CsrfInterceptorConfig` renamed to `CsrfInterceptorOptions` for consistency with the other interceptors;
  `CsrfInterceptorConfig` is kept as a deprecated alias.

### Fixed
- Angular examples: `takeUntilDestroyed()` used outside an injection context, cache interceptor example returning
  the wrong type, and a typo in the best-practices example.
- Documentation accuracy issues against the source code (binary responses, `responseText` truncation,
  removed an incorrect "backpressure handling" claim).

## [1.0.0]

First stable release.

### Added
- `HttpClient` with three request modes:
  - `fetch()` — Promise-based requests returning parsed JSON, text or binary (`Uint8Array`).
  - `fetchStream()` — callback-based streaming of the response body as text or binary chunks.
  - `sse()` — Server-Sent Events over any HTTP method, with request bodies, JSON parsing of event data,
    auto-reconnect with exponential backoff and jitter, server `retry:` support and `Last-Event-ID` tracking.
- Interceptor chain (global and per request) with request context metadata.
- Built-in interceptors: `auth`, `csrf`, `header` and `logging` (separate entry points under `fetchquack/interceptors/*`).
- Upload and download progress callbacks (XMLHttpRequest in browsers, streams in Node.js, Bun and Deno).
- `HttpError` and `HttpJsonParseError` error types.
- Builds for browsers (ESM and IIFE), Node.js (ESM and CJS), Bun and Deno via conditional exports.
- Angular wrapper `fetchquack/ngx`: `NgxHttpClient` (Promise or Observable results, Observable streams and SSE)
  and `provideNgxHttpClient()` with interceptors running in the Angular injection context.

[Unreleased]: https://github.com/adrian-bueno/fetchquack/compare/v1.3.0...HEAD
[1.3.0]: https://github.com/adrian-bueno/fetchquack/compare/v1.2.0...v1.3.0
[1.2.0]: https://github.com/adrian-bueno/fetchquack/compare/v1.1.0...v1.2.0
[1.1.0]: https://github.com/adrian-bueno/fetchquack/compare/v1.0.2...v1.1.0
[1.0.2]: https://github.com/adrian-bueno/fetchquack/compare/v1.0.1...v1.0.2
[1.0.1]: https://github.com/adrian-bueno/fetchquack/compare/v1.0.0...v1.0.1
[1.0.0]: https://github.com/adrian-bueno/fetchquack/releases/tag/v1.0.0
