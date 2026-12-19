# AGENTS.md — fetchquack

Canonical guide for AI coding agents (and humans) working on this repository.
`CLAUDE.md` and `.claude/skills` only point here and to `.agents/skills/`. **Edit these files, not the Claude-specific ones.**

## What this is

**fetchquack** is a small universal HTTP client built on the Fetch API. It is published to npm as `fetchquack`.

- `HttpClient.fetch()`: Promise-based requests (JSON / text / `Uint8Array`), with optional upload/download progress.
- `HttpClient.fetchStream()`: callback-based streaming of the response body (text or binary chunks).
- `HttpClient.sse()`: Server-Sent Events over any HTTP method, with request bodies, auto-reconnect (exponential backoff + jitter), `retry:` and `Last-Event-ID`.
- Interceptors (middleware chain) plus built-ins: `auth`, `csrf`, `header`, `logging`, `refresh-token`, `request-id`.
- Runs in browsers, Node.js, Bun and Deno. Includes an Angular wrapper `fetchquack/ngx` (`NgxHttpClient`, `provideNgxHttpClient`).
- No runtime dependencies. Angular and RxJS are optional peers used only by `fetchquack/ngx`.

Docs site: `docs/` (Astro Starlight), published to https://adrian-bueno.github.io/fetchquack. LLM summary: `docs/public/llms.txt`.

## Repository layout

```
src/
  common/                    # runtime-agnostic core (everything public is exported from common/index.ts)
    http-client.ts           # HttpClient: thin facade over fetchHttp / fetchHttpStream / fetchSse
    fetch-http.ts            # fetch(): normal path (native fetch) or progress path
    fetch-http-stream.ts     # fetchStream(): reads response.body chunk by chunk
    fetch-sse.ts             # sse(): connection state machine, reconnect, Last-Event-ID
    sse-parser.ts            # SseParser: W3C SSE line/field parser (incremental)
    retry-policy.ts          # RetryPolicy + RETRY_DEFAULTS (backoff + jitter)
    fetch-common.ts          # executeFetch, executeInterceptorChain, ensureContentType, safeJsonParse
    fetch-with-progress.ts   # progress path: interceptor chain + platform strategy
    fetch-with-progress-registry.ts  # registerStrategy()/getStrategy() singleton
    types/                   # public types: request/, interceptor/, error/ (HttpError, HttpJsonParseError)
  browser/index.ts           # entry: registers BrowserFetchWithProgress (XMLHttpRequest)
  server/index.ts            # entry: registers ServerFetchWithProgress (fetch + ReadableStream) for Node/Bun/Deno
  interceptors/*.ts          # each built as its own entry: fetchquack/interceptors/<name>
ngx/                         # Angular wrapper; own build workspace (Angular 18 + ng-packagr 18, partial compilation) → dist/ngx
  src/ngx-http-client.ts     # NgxHttpClient (Promise/Observable fetch, Observable stream/sse)
  src/provide-ngx-http-client.ts
  src/wrap-interceptor-ng-context.ts  # runs interceptors inside runInInjectionContext
scripts/build.mts            # build pipeline (bunup + esbuild IIFE + ng-packagr) and dist/package.json generation
test/                        # see "Testing"
docs/                        # documentation website
```

### Request flow
`HttpClient.*` → `fetchHttp` / `fetchHttpStream` / `fetchSse`:
1. Copy the headers and auto-set `Content-Type` (`createRequestContext` → `ensureContentType`).
2. Build the `HttpInterceptorContext` `{ method, url, body, headers, metadata }`. `metadata.streaming` / `metadata.sse` flag the request kind.
3. Merge interceptors: global first, then per-request.
4. Run `executeInterceptorChain`, which ends in `executeFetch` (native `fetch`). If progress callbacks are set, it ends in `executeWithProgress`
   (the registered platform strategy) instead. Both resolve every HTTP response.
5. Turn non-2xx responses into `HttpError(status)`. Parse the body according to `parseJson` / `decodeToString`.

Interceptor signature: `(ctx, next) => Promise<HttpInterceptorResponse>`. `HttpInterceptorResponse` wraps the raw `Response` as `.response`.

### Build output (`bun run build` → `dist/`)
- `dist/browser` (ESM + IIFE), `dist/server` (ESM + CJS), `dist/interceptors/<name>` (ESM + CJS), `dist/ngx` (FESM2022).
- `dist/package.json` is generated from the root `package.json`, minus `private`/`scripts`/`devDependencies`, plus `exports` (conditions: `bun`, `deno`, `node`, `browser`, `default`).
  The root package is `private`. **You publish `dist/`, never the root.**
- The test projects depend on `file:../../dist`, so **always rebuild before running tests** after changing `src/` or `ngx/`.

