/**
 * Request headers, in any of the forms native `fetch` accepts (`HeadersInit`):
 * a plain object, a `Headers` instance or a list of `[name, value]` pairs.
 *
 * Interceptors always see them as a plain object (`ctx.headers`). Names keep their casing,
 * except from a `Headers` instance (which stores them in lowercase); repeated names in a list are joined with `, `.
 *
 * @example
 * ```typescript
 * await client.fetch({ method: 'GET', url: '/api/user', headers: { Accept: 'application/json' } });
 * await client.fetch({ method: 'GET', url: '/api/user', headers: new Headers({ Accept: 'application/json' }) });
 * await client.fetch({ method: 'GET', url: '/api/user', headers: [['Accept', 'application/json']] });
 * ```
 */
export type HttpHeadersInit = Headers | Record<string, string> | ReadonlyArray<readonly [string, string]>;
