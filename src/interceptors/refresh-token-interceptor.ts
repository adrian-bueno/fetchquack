import type { HttpInterceptorContext, HttpInterceptorFn, HttpInterceptorNext, HttpInterceptorResponse } from '../common';
import { isSameOrigin, matchesOrigin, type OriginMatcher } from './origin';

/**
 * Configuration for the refresh token interceptor.
 */
export interface RefreshTokenInterceptorOptions {
  /**
   * Refreshes the credentials, e.g. calls your refresh endpoint and stores the new token where your `authInterceptor`'s
   * `getToken` reads it. Concurrent requests that need a refresh share one call. If it rejects, the original response
   * (the 401) is returned.
   *
   * Make the refresh request with a client that doesn't use this interceptor (or exclude its URL in `shouldRefresh`):
   * a refresh request that waits for itself would never finish.
   */
  refresh: () => Promise<unknown>;

  /** Which responses need a refresh. Default: status 401 */
  shouldRefresh?: (response: HttpInterceptorResponse, context: HttpInterceptorContext) => boolean;

  /**
   * Other origins whose responses can trigger a refresh, besides same-origin and relative URLs (a 401 from a
   * third-party API says nothing about your session). Exact origins (`'https://api.example.com'`) or RegExps tested
   * against the origin. On servers (Node.js, Bun, Deno) there is no page origin: list your API.
   */
  allowedOrigins?: OriginMatcher[];
}

/**
 * Creates an interceptor that refreshes expired credentials and retries the request.
 *
 * When a response needs a refresh (a 401 by default), it calls `refresh()` once, shared by all the requests that
 * are waiting for it, then sends the request again. Each request is retried at most once: if the retry fails too,
 * that response is returned. A request that was sent before a refresh finished is just retried, without refreshing again.
 *
 * Put it **before** `authInterceptor` in the chain, so the retry goes through `authInterceptor` again and gets the new token.
 * It works for `fetch()`, `fetchStream()` and `sse()` (each SSE connection attempt). Requests with a `ReadableStream`
 * body are not retried, since the body can't be sent twice.
 *
 * @param options - The refresh function, which responses need it, and the allowed origins
 * @returns Configured interceptor function
 *
 * @example
 * ```typescript
 * import { authInterceptor } from 'fetchquack/interceptors/auth';
 * import { refreshTokenInterceptor } from 'fetchquack/interceptors/refresh-token';
 *
 * const authClient = new HttpClient(); // no refresh interceptor for the refresh call itself
 *
 * const client = new HttpClient({
 *   globalInterceptors: [
 *     refreshTokenInterceptor({
 *       refresh: async () => {
 *         const { accessToken } = await authClient.fetch({ method: 'POST', url: '/api/auth/refresh', credentials: 'include' });
 *         tokenStore.set(accessToken);
 *       },
 *     }),
 *     authInterceptor({ getToken: () => tokenStore.get() }),
 *   ],
 * });
 * ```
 */
export function refreshTokenInterceptor(options: RefreshTokenInterceptorOptions): HttpInterceptorFn {
  const shouldRefresh = options.shouldRefresh ?? ((response: HttpInterceptorResponse) => response.status === 401);
  const allowedOrigins = options.allowedOrigins ?? [];
  // The refresh in progress, shared by every request that needs it
  let pending: Promise<unknown> | null = null;
  // Number of refreshes that have finished successfully
  let generation = 0;

  const refreshOnce = (): Promise<unknown> => {
    pending ??= Promise.resolve()
      .then(() => options.refresh())
      .then(() => {
        generation++;
      })
      .finally(() => {
        pending = null;
      });
    return pending;
  };

  return async (context: HttpInterceptorContext, next: HttpInterceptorNext) => {
    if (!isSameOrigin(context.url) && !matchesOrigin(context.url, allowedOrigins)) return next(context);
    if (typeof ReadableStream !== 'undefined' && context.body instanceof ReadableStream) return next(context);

    // The headers before the next interceptors add their own (the retry gets fresh ones from them)
    const headers = { ...context.headers };
    const sentAfter = generation;
    const response = await next(context);
    if (!shouldRefresh(response, context)) return response;

    // A refresh finished after this request was sent: its credentials may already be valid, retry without refreshing again
    if (generation === sentAfter) {
      try {
        await refreshOnce();
      } catch {
        return response;
      }
    }

    // Release the failed response before sending the request again
    await response.response.body?.cancel().catch(() => {});
    return next({ ...context, headers });
  };
}
