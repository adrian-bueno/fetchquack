---
title: Testing
description: How to mock HTTP calls made with fetchquack in unit and integration tests (MSW, fetch stubs, custom transport)
---

fetchquack doesn't need its own mocking API: it sends requests with the platform's `fetch` (and `XMLHttpRequest` for progress in browsers),
so the standard tools work without changing your application code. Every option below is covered by fetchquack's own test suite.

| Approach | Use it when | Code changes |
|---|---|---|
| [MSW](#mock-service-worker-msw-recommended) | You want realistic mocks at the network level (recommended) | None |
| [Stubbing `fetch`](#stubbing-the-global-fetch) | A quick test with your test runner's spies | None |
| [Custom `transport`](#custom-transport) | You create the client in the test, or inject it (e.g. Angular `TestBed`) | The client must receive the transport |

## Mock Service Worker (MSW, recommended)

[MSW](https://mswjs.io) intercepts requests at the network level: your clients, interceptors and requests stay exactly as in production.

```typescript
// users.test.ts (Vitest or Jest on Node.js)
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { HttpClient } from 'fetchquack';

const server = setupServer(
  http.get('https://api.example.com/users/:id', ({ params }) => HttpResponse.json({ id: Number(params.id), name: 'Ada' }))
);

beforeAll(() => server.listen());
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

test('loads a user', async () => {
  const client = new HttpClient({ baseUrl: 'https://api.example.com' }); // or your app's client
  expect(await client.fetch({ method: 'GET', url: '/users/1' })).toEqual({ id: 1, name: 'Ada' });
});
```

Everything fetchquack does works against MSW handlers: interceptors, `retry` (`HttpResponse.error()` is a network error), `timeout`
(with MSW's `delay()`), error statuses, download progress, `fetchStream()` (return a `ReadableStream` body) and `sse()`.

**Server-Sent Events:** use MSW's `sse()` handler for `GET` streams, or an `http` handler that returns a `text/event-stream` body.
The second also works for SSE over `POST` and on runtimes without `EventSource`:

```typescript
http.post('https://api.example.com/chat', () =>
  new HttpResponse('id: 1\ndata: {"text":"Hello"}\n\n', { headers: { 'Content-Type': 'text/event-stream' } })
);
```

**Runtime notes** (MSW 3.0 and 2.15):

| Runtime | MSW |
|---|---|
| Node.js | MSW 3 (`msw/node`) |
| Browsers | MSW 3 (`msw/browser`, Service Worker). Download progress works; browsers don't fire upload progress events for requests the Service Worker answers |
| Bun, Deno | MSW 2.x: MSW 3's `setupServer` doesn't intercept `fetch` on Bun and hangs on Deno. MSW's `sse()` handler needs `EventSource`, which Bun doesn't have (use an `http` handler) |

## Stubbing the global fetch

fetchquack looks up the global `fetch` on every request, so a spy installed after the client was created is used:

```typescript
// Vitest (Jest: jest.spyOn)
vi.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json({ id: 1 }));

// Bun
import { spyOn } from 'bun:test';
spyOn(globalThis, 'fetch').mockResolvedValue(Response.json({ id: 1 }));

// Deno
import { stub } from 'jsr:@std/testing/mock';
using _fetch = stub(globalThis, 'fetch', () => Promise.resolve(Response.json({ id: 1 })));
```

Return a new `Response` per call (a body can be read only once). In browsers, requests with `onUploadProgress` / `onDownloadProgress`
use `XMLHttpRequest`, not `fetch`: mock those with MSW.

## Custom transport

When the test creates the client, or provides it through dependency injection, the client's
[`transport`](/fetchquack/core/http-client#custom-transport) can answer the requests directly. Interceptors still run first:

```typescript
const client = new HttpClient({
  transport: async (context) => Response.json({ id: 1, url: context.url, body: context.body }),
});
```

```typescript
// Angular: override the provider in the test
TestBed.configureTestingModule({
  providers: [provideNgxHttpClient({ transport: async () => Response.json({ id: 1 }) })],
});
```
