---
name: fetchquack-add-test
description: How fetchquack's test infrastructure works — runtime test projects (Node/Vitest, Bun, Deno, browser/Playwright), the mock server, the test runner, Angular test apps and the CI version matrix. Use when adding or changing tests or test endpoints.
---

# Tests in fetchquack

## Runner
`test/run-tests.ts` (run with Bun) orchestrates everything:

```bash
bun run test               # all runtimes
bun run test:node          # also: test:bun, test:deno, test:browser
bun test/run-tests.ts node deno
TEST_BROWSERS=chromium bun run test:browser
```

What it does:
1. Checks that `dist/` exists and warns if `src/`/`ngx/src/` are newer.
2. Runs `bun install` in `test/` and symlinks `test/node_modules/fetchquack` → `dist/`.
   Don't use `file:` dependencies, because they get copied at install time and go stale.
3. For each runtime, starts a mock server on that runtime's port (node 3001, deno 3002, bun 3003, browser 3004), runs the suite with `MOCK_SERVER_URL` set, and stops the server.

**Always run `bun run build` before testing.**

## Shared suite (`test/specs/*.test.ts`)
Write each test once. It runs on every runtime:

| Runtime | Engine | `#test-api` adapter |
|---|---|---|
| Node.js | Vitest project `node` | `runtimes/vitest/test-api.ts` |
| Browsers | Vitest project `browser` (Playwright: chromium, firefox, webkit) | `runtimes/vitest/test-api.ts` |
| Bun | `bun test ./specs` | `runtimes/bun/test-api.ts` |
| Deno | `deno test` (`@std/testing/bdd` + `@std/expect`) | `runtimes/deno/test-api.ts` |

- `#test-api` is a package.json subpath import with `bun`/`deno`/`default` conditions (Deno maps it in `test/deno.json`).
  It exports `describe`, `it(name, fn, timeout?)`, `expect`, `beforeEach`, `afterEach`, `baseUrl` and `runtime`.
- Use Jest-compatible matchers only, and web-standard globals only. Branch on `runtime` only when behavior legitimately differs.
- **Unit tests** live in `test/specs/unit/` and import internals straight from `src/` (e.g. `../../../src/common/sse-parser`).
  Use them for pure logic (`SseParser`, `RetryPolicy`, helpers). Make randomness deterministic by stubbing `Math.random`.
  Use `fast-check` properties for parsers (e.g. "any chunking yields the same events").
- Browser tests run **cross-origin**: the page is served by Vite, the mock server is on its port. Anything the browser must read needs CORS on the mock server.

## Mock server (`test/mock-server/server.ts`)
- Bun server with CORS enabled. Endpoints are selected by `path === '/…'` blocks.
- Existing endpoints: `/json`, `/json-delayed`, `/echo`, `/headers`, `/status?code=`, `/stream`, `/stream-binary`, `/sse`, `/sse-text`, `/sse-multiline`,
  `/sse-custom-events`, `/sse-retry`, `/upload`, `/download`, `/auth`, `/cors`, `/sse-drop`, `/sse-retry-policy`, `/sse-always-fail`, `/openai-stream`,
  `/form-echo`, `/echo-binary`, `/stream-raw?chunks=97,98|99`, `/redirect-307` + `/hits`, `/sse-flaky`, `/sse-last-event-id`, `/sse-huge-line`.
- Stateful endpoints take a random `key` query param, so tests never share state.
- When adding an endpoint, keep it deterministic and parametrize it through query params (`count`, `delay`, `retry`, …). Use small delays.

## Angular test apps (`test/angular/`)
- There's one app per Angular major in `test/angular/vNN`. Each folder holds only `package.json`, `bun.lock` and `src/change-detection.ts`.
  Everything else comes from the shared source in `test/angular/app`.
- The harness (`app/src/harness.ts`) exposes `window.ngxHarness.<scenario>()`. The single Playwright suite `angular/e2e/ngx.e2e.ts` calls those scenarios
  in Chromium, Firefox and WebKit, and checks change detection through the `#start-sse` button and the `#sse-count` text.
