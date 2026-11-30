import { HttpError, type HttpErrorDetails } from "./http-error";

/**
 * Thrown (or passed to `onError`) when a request exceeds its `timeout`. `statusCode` is always `0`.
 *
 * It extends {@link HttpError}, so existing `instanceof HttpError` checks keep catching it.
 *
 * @example
 * ```typescript
 * try {
 *   await client.fetch({ method: 'GET', url: '/api/report', timeout: 5000 });
 * } catch (error) {
 *   if (error instanceof HttpTimeoutError) showRetryButton();
 * }
 * ```
 */
export class HttpTimeoutError extends HttpError {

  /**
   * Creates a new HttpTimeoutError.
   *
   * @param message - Error description
   * @param error - The runtime's abort/timeout error, set as `cause`
   * @param details - Request information
   */
  constructor(message: string, error?: Error, details?: HttpErrorDetails) {
    super(0, message, error, details);
    this.name = 'HttpTimeoutError';
  }

}
