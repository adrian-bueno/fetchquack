/**
 * Native `fetch` options passed through unchanged (see `RequestInit` on MDN).
 *
 * In browsers, requests with progress callbacks use `XMLHttpRequest`, which only supports
 * `credentials` (`'include'` → `withCredentials`); the other options are ignored there.
 * Server runtimes may ignore options that only make sense in browsers (`mode`, `cache`, `referrer`...).
 *
 * @example
 * ```typescript
 * await client.fetch({ method: 'GET', url: 'https://api.example/me', credentials: 'include' });
 * await client.fetch({ method: 'POST', url: '/analytics', body: event, keepalive: true });
 * ```
 */
export interface HttpFetchOptions {
  /** Whether to send cookies and HTTP auth: `'omit'`, `'same-origin'` (default) or `'include'` */
  credentials?: RequestCredentials;
  /** Request mode: `'cors'`, `'no-cors'`, `'same-origin'`... */
  mode?: RequestMode;
  /** HTTP cache mode: `'default'`, `'no-store'`, `'reload'`, `'no-cache'`, `'force-cache'`, `'only-if-cached'` */
  cache?: RequestCache;
  /** Redirect handling: `'follow'` (default), `'error'` or `'manual'` */
  redirect?: RequestRedirect;
  /** Let the request outlive the page (e.g. analytics on unload). Browsers limit the body to 64 KiB */
  keepalive?: boolean;
  /** Fetch priority hint: `'high'`, `'low'` or `'auto'` */
  priority?: 'high' | 'low' | 'auto';
  /** Referrer URL, `''` for none */
  referrer?: string;
  /** Referrer policy, e.g. `'no-referrer'` */
  referrerPolicy?: ReferrerPolicy;
  /** Subresource integrity hash of the expected response */
  integrity?: string;
}

