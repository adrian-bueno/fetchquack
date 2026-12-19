# Tests for fetchquack

One shared test suite runs unchanged on every supported runtime: **Node.js**, **Bun**, **Deno** and browsers (**Chromium**, **Firefox**, **WebKit**).

## Quick start

```bash
bun run build          # the tests run against dist/, so build first
bun run test           # all runtimes

bun run test:node      # Node.js (Vitest)
bun run test:bun       # Bun (bun:test)
bun run test:deno      # Deno (@std/testing/bdd + @std/expect)
bun run test:browser   # browsers (Vitest browser mode + Playwright)
bun run test:angular   # Angular apps (one per major) + Playwright e2e
bun run test:types     # type-check a consumer of dist/*.d.ts with TypeScript 5.5, 5.9, 6.0, 7.0
bun run test:coverage  # Node.js suite against src/ with v8 coverage (fails under 90% lines in src/common); report in test/.work/coverage
bun run test:package   # the packed tarball: publint, attw, ESM/CJS/bundle smoke tests (Node.js, Bun, Deno)
bun run test:compile   # Bun 1.5+ native compilation: bun compile test/compile/app.ts (also --trim), output must match bun run

ANGULAR_VERSIONS=17,22 bun run test:angular   # limit Angular majors

TEST_BROWSERS=chromium bun run test:browser   # limit browsers
TEST_BROWSERS=chromium TEST_BROWSER_CHANNEL=chrome bun run test:browser   # installed Chrome/Edge (chrome, msedge)
TS_VERSIONS=5.5.4,7.0.2 bun run test:types

TEST_SKIP_INSTALL=1 bun run test:bun   # skip `bun install` in test/ (deps already installed)
TEST_DENO_NO_LOCK=1 bun run test:deno  # run Deno without test/deno.lock (for Deno versions that can't read it)
```

On CI, `TEST_BROWSER_CHANNEL` also reinstalls that branded browser at its current stable version.
Old runtime versions can't read lockfiles written by the latest ones. CI installs the test dependencies with the latest Bun and then runs Bun 1.2–1.5 with
`TEST_SKIP_INSTALL=1`, and runs Deno 2.0 with `TEST_DENO_NO_LOCK=1` (the `@std` packages are pinned exactly in `test/deno.json`).

The runner (`test/run-tests.ts`) does the following:
- installs the test dependencies (`bun install` in `test/`)
- links `test/node_modules/fetchquack` → `dist/`, so every run uses the current build
- warns when `src/` or `ngx/src/` are newer than `dist/`
- starts an isolated mock server per runtime, runs the suite and stops the server

## Structure

```
test/
├── run-tests.ts              # runner (Bun)
├── package.json              # test dependencies + "#test-api" subpath import (per-runtime conditions)
├── deno.json                 # Deno import map (#test-api, @std/*), nodeModulesDir: manual
├── vitest.config.ts          # Vitest projects: "node" and "browser" (chromium, firefox, webkit)
├── specs/                    # the shared specs, written once
│   ├── http-client.test.ts
│   ├── sse-retry-policy.test.ts
│   ├── sse-reconnect.test.ts
│   ├── gen-ai-compatibility.test.ts
│   └── unit/                 # pure-logic unit tests importing from src/ (SseParser, RetryPolicy, helpers; fast-check properties)
├── runtimes/                 # "#test-api" adapters: describe/it/expect/beforeEach/afterEach + baseUrl + runtime
│   ├── vitest/test-api.ts    # Node.js and browsers
│   ├── bun/test-api.ts
│   ├── deno/test-api.ts
│   └── msw/                  # "#msw" adapters: MSW setupServer / setupWorker per runtime
├── types/                    # consumer.ts + tsconfigs (bundler, NodeNext, node10) type-checked against dist/*.d.ts
├── compile/app.ts            # self-contained program for the Bun 1.5+ native compilation check (bun compile)
├── angular/
│   ├── app/                  # shared Angular app source (harness + component), identical for every major
│   ├── vNN/                  # per-major package.json, bun.lock and src/change-detection.ts (zone.js or zoneless)
│   ├── e2e/                  # shared Playwright suite (*.e2e.ts) + config
│   └── .work/                # generated: assembled apps, node_modules, builds (git-ignored)
└── mock-server/
    ├── server.ts             # mock HTTP/SSE server (Bun)
    ├── static-server.ts      # static files for manual browser testing
    └── test-page.{esm,iife}.html
```

### How a spec runs everywhere
Specs import the test API and the library like this:

```ts
import { describe, it, expect, baseUrl } from '#test-api';
import { HttpClient } from 'fetchquack';
```

