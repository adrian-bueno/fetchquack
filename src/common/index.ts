export * from './types';
export * from './http-client';
/**
 * Aliases of `HttpClient` / `HttpClientOptions`, for code that also uses Angular's `HttpClient`
 * (or another class with that name): `new FetchquackClient({ baseUrl: '/api' })`.
 */
export { HttpClient as FetchquackClient, type HttpClientOptions as FetchquackClientOptions } from './http-client';

// Low-level building blocks (HttpClient is a thin facade over these)
export { fetchHttp, type FetchHttpOptions } from './fetch-http';
export { fetchHttpStream, type FetchHttpStreamOptions } from './fetch-http-stream';
export { fetchSse, type FetchSseOptions } from './fetch-sse';
export { SseParser, type SseParserOptions, DEFAULT_MAX_EVENT_SIZE } from './sse-parser';
export { RetryPolicy, RETRY_DEFAULTS } from './retry-policy';
export { FETCH_RETRY_DEFAULTS } from './fetch-retry';
