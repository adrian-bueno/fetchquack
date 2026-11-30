/**
 * Configuration for automatic retry with exponential backoff.
 *
 * Used by SSE connections to handle disconnections gracefully.
 *
 * **Algorithm:**
 * ```
 * interval = min(initialInterval * (backoffMultiplier ^ retryCount), maxInterval)
 * actualDelay = interval + interval × jitterRatio × random()   // jitterRatio set
 * actualDelay = interval + jitter × random()                   // otherwise (deprecated fixed jitter)
 * ```
 *
 * **Default behavior (3s → 6s → 12s → 24s → 30s max):**
 * - Starts at 3 seconds
 * - Doubles each retry
 * - Caps at 30 seconds
 * - Adds 0-1s random jitter
 * - Retries indefinitely
 *
 * @example
 * ```typescript
 * // Aggressive retry for critical connections
 * const policy: RetryPolicyConfig = {
 *   maxRetries: 0,        // unlimited
 *   initialInterval: 500, // start at 500ms
 *   maxInterval: 5000,    // cap at 5s
 *   backoffMultiplier: 1.5,
 *   jitterRatio: 0.5      // up to +50% of each delay
 * };
 *
 * // Conservative retry with limit
 * const policy: RetryPolicyConfig = {
 *   maxRetries: 5,
 *   initialInterval: 5000,
 *   maxInterval: 60000,
 *   backoffMultiplier: 2,
 *   jitterRatio: 0.3
 * };
 * ```
 */
export interface RetryPolicyConfig {
  /**
   * Maximum retry attempts. 0 = unlimited.
   * @default 0
   */
  maxRetries?: number;

  /**
   * Initial delay before first retry (milliseconds).
   * @default 3000
   */
  initialInterval?: number;

  /**
   * Maximum delay between retries (milliseconds).
   * Prevents exponential growth from causing excessive waits.
   * @default 30000
   */
  maxInterval?: number;

  /**
   * Multiplier for exponential backoff.
   * Set to 1 for constant interval (no exponential growth).
   * @default 2
   */
  backoffMultiplier?: number;

  /**
   * Random jitter range (milliseconds) to prevent thundering herd.
   * Actual jitter is random value between 0 and this value. Ignored when `jitterRatio` is set.
   * @default 1000
   * @deprecated A fixed range barely spreads long delays. Use `jitterRatio` instead.
   * `jitter` will be removed in 2.0, where the default becomes `jitterRatio: 0.5`.
   */
  jitter?: number;

  /**
   * Proportional jitter (0–1): each delay gets a random extra of up to `delay × jitterRatio`,
   * so the spread grows with the backoff. Takes precedence over `jitter`. `0` disables jitter.
   *
   * With `0.5`: a 3 s delay becomes 3–4.5 s, and a 30 s delay 30–45 s.
   *
   * @default undefined (the fixed 1000 ms `jitter` is used in 1.x)
   *
   * @example
   * ```typescript
   * client.sse({ method: 'GET', url: '/events', autoReconnect: true, retryPolicy: { jitterRatio: 0.5 } });
   * ```
   */
  jitterRatio?: number;
}
