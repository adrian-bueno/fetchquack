/**
 * Returned by `fetchStream()` and `sse()` to stop them and to wait for them to end.
 *
 * @example
 * ```typescript
 * const stream = client.fetchStream({ method: 'GET', url: '/api/logs', decodeToString: true, onData: print });
 * stopButton.onclick = () => stream.close();
 * await stream.done; // completed, failed or closed
 * ```
 */
export interface HttpStreamHandle {
  /**
   * Stops the stream or SSE connection, like aborting the request's `signal`: silently (no `onError`, no `onComplete`)
   * and without reconnecting. Calling it again, or after the end, does nothing.
   */
  close(): void;

  /**
   * Resolves once the stream or connection has ended for good: after `onComplete`, after a final `onError`, or when closed or aborted.
   * It never rejects; errors are reported to `onError`.
   */
  readonly done: Promise<void>;
}