## Commands (Bun is the primary runtime)

```bash
bun install                 # install root dev dependencies
bun run build               # build everything into dist/
bun run lint                # Biome lint + format check (bun run lint:fix formats and applies safe fixes)
bun run typecheck           # tsc for src/, test/ (against the sources) and ngx/ (Angular 18 TypeScript)
bun run test                # all runtimes (Node, Deno, Bun, browser) with isolated mock servers
bun run test:node           # one target: test:node | test:bun | test:deno | test:browser | test:angular | test:types | test:package | test:coverage | test:compile
bun run test:matrix         # the CI version matrix (test/matrix.json) in Docker, one job at a time
bun run mock-server         # mock server on :3000 (with static files for manual browser testing)
bun run pack                # npm pack dist/
```

Required tools: Bun, Node.js (Vitest), Deno 2.x. `test/run-tests.ts` installs `test/` dependencies, links `dist/`, starts one mock server per runtime
(ports 3001–3004), runs the shared suite, and cleans up. `TEST_BROWSERS=chromium` limits the browsers.

## Testing

- **Shared suite:** every spec in `test/specs/*.test.ts` is written once and runs on Node.js (Vitest), Bun (`bun:test`), Deno (`@std/testing/bdd` + `@std/expect`)
  and in Chromium/Firefox/WebKit (Vitest browser mode).
  - Specs import `{ describe, it, expect, beforeEach, afterEach, baseUrl, runtime }` from `#test-api` (adapters in `test/runtimes/`) and the library from `fetchquack`.
  - `test/node_modules/fetchquack` is a symlink to `dist/`, so specs exercise the real `exports` map.
  - See `README-tests.md`.
- **Mock server:** add endpoints to `test/mock-server/server.ts`. Existing endpoints include `/json`, `/echo`, `/headers`, `/status`, `/stream`, `/stream-binary`,
  `/sse*`, `/upload`, `/download`, `/auth` and `/openai-stream`.
- **Test-first rule (mandatory for bug fixes):**
  1. Write a regression test that reproduces the bug.
  2. Run it and confirm it **fails**.
  3. Fix the code.
  4. Rebuild, run it again and confirm it **passes**, along with the rest of the affected suites.

  Commit the test and the fix together. See `.agents/skills/fetchquack-fix-bug`.
- Avoid timing-fragile assertions. Prefer waiting on callbacks/promises or fake timers over fixed sleeps.

## Compatibility rules

- **Semantic Versioning is strict.** No breaking change in a patch or minor release. The only exception is a security fix, and it must be called out in the CHANGELOG.
- Breaking changes go to the next major. Ship a deprecation (`@deprecated` JSDoc + docs note) in a minor first, and add an entry to the v1→v2 migration guide
  (`MIGRATION.md` + docs page) in the same commit as the breaking change.
- "Breaking" includes the public types (`.d.ts`), default values, thrown error types, callback timing contracts, `exports` paths and the IIFE global name.
- **Angular:** `ngx/` is built with the **Angular 18 toolchain** (isolated in `ngx/package.json`) in **partial compilation** mode.
  - The peer range is `@angular/* >=17.0.0`, and every major from 17 to the latest is tested.
  - Only use Angular APIs that exist in Angular 17, the oldest major in the peer range (`inject`, `Injectable`, `makeEnvironmentProviders`, `runInInjectionContext`, `signal`, `DestroyRef`, …).
  - Don't use `resource()`, `httpResource()`, `linkedSignal()` or other newer APIs without a major version bump.
  - The wrapper must work both with zone.js and zoneless.
- Supported runtimes: maintained Node.js LTS + current, Bun ≥1.2, Deno 2.x, and evergreen Chromium/Firefox/WebKit.

## Git workflow

Continuous development on `main` (trunk-based). See the `fetchquack-release` skill for the full process.

- **`main`** is the only long-lived branch. It may hold unreleased work but must always be releasable: CI green, docs and `[Unreleased]` changelog up to date.
- **Releases are tags** (`vX.Y.Z`) on `main`. A tag publishes to npm and then deploys the docs site, so the live docs always match the latest release, not `main`.
- **Every change** goes on a short-lived branch (`fix/<topic>`, `feat/<topic>`, `refactor/<topic>`, `docs/<topic>`, `ci/<topic>`, `chore/<topic>`) created from `main`
  and is merged into `main` through a PR. Code, tests, docs and the changelog line land together.
- **Hotfixes** for a released version while `main` holds unreleased work: `hotfix/x.y.z` from the latest tag, tag the release from it, then bring the fix into `main`.
- **Batch work** (e.g. the local `improvements-plan.md` roadmap): stacked `release/x.y.z` branches, the first from `main`, each following one from the previous release branch.
  The maintainer reviews each one, merges it into `main`, and deletes it.
