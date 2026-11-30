import { HttpError, type HttpErrorDetails } from "./http-error";

/**
 * Thrown when a request is cancelled through its `signal`. `statusCode` is always `0`.
 *
 * It extends {@link HttpError}, so existing `instanceof HttpError` checks keep catching it.
 *
 * @example
 * ```typescript
 * try {
 *   await client.fetch({ method: 'GET', url: '/api/data', signal: controller.signal });
 * } catch (error) {
 *   if (error instanceof HttpAbortError) return; // cancelled by the user
 *   throw error;
 * }
 * ```
 */
export class HttpAbortError extends HttpError {

  /**
   * Creates a new HttpAbortError.
   *
   * @param message - Error description
   * @param error - The abort reason or the runtime's AbortError, set as `cause`
   * @param details - Request information
   */
  constructor(message: string, error?: Error, details?: HttpErrorDetails) {
    super(0, message, error, details);
    this.name = 'HttpAbortError';
  }

}
