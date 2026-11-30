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
  `/sse-custom-events`, `/sse-retry`, `/upload`, `/download`, `/auth`, `/cors`, `/sse-drop`, `/sse-retry-policy`, `/sse-always-fail`, `/openai-stream`.
- When adding an endpoint, keep it deterministic and parametrize it through query params (`count`, `delay`, `retry`, …). Use small delays.

## Angular test apps (planned, `test/angular/`)
- One minimal app per Angular major (`v18` … `v22`). Each consumes `dist/` (including `fetchquack/ngx`).
- A shared harness (`test/angular/shared/harness`) is copied into each app.
- One shared Playwright e2e suite (`test/angular/e2e`) runs against every app's production build in Chromium, Firefox and WebKit.
- Adding a new Angular major means generating an app with `bunx @angular/cli@<major> new --minimal`, wiring the harness, and adding the version to the runner and the CI matrix.

## CI matrix (planned)
Build once, then fan out over:
- Node 20/22/24/26
- Bun 1.2/1.3/latest
- Deno 2.0/latest
- Chromium/Firefox/WebKit
- Angular 18–22
- TypeScript consumer typecheck (5.5 → 7.x)

PRs run a reduced matrix.

## Rules
- Regression test first for every bug (see `fetchquack-fix-bug`).
- No `.only`. Keep tests independent and runnable in any order.
- Clean up: abort controllers, cancel readers, clear timers (Deno checks for resource leaks).
