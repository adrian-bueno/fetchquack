/**
 * Waits until `condition()` is true, polling every `interval` ms, instead of sleeping a fixed time.
 * Resolves as soon as the condition holds; rejects after `timeout` ms. Use it for asynchronous callbacks
 * (SSE events, reconnects) so tests don't depend on how fast the runtime or browser is.
 */
export async function waitFor(condition: () => boolean, { timeout = 5000, interval = 10 } = {}): Promise<void> {
  const deadline = Date.now() + timeout;
  while (!condition()) {
    if (Date.now() > deadline) throw new Error(`waitFor: condition not met within ${timeout}ms`);
    await new Promise((resolve) => setTimeout(resolve, interval));
  }
}