`#test-api` is a [subpath import](https://nodejs.org/api/packages.html#subpath-imports) with conditions:
- `bun` → `runtimes/bun/test-api.ts`
- `deno` → `runtimes/deno/test-api.ts` (mapped in `deno.json`)
- `default` → `runtimes/vitest/test-api.ts` (Node.js and browsers)

`fetchquack` resolves through the real `exports` map of `dist/package.json`: the `node`, `bun` and `deno` conditions on server runtimes, and the `browser` condition in Vitest browser mode.

### MSW and fetch stubs

`specs/msw.test.ts` checks fetchquack against [MSW](https://mswjs.io), and `specs/fetch-stub.test.ts` against a stubbed global `fetch`
(what `vi.spyOn`, Bun's `spyOn` and Deno's `stub` do). They back the docs' Testing guide. The specs import MSW's helpers from `#msw`:
- `default` → `runtimes/msw/node.ts`: MSW 3 `setupServer` (Node.js / Vitest)
- `browser` → `runtimes/msw/browser.ts`: MSW 3 `setupWorker`; the worker script is served by the `msw/vite` plugin in `vitest.config.ts`
- `bun`, `deno` → `runtimes/msw/msw2.ts`: MSW 2 (the `msw2` npm alias), because MSW 3's `setupServer` doesn't intercept `fetch` on Bun and hangs on Deno

Deno 2.0 can't load MSW's Node.js interceptors, so the runner skips `specs/msw.test.ts` there.

Rules for specs:
- Use only the common API: `describe`, `it(name, fn, timeout?)`, `expect` (Jest-compatible matchers), `beforeEach` and `afterEach`.
- Use web-standard globals only (`fetch`, `AbortController`, `TextEncoder`, …). If a test really depends on the runtime, branch on the exported `runtime`.
- Clean up everything (abort controllers, readers, timers). Deno fails tests that leak resources.

## Angular apps

`fetchquack/ngx` is tested in a real Angular app for every supported major. Each `test/angular/vNN` folder only holds what differs:
- `package.json`: the Angular, TypeScript, RxJS and zone.js versions
- `bun.lock`
- `src/change-detection.ts`: zone.js for majors where it's the default, zoneless otherwise

For each major, the runner does the following:
1. Assembles `test/angular/.work/vNN` from `test/angular/app` plus the `vNN` overrides.
2. Runs `bun install` and links `node_modules/fetchquack` → `dist/`. `preserveSymlinks` keeps `fetchquack/ngx` on the app's own `@angular/*`.
3. Runs `ng build` and serves the build.
4. Runs `test/angular/e2e/ngx.e2e.ts` in Chromium, Firefox and WebKit.

The app exposes scenarios on `window.ngxHarness` (`test/angular/app/src/harness.ts`). The e2e tests call them and also check rendering through signals.

Before building the apps, the runner checks that `dist/ngx` is compiled in Angular **partial** mode (publishable across majors).
Angular 17 predates `@angular/build`, so `v17/` also overrides `angular.json` to use `@angular-devkit/build-angular`.

Adding a new Angular major: copy the latest `vNN` folder, bump the versions in its `package.json` (check the peer ranges of `@angular/compiler-cli` for TypeScript),
adjust `change-detection.ts`, then run `ANGULAR_VERSIONS=NN bun run test:angular`. Add the major to the CI matrix too.

Dependency updates: each app stays on the latest release of its major, with the newest TypeScript and zone.js that major supports.
Security advisories in transitive tooling are patched with `overrides` in the app's `package.json`. Only override a package when every copy
in the tree has the same major (Bun applies overrides globally), and run the app's e2e suite after changing them. Advisories in Angular itself
or in tooling that needs a newer major stay in the end-of-life majors: those apps only run `ng build` and serve static files in tests.

## Native compilation (Bun 1.5+)

`bun run test:compile` checks that programs using fetchquack still work when compiled ahead of time with
[`bun compile`](https://bun.com/docs/compiler/aot), Bun's native compiler (Bun 1.5+, experimental).

`test/compile/app.ts` is a self-contained program: it starts its own `Bun.serve()` server (no mock server, no network), uses the built
package from `dist/`, and checks `fetch()` (JSON, POST, text, bytes, `Headers` input, `observe`, progress, `HttpError`, timeout, retry),
`fetchStream()`, `streamIterable()`, `sseIterable()` and the interceptor context (`ctx.kind`, `metadata`). It prints a JSON summary and exits with 1 on a failed check.

The runner does the following:
1. Runs it with `bun run` to get the reference output.
2. Compiles it with `bun compile` and with `bun compile --trim` into `test/.work/compile/`.
3. Runs both executables. Each must pass its checks and print exactly the reference output.

It needs Bun 1.5 or later and fails with a clear message on older versions. CI runs it in the **Bun native compilation** job (latest Bun 1.x),
and the Docker runner has a `compile` job on `oven/bun:1.5`. When a new feature changes how the library loads or runs code, add a check for it to `app.ts`.

## CI matrix

The versions live in `test/matrix.json`, the single source of truth for CI and for the local Docker runner below.
`.github/workflows/ci.yml` builds once, uploads `dist/`, and runs these jobs in parallel. Pull requests run the reduced set in brackets (`pr` in `matrix.json`).

| Job | Versions |
|---|---|
| Node.js | 22, 24, 26 (the maintained LTS versions) on Ubuntu [22, 26] |
| Bun | 1.2, 1.3, 1.4, 1.5, latest [latest] |
| Deno | 2.0, latest 2.x, canary (allowed to fail) [latest 2.x] |
| Browsers | Chromium, Firefox, WebKit, plus Chrome and Edge channels |
| Angular | 17, 18, 19, 20, 21, 22 on Node.js 26, three browsers [Chromium] |
| TypeScript consumers | 5.5, 5.9, 6.0, 7.0 × bundler/NodeNext (+ node10 on 5.x) |
| Coverage | Node.js 24, suite run against `src/`, ≥ 90% lines in `src/common` |
| Package | publint, attw, ESM/CJS/bundle smoke tests of the packed tarball (Node.js 24, Bun, Deno 2.x) |

## Running the whole matrix locally (Docker)

`bun run test:matrix` runs every CI job on Linux in Docker, each in a container built from the official image for that version
(`node:NN`, `oven/bun:X.Y`, `denoland/deno:X.Y.Z`, and the Playwright image for browsers and Angular). Only Deno canary is CI-only.

```bash
bun run test:matrix                          # everything, one job at a time
bun run test:matrix node bun:1.2 deno:2.0    # groups or single entries
bun run test:matrix angular:17,22 browser:firefox types
bun run test:matrix --pr                     # the reduced pull-request set
bun run test:matrix --list                   # show the jobs and images
bun run test:matrix --no-build               # reuse the current dist/
bun run test:matrix --parallel 2             # containers at once (default: 1)
bun run test:matrix --memory 8g --cpus 4     # limits per container (default: 6g, half the CPUs)
```

- `dist/` is built once on the host. The repo is mounted read-only and copied inside each container, so containers never write to your checkout.
- Each container has its own network, so the mock-server ports don't collide.
- Jobs run one at a time by default. An Angular job builds an app and runs three browsers, so running several at once can exhaust the host's memory;
  the per-container memory cap makes Docker kill a runaway job (exit 137) instead.
- Images are cached after the first build (`fetchquack-test:*`). The Bun package cache is kept in the `fetchquack-matrix-bun-cache` volume.
- Logs: `test/.matrix-logs/<job>.log`. Image definition: `test/docker/Dockerfile`; runner: `test/docker/run-matrix.ts`.
- `playwrightImage` in `matrix.json` must match the `playwright` version in `test/package.json` (the runner checks it).

## Mock server

`test/mock-server/server.ts` serves JSON, echo, headers, status codes, streams, SSE variants, upload/download and OpenAI-style streaming endpoints.
CORS is enabled for all methods and headers because browser tests run cross-origin (the Vitest page is served by Vite).
To run it by hand: `bun run mock-server` (port 3000, with the static test pages).

| Runtime | Port |
|---------|------|
| Node.js | 3001 |
| Deno    | 3002 |
| Bun     | 3003 |
| Browser | 3004 |

## Adding a test

1. Add it to the right file in `test/specs/` (integration, against `dist/`) or `test/specs/unit/` (pure logic, imported from `src/`).
   Either way it runs on every runtime automatically. Deno resolves the extensionless `src/` imports through `"unstable": ["sloppy-imports"]` in `test/deno.json`.
2. If needed, add an endpoint to `test/mock-server/server.ts`.
3. Run `bun run build && bun run test`.

## Debugging

```bash
cd test
MOCK_SERVER_URL=http://localhost:3000 node node_modules/vitest/vitest.mjs --project node     # watch mode
MOCK_SERVER_URL=http://localhost:3000 bun test ./specs --test-name-pattern "SSE"
MOCK_SERVER_URL=http://localhost:3000 deno test --allow-net --allow-env --allow-read --no-check
```

Start the mock server first with `bun run mock-server`.

## Requirements

- **Bun**: runner, mock server, Bun tests
- **Node.js 22+**: Vitest (Node.js and browser projects)
- **Deno 2.x**: Deno tests
- **Playwright browsers**: installed automatically by the runner (`--with-deps` on CI)