- PRs are merged with rebase-merge or a merge commit, **never squash**, so one-commit-per-change survives.
- **Agents never merge into `main`, and never push, tag or publish** unless the maintainer explicitly asks. The maintainer reviews and merges.
- **One logical change per commit** (one bug fix with its test, one feature, one refactor). Use Conventional Commits: `fix(sse): …`, `feat(client): …`, `refactor: …`,
  `test: …`, `ci: …`, `docs: …`, `chore(deps): …`, `chore(release): x.y.z`.
- Every user-visible change adds a line under `## [Unreleased]` in `CHANGELOG.md` (Keep a Changelog format) in the same commit.
  The `chore(release): x.y.z` commit bumps `package.json` and turns `[Unreleased]` into `[x.y.z]` (no release date).
- Never commit secrets, `dist/`, `node_modules/`, or `improvements-plan.md` (the maintainer's local roadmap, which is git-ignored).

## Code conventions

- TypeScript `strict`, ES2022 target, ESM sources. No runtime dependencies in `src/`.
- Formatting is Biome's (2 spaces, single quotes, 140 columns): run `bun run lint:fix` instead of formatting by hand.
- `src/common` must stay platform-neutral: only web-standard globals (`fetch`, `Headers`, `Response`, `ReadableStream`, `TextDecoder`, `AbortController`).
  Platform-specific code belongs in `src/browser` or `src/server` behind the `FetchWithProgressStrategy` interface.
- Library code must not log to the console. The logging interceptor is the only exception.
- Public APIs get JSDoc with `@example`. Internal helpers are marked `@internal`.
- Keep the `fetch`, `fetchStream` and `sse` code paths consistent: header handling, body serialization, error types and abort semantics must match.
- When you change behavior, update the docs in the same commit. See "Documentation" below.

## Documentation

The docs must always match the code on the branch. **Any change to the public interface or to documented behavior updates the docs in the same commit as the code.**
A commit that changes the public interface without updating its docs is incomplete. Don't leave docs for a later commit.

The public interface includes:
- everything exported from `fetchquack`, `fetchquack/interceptors/*` and `fetchquack/ngx`: classes, functions, types, and request/option fields
- default values, thrown error types and messages users match on, callback timing (when `onComplete`/`onError` fire), and abort semantics
- `exports` paths, the IIFE global name, and the supported runtime, browser and Angular versions

What to update:

| Change | Update |
|---|---|
| Any public type, option, default or export | JSDoc (with `@example`) on the source, `docs/src/content/docs/api/index.md`, and the feature page below |
| `fetch()` / requests, bodies, headers, errors | `core/http-client.md`, `core/requests-responses.md` |
| `fetchStream()` | `features/streaming.md` |
| `sse()`, SSE parsing or reconnection | `features/sse.md`, `features/retry.md` |
| Progress callbacks or strategies | `features/progress.md` |
| Interceptors (built-in or the chain) | `core/interceptors.md` |
| `fetchquack/ngx` | `integrations/angular.md` |
| How to mock fetchquack in tests (MSW, fetch stubs, transport) | `guides/testing.md` |
| Supported versions, install, entry points | `getting-started/installation.mdx`, `getting-started/introduction.md`, `README.md` |
| Anything in the "Key things to know" list or a new page | `docs/public/llms.txt` |

All paths are under `docs/src/content/docs/` unless they're shown in full. Also:
- Links between docs pages include the site base: `[Retry](/fetchquack/features/retry)`, not `](/features/retry)` (that one 404s on GitHub Pages).
  `npm run build` in `docs/` fails on broken internal links and anchors (`docs/scripts/check-links.mjs`).
- Check code examples in `README.md`, `docs/src/content/docs/index.mdx` and `getting-started/quick-start.md` still compile against the new API.
- Deprecations get `@deprecated` JSDoc plus a note on the docs page that shows the replacement.
- Breaking changes also need their migration guide entry (see "Compatibility rules").
- Internal refactors with no visible effect don't need docs changes. If unsure, grep `docs/` and `README.md` for the names you touched.

## Skills

Task-specific guides live in `.agents/skills/` (`.claude/skills` is a symlink to it):

| Skill | Use it when |
|---|---|
| `fetchquack-architecture` | Understanding or changing core modules, the request flow, or the strategies |
| `fetchquack-fix-bug` | Fixing any bug (test-first loop) |
| `fetchquack-add-test` | Adding or changing tests, mock-server endpoints, or runtime/Angular test apps |
| `fetchquack-sse` | Touching SSE parsing, reconnection, or retry behavior |
| `fetchquack-angular` | Changing `ngx/` or Angular compatibility |
| `fetchquack-release` | Preparing a release branch, versioning, changelog, or publishing |
