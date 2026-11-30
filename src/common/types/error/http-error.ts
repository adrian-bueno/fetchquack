/**
 * Extra information attached to an {@link HttpError}.
 */
export interface HttpErrorDetails {
  /** URL of the request (after interceptors) */
  url?: string;
  /** HTTP method of the request (uppercased) */
  method?: string;
  /** HTTP status text of the response, when there was one */
  statusText?: string;
  /** Response headers, when there was a response */
  headers?: Headers;
  /** Response body as text, truncated to 500 characters (`fetch()` only) */
  responseBody?: string;
}

/**
 * Error class for HTTP-related failures.
 *
 * This error is thrown for:
 * - HTTP status errors (4xx, 5xx responses)
 * - Network failures
 * - Stream read errors
 * - Request aborts ({@link HttpAbortError}) and timeouts ({@link HttpTimeoutError})
 *
 * The `statusCode` indicates the type of error:
 * - `0` - Non-HTTP error (network failure, abort, timeout, parse error)
 * - `4xx` - Client error
 * - `5xx` - Server error
 *
 * The underlying error, if any, is available as the standard `cause`.
 *
 * @example
 * ```typescript
 * try {
 *   await client.fetch({ method: 'GET', url: '/api/data' });
 * } catch (error) {
 *   if (error instanceof HttpError) {
 *     if (error.statusCode === 401) {
 *       // Handle unauthorized
 *     } else if (error.statusCode === 0) {
 *       // Network error or other non-HTTP error
 *       console.error('Network error:', error.message, error.cause);
 *     }
 *     console.error(error.method, error.url, error.responseBody);
 *   }
 * }
 * ```
 */
export class HttpError extends Error {

  /** HTTP status code (0 for non-HTTP errors) */
  readonly statusCode: number;

  /**
   * Original error that caused this error.
   * @deprecated Use the standard `cause` property instead. `error` will be removed in 2.0.
   */
  readonly error?: Error;

  /** URL of the request (after interceptors) */
  readonly url?: string;

  /** HTTP method of the request (uppercased) */
  readonly method?: string;

  /** HTTP status text of the response, when there was one */
  readonly statusText?: string;

  /** Response headers, when there was a response */
  readonly headers?: Headers;

  /** Response body as text, truncated to 500 characters (only for `fetch()` status errors) */
  readonly responseBody?: string;

  /**
   * Creates a new HttpError.
   *
   * @param statusCode - HTTP status code (0 for non-HTTP errors)
   * @param message - Human-readable error description
   * @param error - Original error that caused this error, set as `cause`
   * @param details - Request and response information
   */
  constructor(
    statusCode: number,
    message: string,
    error?: Error | undefined,
    details: HttpErrorDetails = {}
  ) {
    super(message, error !== undefined ? { cause: error } : undefined);
    this.name = 'HttpError';
    this.statusCode = statusCode;
    this.error = error;
    this.url = details.url;
    this.method = details.method;
    this.statusText = details.statusText;
    this.headers = details.headers;
    this.responseBody = details.responseBody;
  }

}
