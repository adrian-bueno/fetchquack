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
```

For each runtime it starts its own mock server on its own port (node 3001, deno 3002, bun 3003, browser 3004 with static files), installs the project's dependencies,
runs the suite and kills the server. The test projects consume the **built** package (`fetchquack: file:../../dist`; Deno maps `fetchquack` to
`../../dist/server/index.js`), so run `bun run build` first.

## Runtime projects (current layout)
| Runtime | Folder | Framework | Notes |
|---|---|---|---|
| Node.js | `test/node` | Vitest | `vitest.config.ts`, `npm test` |
| Bun | `test/bun` | `bun:test` | `bun test tests/` |
| Deno | `test/deno` | `Deno.test` + `@std/assert` | `deno task test` (`--allow-net`) |
| Browser | `test/browser` | Playwright (Chromium) | Code runs in `page.evaluate` on `test-page.esm.html` / `test-page.iife.html` |

The four folders hold the **same** test files (`http-client`, `sse-retry-policy`, `gen-ai-compatibility`, `repro-sse-reconnect`). Any new or changed test has to be applied to
all of them, keeping test names identical so parity is easy to check. The planned shared suite (`test/shared/specs` with a per-runtime `#test-api` adapter, and vitest browser mode for
browsers) removes this duplication. When it lands, update this skill.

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