- Run it with `bun run test:angular` (all majors) or `ANGULAR_VERSIONS=19,22 TEST_BROWSERS=chromium bun run test:angular`.
  Builds happen in `test/angular/.work/` (git-ignored, node_modules cached).
- To add a scenario, add a function to `harness.ts` and a test to `ngx.e2e.ts`. It then runs on every major automatically.
- To add a new major, copy the latest `vNN`, bump the versions (TypeScript range from the `@angular/compiler-cli` peer), pick zone.js or zoneless,
  run the suite, and add it to the CI matrix.

## TypeScript consumers (`test/types/`)
`bun run test:coverage` runs the Node.js project against the sources (`TEST_COVERAGE=1` aliases `fetchquack` to `src/` in `vitest.config.ts`)
with v8 coverage, and fails if `src/common` drops under 90% lines. New code in `src/common` needs tests that keep it there.

`bun run test:package` checks the tarball npm would publish: `publint --strict`, `attw` (except `./ngx`), and smoke tests that import it
(ESM and CJS on Node.js, Bun and Deno, plus esbuild bundles for node and browser that must keep the progress-strategy registration).
Scratch files go to `test/.work/package/`. Run it after changing `scripts/build.mts`, `exports` or entry points.

`bun run test:compile` (Bun 1.5+) compiles `test/compile/app.ts` to a native executable with `bun compile` (ahead-of-time), with and
without `--trim`, and checks that each executable passes the program's own checks and prints the same summary as `bun run`. The program
starts its own `Bun.serve()` server (no mock server). Extend it when you add a public feature, so native compilation keeps covering it.

`consumer.ts` uses the public API the way an application would. `bun run test:types` type-checks it against `dist/*.d.ts` with TypeScript 5.5 → 7.x
(`TS_VERSIONS` to limit), in bundler and NodeNext resolution (plus node10 on TypeScript 5.x), with `skipLibCheck: false`. When you add or change a public type, exercise it here.

## Local matrix (Docker)
`bun run test:matrix [group|group:version,…]` runs the CI matrix on Linux in Docker, one job at a time (`--parallel N` to change it; keep it low,
Angular jobs are heavy). Use it to reproduce a CI failure on a specific version, e.g. `bun run test:matrix bun:1.2` or `angular:17`.
Don't run the whole matrix in parallel on a developer machine. See `README-tests.md`.

## CI matrix (`.github/workflows/ci.yml`)
Build once (`dist` artifact), then run jobs for Node.js 22/24/26 (Linux only), Bun 1.2/1.3/1.4/1.5/latest, Deno 2.0/2.x/canary, browsers (Chromium, Firefox,
WebKit, plus the Chrome and Edge channels via `TEST_BROWSER_CHANNEL`), Angular 17–22 (each on Node.js 26), TypeScript consumers and Bun native compilation (`bun compile`, latest 1.x). PRs run a reduced matrix.
The versions live in `test/matrix.json` (shared by CI and `bun run test:matrix`). When you add a runtime/framework version, add it there and to `README-tests.md`.

Lockfiles are written by the latest Bun/Deno, and older versions can't always read them. The Bun job installs `test/` deps with the latest Bun, then runs the
matrix Bun with `TEST_SKIP_INSTALL=1`. The Deno 2.0 job uses `TEST_DENO_NO_LOCK=1`, so keep the `@std` imports in `test/deno.json` pinned to exact versions
and update `test/deno.lock` to match. On CI, `TEST_BROWSER_CHANNEL` (chrome, msedge) reinstalls that branded browser instead of using the runner image's copy.

## Rules
- Regression test first for every bug (see `fetchquack-fix-bug`).
- No `.only`. Keep tests independent and runnable in any order.
- Clean up: abort controllers, cancel readers, clear timers (Deno checks for resource leaks).
