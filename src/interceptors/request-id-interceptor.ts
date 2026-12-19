import type { HttpInterceptorContext, HttpInterceptorFn, HttpInterceptorNext } from '../common';
import { findHeaderName, setHeader } from '../common/headers';
import { isSameOrigin, matchesOrigin, type OriginMatcher } from './origin';

/**
 * Configuration for the request ID interceptor.
 */
export interface RequestIdInterceptorOptions {
  /** Header that carries the ID. Default: `'X-Request-Id'` */
  headerName?: string;

  /** Generates an ID. Default: a random UUID v4 */
  generateId?: (context: HttpInterceptorContext) => string;

  /**
   * Other origins that get the header, besides same-origin and relative URLs (a custom header makes browsers send a
   * CORS preflight, which a third-party API may reject). Exact origins (`'https://api.example.com'`) or RegExps tested
   * against the origin. On servers (Node.js, Bun, Deno) there is no page origin: list your services, or use `[/.*\/]` for every URL.
   */
  allowedOrigins?: OriginMatcher[];
}

/**
 * Creates an interceptor that adds a unique ID header (`X-Request-Id` by default) to each request, so a request can be
 * followed through server logs and traces.
 *
 * - A request that already has the header (any casing) keeps its value.
 * - The ID is also stored in `ctx.metadata.requestId` for the interceptors that run after this one.
 * - Each attempt of a retried `fetch()` and each SSE reconnection gets its own ID.
 * - Only same-origin and relative URLs get the header, plus the origins in `allowedOrigins`.
 *
 * @param options - Header name, ID generator and allowed origins
 * @returns Configured interceptor function
 *
 * @example
 * ```typescript
 * import { requestIdInterceptor } from 'fetchquack/interceptors/request-id';
 *
 * const client = new HttpClient({
 *   globalInterceptors: [requestIdInterceptor({ allowedOrigins: ['https://api.example.com'] })],
 * });
 * ```
 */
export function requestIdInterceptor(options?: RequestIdInterceptorOptions): HttpInterceptorFn {
  const headerName = options?.headerName ?? 'X-Request-Id';
  const generateId = options?.generateId ?? randomUuid;
  const allowedOrigins = options?.allowedOrigins ?? [];

  return async (context: HttpInterceptorContext, next: HttpInterceptorNext) => {
    if (!isSameOrigin(context.url) && !matchesOrigin(context.url, allowedOrigins)) return next(context);

    const existing = findHeaderName(context.headers, headerName);
    const id = existing ? context.headers[existing] : generateId(context);
    if (!existing) setHeader(context.headers, headerName, id);
    context.metadata = { ...context.metadata, requestId: id };
    return next(context);
  };
}

/**
 * A random UUID v4: `crypto.randomUUID()` where available (browsers only expose it in secure contexts),
 * otherwise built from `crypto.getRandomValues()`.
 * @internal
 */
function randomUuid(): string {
  const cryptoApi = (globalThis as { crypto?: Crypto }).crypto;
  if (typeof cryptoApi?.randomUUID === 'function') {
    try {
      return cryptoApi.randomUUID();
    } catch {
      // Not a secure context: fall through
    }
  }
  const bytes = new Uint8Array(16);
  if (typeof cryptoApi?.getRandomValues === 'function') cryptoApi.getRandomValues(bytes);
  else for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
  bytes[6] = (bytes[6] & 0x0f) | 0x40; // version 4
  bytes[8] = (bytes[8] & 0x3f) | 0x80; // RFC 4122 variant
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
