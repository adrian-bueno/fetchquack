/**
 * A single query parameter value. `null` and `undefined` values are skipped.
 */
export type HttpQueryValue = string | number | boolean | null | undefined;

/**
 * Query parameters appended to the request URL.
 *
 * - Values are converted with `String()` and percent-encoded (`URLSearchParams`).
 * - `null` and `undefined` values are skipped.
 * - Arrays repeat the key: `{ tag: ['a', 'b'] }` → `tag=a&tag=b`.
 *
 * @example
 * ```typescript
 * const query: HttpQueryParams = { page: 2, q: 'duck & quack', tag: ['a', 'b'], draft: undefined };
 * // → ?page=2&q=duck+%26+quack&tag=a&tag=b
 * ```
 */
export type HttpQueryParams = Record<string, HttpQueryValue | readonly HttpQueryValue[]>;
