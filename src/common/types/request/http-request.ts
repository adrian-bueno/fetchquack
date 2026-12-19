import type { HttpProgressEvent } from './http-progress-event';
import type { HttpRequestBase } from './http-request-base';

/**
 * How `fetch()` reads the response body:
 * - `'json'`: parsed JSON (the default)
 * - `'text'`: the body as a string
 * - `'bytes'`: the body as a `Uint8Array` (like `Response.bytes()`)
 */
export type HttpResponseType = 'json' | 'text' | 'bytes';

/**
 * Configuration for standard HTTP requests.
 *
 * Used with `HttpClient.fetch()` for promise-based requests
 * that return the complete response body.
 *
 * @example
 * ```typescript
 * // JSON response (default)
 * const user = await client.fetch<User>({ method: 'GET', url: '/api/user/1' });
 *
 * // Binary response (images, files)
 * const imageData = await client.fetch({ method: 'GET', url: '/api/image.png', responseType: 'bytes' });
 *
 * // With progress tracking
 * await client.fetch({
 *   method: 'POST',
 *   url: '/api/upload',
 *   body: largePayload,
 *   onUploadProgress: (p) => console.log(`Upload: ${p.percentage}%`),
 *   onDownloadProgress: (p) => console.log(`Download: ${p.percentage}%`)
 * });
 * ```
 */
export interface HttpRequest extends HttpRequestBase {
  /**
   * How the response body is read: `'json'` (default), `'text'` or `'bytes'` (`Uint8Array`).
   * Takes precedence over the deprecated `parseJson` / `decodeToString` flags.
   *
   * @example
   * ```typescript
   * const html = await client.fetch({ method: 'GET', url: '/page.html', responseType: 'text' });
   * const image = await client.fetch({ method: 'GET', url: '/logo.png', responseType: 'bytes' });
   * ```
   */
  responseType?: HttpResponseType;

  /**
   * Parse response as JSON. Default: true
   *
   * @deprecated Use `responseType: 'text'` instead of `parseJson: false`. Removed from `fetch()` in 2.0.
   */
  parseJson?: boolean;

  /**
   * Decode response to string vs binary.
   * - `true` (default): Return string (or parsed JSON if parseJson is true)
   * - `false`: Return Uint8Array for binary data (images, PDFs, etc.)
   *
   * @deprecated Use `responseType: 'bytes'` instead of `decodeToString: false`. Removed from `fetch()` in 2.0.
   */
  decodeToString?: boolean;

  /**
   * What `fetch()` returns for an empty 2xx body (e.g. `204 No Content`) when parsing JSON (`responseType: 'json'`):
   * - `'error'` (default in 1.x): rejects with `HttpJsonParseError`, as `JSON.parse('')` fails
   * - `'undefined'`: resolves `undefined`
   *
   * The default becomes `'undefined'` in 2.0.
   *
   * @example
   * ```typescript
   * await client.fetch({ method: 'DELETE', url: '/api/items/1', emptyBody: 'undefined' }); // undefined on 204
   * ```
   */
  emptyBody?: 'error' | 'undefined';

  /** Upload progress callback (browser: XMLHttpRequest, server: limited support) */
  onUploadProgress?: (progress: HttpProgressEvent) => void;

  /** Download progress callback */
  onDownloadProgress?: (progress: HttpProgressEvent) => void;
}
