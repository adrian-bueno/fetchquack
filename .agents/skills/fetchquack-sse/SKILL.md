---
name: fetchquack-sse
description: Server-Sent Events rules in fetchquack — SseParser behavior vs the WHATWG spec, reconnection state machine, RetryPolicy backoff/jitter, Last-Event-ID and retry handling, and known deviations. Use when touching fetch-sse.ts, sse-parser.ts or retry-policy.ts.
---

# SSE in fetchquack

## Parser (`src/common/sse-parser.ts`)
Follows the WHATWG "event stream interpretation" rules:
- **Decoding:** UTF-8 with `TextDecoder({ stream: true })`. A leading BOM (U+FEFF) is stripped once.
- **Lines:** split on CRLF, LF or CR. A trailing `\r` is held back in case the next chunk starts with `\n`.
- **Line types:**
  - An empty line dispatches the event.
  - A line starting with `:` is a comment.
  - `field:value` strips one leading space when `stripOptionalSpace` is set (the default).
- **Fields:**
  - `data` lines are joined with `\n`, and the trailing `\n` is removed at dispatch.
  - `event` sets the type.
  - `id` is ignored if it contains NUL.
  - `retry` is accepted only if it's all ASCII digits.
  - Unknown fields are ignored.
- `parseJson`: `JSON.parse(data)` with a silent fallback to the raw string.
- **Limits:** `maxEventSize` (default 16 MiB characters) caps one line and one event's data. Exceeding it throws `HttpError`, which `fetchSse` reports through `onError`, cancelling the reader.
  Chunks without line breaks take a fast path (no re-scan), so long lines stay linear.
- `finish()` flushes the last line and emits a pending event even without a trailing blank line.
- **Known deviation:** events with no `data` (e.g. only `retry:` or `id:`) are still emitted. Fixing this is breaking (planned for v2).

## Connection state machine (`src/common/fetch-sse.ts`)
- **Connect:** `connect()` creates a new internal `AbortController`. Headers get `Accept: text/event-stream` (unless set) and `Last-Event-ID` (when known).
  Interceptors run on every (re)connect with `metadata = { streaming: true, sse: true }`.
- **Response handling:**
  - Non-2xx: `onError(HttpError(status))`, then reconnect.
  - `204`: `onComplete`, no reconnect.
  - Wrong `Content-Type`: `onError` + `onComplete`, no reconnect (as the spec requires).
  - Success: `retryPolicy.reset()`, then read the stream.
- **Per event:** `event.id` updates `lastEventId`, and `event.retry` calls `retryPolicy.setCustomInterval()`. `onEvent` runs through `invokeCallback`, so its exceptions go to `onError` and never count as stream errors.
- **Stream end or error:** `scheduleReconnect()`. When `autoReconnect` is false, `finish()` calls `onComplete` (at most once, never after a user abort).
- **User abort:** the `signal` triggers `cleanup()`, which sets `isAborted`, clears the timer, cancels the reader *before* aborting the controller (Deno leak), and doesn't call `onComplete`.
- **Max retries:** `onError('Maximum retry attempts (n) reached')` + `finish()`.

## RetryPolicy (`src/common/retry-policy.ts`)
- `base = min(initial × multiplier^n, maxInterval)`; `delay = base + random(0, base × jitterRatio)` when `jitterRatio` is set, else `base + random(0, jitter)`.
  The first retry uses `currentInterval` (which may come from the server). Jitter is additive: the delay never drops below the backoff or `retry:`.
- `maxRetries = 0` means unlimited.
- `setCustomInterval()` (server `retry:`) sets the backoff base, which survives `reset()`.
- `RETRY_DEFAULTS`: initial 3000, max 30000, multiplier 2, jitter 1000, maxRetries 0.
- `fetchSse` passes `request.retryPolicy` straight to `RetryPolicy`, so SSE uses the same defaults (1000 ms fixed jitter, pinned by a test).
- `jitter` and `RETRY_DEFAULTS.JITTER` are deprecated since 1.1.0 (use `jitterRatio`, clamped to 0–1). 2.0 removes them and defaults to `jitterRatio: 0.5`.

## Known deviations
- Events without `data` are still dispatched (see "Parser" above). This is planned for v2.0.0 because changing it is breaking.

When fixing one, follow `fetchquack-fix-bug` and update this list.

## Testing SSE
Mock endpoints:
- Basic events: `/sse`, `/sse-text`, `/sse-multiline`, `/sse-custom-events`, `/sse-retry`, `/openai-stream`
- Reconnection: `/sse-drop`, `/sse-retry-policy`, `/sse-always-fail`, `/sse-flaky?key=&failures=` (HTTP 500 N times, then events)
- Last-Event-ID: `/sse-last-event-id?key=&ids=5,,7` (echoes the received `Last-Event-ID`, sets ids per connection)
- Size limits: `/sse-huge-line?size=` (a data line without a line break)
Use small `retry`/`initialInterval` values and `jitterRatio: 0` in tests for deterministic timing.

## Docs
Any change to `HttpSseRequest` fields, `RetryPolicyConfig` defaults, when `onEvent`/`onError`/`onComplete` fire, or reconnection behavior updates
`docs/src/content/docs/features/sse.md`, `features/retry.md`, `api/index.md` and `docs/public/llms.txt` in the same commit. See "Documentation" in `AGENTS.md`.
