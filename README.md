
![fetchquack](./readme-header.webp)

# fetchquack

[![npm version](https://img.shields.io/npm/v/fetchquack.svg)](https://www.npmjs.com/package/fetchquack)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](https://opensource.org/licenses/MIT)

A lightweight, universal HTTP client built on the standard Fetch API. First-class support for **streaming**, **Server-Sent Events (SSE)**, and **progress tracking**.

Works on **Browser**, **Node.js 22+**, **Bun 1.2+**, **Deno 2**, and **Angular 17+**.

## Features

- **Requests** — JSON, text or binary responses, status and headers, retries, timeouts, base URL and query parameters, typed errors
- **Streaming** — Text and binary streaming with chunk-by-chunk callbacks or `for await`
- **Server-Sent Events** — Full SSE spec with auto-reconnect and Last-Event-ID
- **Progress Tracking** — Upload and download progress on all platforms
- **Interceptors** — Middleware system with built-in auth, token refresh, logging, CSRF, header and request ID interceptors
- **Angular Integration** — RxJS Observable wrapper with dependency injection support
- **TypeScript** — Complete type definitions with generics
- **Zero Dependencies** — ~7KB minified + gzipped

## Installation

```bash
npm install fetchquack
```

## Quick Start

```typescript
import { HttpClient } from 'fetchquack';

const client = new HttpClient();

// JSON request
const user = await client.fetch<User>({
  method: 'GET',
  url: '/api/users/1'
});

// Streaming
const controller = new AbortController();

client.fetchStream({
  method: 'POST',
  url: '/api/ai/chat',
  body: { prompt: 'Hello!' },
  signal: controller.signal,
  decodeToString: true,
  onData: (chunk) => console.log(chunk),
  onComplete: () => console.log('Done')
});

// Server-Sent Events
client.sse({
  method: 'GET',
  url: '/api/events',
  signal: controller.signal,
  autoReconnect: true,
  onEvent: (event) => console.log(event.data)
});
```

## Documentation

**[Read the full documentation](https://adrian-bueno.github.io/fetchquack/)**

- [Getting Started](https://adrian-bueno.github.io/fetchquack/getting-started/introduction)
- [HTTP Client](https://adrian-bueno.github.io/fetchquack/core/http-client)
- [Requests & Responses](https://adrian-bueno.github.io/fetchquack/core/requests-responses)
- [Interceptors](https://adrian-bueno.github.io/fetchquack/core/interceptors)
- [Streaming](https://adrian-bueno.github.io/fetchquack/features/streaming)
- [Server-Sent Events](https://adrian-bueno.github.io/fetchquack/features/sse)
- [Progress Tracking](https://adrian-bueno.github.io/fetchquack/features/progress)
- [Retry Policies](https://adrian-bueno.github.io/fetchquack/features/retry)
- [Angular Integration](https://adrian-bueno.github.io/fetchquack/integrations/angular)
- [API Reference](https://adrian-bueno.github.io/fetchquack/api)

## Runtime Compatibility

Every release is tested on these versions:

| Runtime | Version |
|---------|---------|
| Browsers | Evergreen Chromium (Chrome, Edge), Firefox and Safari/WebKit |
| Node.js | 22, 24, 26 (maintained LTS) |
| Bun | 1.2+ (native executables with `bun compile` on 1.5+) |
| Deno | 2.x |
| Angular (`fetchquack/ngx`) | 17–22, with zone.js or zoneless |

### Native executables with Bun

On Bun 1.5+, programs that use fetchquack can be compiled ahead of time into a native executable with
[`bun compile`](https://bun.com/docs/compiler/aot) (experimental in Bun):

```bash
bun compile ./app.ts --outfile app          # add --trim for a smaller binary
./app
```

fetchquack needs no special setup: it has no runtime dependencies, doesn't patch built-ins and doesn't load code at runtime.
Every release compiles a test program this way (with and without `--trim`) and checks that it behaves exactly like `bun run`.

## Testing

See [README-tests.md](./README-tests.md) for testing documentation.

## Contributing

Contributions are welcome! Please fork the repository, create a feature branch, and open a pull request.

## License

MIT © [Adrián Bueno Jiménez](https://devadri.com)
