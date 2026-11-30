/**
 * Unit tests for RetryPolicy (src/common/retry-policy.ts).
 * Math.random is stubbed so jitter is deterministic.
 */
import { describe, it, expect, afterEach } from '#test-api';
import { RetryPolicy, RETRY_DEFAULTS } from '../../../src/common/retry-policy';

const originalRandom = Math.random;

function stubRandom(value: number) {
  Math.random = () => value;
}

describe('RetryPolicy', () => {
  afterEach(() => {
    Math.random = originalRandom;
  });

  it('uses the documented defaults', () => {
    stubRandom(0);
    const policy = new RetryPolicy();
    expect(policy.shouldRetry()).toBe(true);
    expect(policy.getNextInterval()).toBe(RETRY_DEFAULTS.INITIAL_INTERVAL);
    expect(policy.getNextInterval()).toBe(RETRY_DEFAULTS.INITIAL_INTERVAL * RETRY_DEFAULTS.BACKOFF_MULTIPLIER);
  });

  it('applies exponential backoff capped at maxInterval', () => {
    const policy = new RetryPolicy({ initialInterval: 100, backoffMultiplier: 2, maxInterval: 500, jitter: 0 });
    const intervals = Array.from({ length: 6 }, () => policy.getNextInterval());
    expect(intervals).toEqual([100, 200, 400, 500, 500, 500]);
  });

  it('adds jitter in [0, jitter)', () => {
    const policy = new RetryPolicy({ initialInterval: 100, jitter: 50 });
    stubRandom(0);
    expect(policy.getNextInterval()).toBe(100);
    policy.reset();
    stubRandom(0.5);
    expect(policy.getNextInterval()).toBe(125);
    policy.reset();
    stubRandom(0.999);
    expect(policy.getNextInterval()).toBeCloseTo(149.95, 5);
  });

  it('produces different delays for different random values (jitter spreads clients)', () => {
    const delays = [0.1, 0.4, 0.9].map((r) => {
      stubRandom(r);
      return new RetryPolicy({ initialInterval: 100, jitter: 100 }).getNextInterval();
    });
    expect(new Set(delays).size).toBe(3);
  });

  it('does not add jitter when jitter is 0', () => {
    stubRandom(0.7);
    expect(new RetryPolicy({ initialInterval: 100, jitter: 0 }).getNextInterval()).toBe(100);
  });

  it('stops retrying after maxRetries', () => {
    const policy = new RetryPolicy({ maxRetries: 2, jitter: 0 });
    expect(policy.shouldRetry()).toBe(true);
    policy.getNextInterval();
    expect(policy.shouldRetry()).toBe(true);
    policy.getNextInterval();
    expect(policy.shouldRetry()).toBe(false);
    expect(policy.getRetryCount()).toBe(2);
  });

  it('retries without limit when maxRetries is 0', () => {
    const policy = new RetryPolicy({ maxRetries: 0, jitter: 0 });
    for (let i = 0; i < 100; i++) policy.getNextInterval();
    expect(policy.shouldRetry()).toBe(true);
  });

  it('reset() restores the retry count and interval', () => {
    const policy = new RetryPolicy({ initialInterval: 100, jitter: 0 });
    policy.getNextInterval();
    policy.getNextInterval();
    policy.reset();
    expect(policy.getRetryCount()).toBe(0);
    expect(policy.getNextInterval()).toBe(100);
  });

  it('setCustomInterval() sets the next interval, capped at maxInterval', () => {
    const policy = new RetryPolicy({ initialInterval: 100, maxInterval: 1000, jitter: 0 });
    policy.setCustomInterval(700);
    expect(policy.getNextInterval()).toBe(700);

    const capped = new RetryPolicy({ initialInterval: 100, maxInterval: 1000, jitter: 0 });
    capped.setCustomInterval(5000);
    expect(capped.getNextInterval()).toBe(1000);
  });

  it('keeps the server-provided interval after reset() (SSE reconnection time persists)', () => {
    const policy = new RetryPolicy({ initialInterval: 100, maxInterval: 10_000, backoffMultiplier: 2, jitter: 0 });
    policy.setCustomInterval(700);
    expect(policy.getNextInterval()).toBe(700);
    expect(policy.getNextInterval()).toBe(1400);

    // A successful reconnection resets the backoff, but not the server's retry value
    policy.reset();
    expect(policy.getNextInterval()).toBe(700);
  });

  describe('jitterRatio (proportional jitter)', () => {
    it('adds delay × jitterRatio × random() to every delay', () => {
      stubRandom(0.5);
      const policy = new RetryPolicy({ initialInterval: 3000, backoffMultiplier: 2, maxInterval: 30000, jitterRatio: 0.5 });
      // 3000 + 3000 × 0.5 × 0.5, then 6000 + 6000 × 0.5 × 0.5
      expect(policy.getNextInterval()).toBe(3750);
      expect(policy.getNextInterval()).toBe(7500);
    });

    it('spreads a delay over [delay, delay × (1 + jitterRatio))', () => {
      stubRandom(0);
      expect(new RetryPolicy({ initialInterval: 1000, jitterRatio: 0.5 }).getNextInterval()).toBe(1000);
      stubRandom(0.999999);
      expect(new RetryPolicy({ initialInterval: 1000, jitterRatio: 0.5 }).getNextInterval()).toBeLessThan(1500);
    });

    it('takes precedence over the fixed jitter', () => {
      stubRandom(0.5);
      expect(new RetryPolicy({ initialInterval: 1000, jitter: 5000, jitterRatio: 0.2 }).getNextInterval()).toBe(1100);
      expect(new RetryPolicy({ initialInterval: 1000, jitter: 5000, jitterRatio: 0 }).getNextInterval()).toBe(1000);
    });

    it('applies to a server-provided retry interval', () => {
      stubRandom(0.5);
      const policy = new RetryPolicy({ initialInterval: 1000, jitterRatio: 1 });
      policy.setCustomInterval(200);
      expect(policy.getNextInterval()).toBe(300);
    });

    it('clamps jitterRatio to [0, 1]', () => {
      stubRandom(0.5);
      expect(new RetryPolicy({ initialInterval: 1000, jitterRatio: 3 }).getNextInterval()).toBe(1500);
      expect(new RetryPolicy({ initialInterval: 1000, jitterRatio: -1 }).getNextInterval()).toBe(1000);
    });
  });
});
