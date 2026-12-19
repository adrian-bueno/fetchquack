/**
 * What `fetch()` resolves with `observe: 'response'`: the body read as `responseType`, plus the response status and headers.
 *
 * @typeParam T - Type of `data` (parsed JSON by default)
 *
 * @example
 * ```typescript
 * const { data, status, headers } = await client.fetch<User[]>({ method: 'GET', url: '/api/users', observe: 'response' });
 * const total = Number(headers.get('X-Total-Count'));
 * ```
 */
export interface HttpResponse<T = any> {
  /** The response body, read as `responseType` (parsed JSON by default) */
  data: T;
  /** HTTP status code (always 2xx: other statuses reject with `HttpError`) */
  status: number;
  /** HTTP status text (may be empty, e.g. over HTTP/2) */
  statusText: string;
  /** Response headers */
  headers: Headers;
  /** Final URL of the response (after redirects, when the runtime reports it), or the requested URL */
  url: string;
}
