---
title: Introduction
description: Learn about fetchquack and what makes it special
---

Welcome to **fetchquack** 🦆 — a lightweight, universal HTTP client built on the standard Fetch API.

## What is fetchquack?

fetchquack is a modern HTTP client library designed for developers who need powerful features without the bloat. It's built on top of the standard Fetch API, which means it works everywhere JavaScript runs.

## Why fetchquack?

### Built on Web Standards
fetchquack uses the native Fetch API under the hood, ensuring compatibility and future-proof code. No proprietary abstractions—just enhanced functionality on top of what browsers and runtimes already provide.

### Universal Runtime Support
Write once, run anywhere:
- **Browser** — Evergreen Chromium, Firefox and Safari/WebKit
- **Node.js** — Version 22+
- **Bun** — Version 1.2+ (native executables with `bun compile` on 1.5+)
- **Deno** — Version 2.x

### First-Class Streaming Support
Unlike traditional HTTP clients, fetchquack treats streaming as a first-class citizen:
- Stream text and binary responses
- Server-Sent Events (SSE) with auto-reconnect
- Progress tracking for uploads and downloads
- Cancellation via AbortController

### Zero Dependencies
fetchquack has **zero runtime dependencies**. The core library is just ~7KB minified and gzipped, making it perfect for bundle-size-conscious applications.

### TypeScript First
Written in TypeScript with complete type definitions. Get full IntelliSense support and type safety out of the box.

## Key Features

- 🌐 **Universal** — Browser, Node.js, Bun, Deno
- 🌊 **Streaming** — Text and binary streaming, with callbacks or `for await`
- 📡 **SSE** — Full Server-Sent Events implementation
- ⏳ **Progress** — Upload/download progress tracking
- 🔄 **Interceptors** — Powerful middleware system
- 🅰️ **Angular** — RxJS integration for Angular apps
- 🔒 **Type-Safe** — Complete TypeScript definitions
- 🔁 **Retries** — Retries with backoff for requests, auto-reconnect for SSE
- 📦 **Lightweight** — ~7KB minified + gzipped

## Next Steps

Ready to get started? Check out the [Installation](/fetchquack/getting-started/installation) guide.
