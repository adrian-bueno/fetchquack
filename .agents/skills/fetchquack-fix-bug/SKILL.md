---
name: fetchquack-fix-bug
description: Mandatory test-first workflow for fixing bugs in fetchquack — reproduce with a failing regression test in every runtime suite, fix, rebuild, verify green, then make exactly one commit with test + fix + changelog line. Use for any bug or security fix.
---

# Fixing a bug (test first)

1. **Classify the fix.**
   - Does it change public behavior, types, defaults or thrown errors? If it does, it's breaking. Breaking changes are only allowed in a major, **unless it's a security fix**.
   - For a non-security breaking fix, ship an opt-in or deprecation in the current minor and schedule the default change for the next major.
2. **Reproduce with a test.**
   - Add the test to the suites of the affected runtimes (today, the copies in `test/{node,bun,deno,browser}/tests/`; once the shared suite exists, `test/shared/specs/`).
   - Pure logic (`SseParser`, `RetryPolicy`, helpers) gets a unit test. Network behavior gets an integration test against `test/mock-server/server.ts`. Add an endpoint if needed.
   - Name it after the behavior, not the bug ID: `it('calls onComplete when the stream ends and autoReconnect is false')`.
3. **Run it red.** Run `bun run build && bun run test:<runtime>` and confirm the new test **fails for the expected reason**. If it passes, the test doesn't reproduce the bug, so rewrite it.
4. **Fix it.** Make the smallest change that fixes the root cause. Apply it consistently across `fetch` / `fetchStream` / `sse` and both progress strategies when the same pattern exists there.
5. **Run it green.** Run `bun run build` again, run the new test, then the full suites of the affected runtimes. If you touched `ngx/` or shared core, run `bun run test` (everything).
6. **Update docs.** Fix `docs/src/content/docs/**` and `docs/public/llms.txt` if the documented behavior changes. Add a line under `## [Unreleased]` → `### Fixed`
   (or `### Security`) in `CHANGELOG.md`.
7. **Commit once** on the current `release/x.y.z` branch:
   ```
   fix(<scope>): <what is fixed>

   <why it was wrong, how it is fixed, test that covers it>
   ```
   One bug per commit. Don't bundle unrelated cleanups.

## Gotchas
- The test projects use `dist/` through `file:` dependencies. Forgetting `bun run build` means you're testing stale code.
- Deno fails tests on leaked resources (unconsumed bodies, pending timers). Cancel readers and clear timers in tests and code.
- Browser tests run inside the page via Playwright `page.evaluate`, against the IIFE/ESM test pages served by the mock server.
- Avoid fixed sleeps when you can. When an SSE retry test needs real time, keep the intervals small (tens of ms).
