/** What the "#msw" adapters expose to the specs (each adapter also re-exports `http`, `HttpResponse`, `delay`, `sse` from its MSW copy). */
export interface MswSetup {
  /** Adds request handlers (newest first), like `server.use()` / `worker.use()`. */
  use(...handlers: any[]): void;
  /** Stops intercepting requests. */
  stop(): Promise<void>;
}
