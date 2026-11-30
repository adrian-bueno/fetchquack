/**
 * Test API adapter for Deno (@std/testing/bdd + @std/expect).
 */
import { describe, it as bddIt, beforeEach, afterEach } from '@std/testing/bdd';

export { expect } from '@std/expect';
export { describe, beforeEach, afterEach };

/**
 * `it(name, fn, timeout?)` with the same signature as Vitest/bun:test.
 * Deno has no per-test timeout, so the third argument is accepted and ignored.
 */
export function it(name: string, fn: () => void | Promise<void>, _timeout?: number): void {
  bddIt(name, fn);
}

/** Base URL of the mock server for this run. */
export const baseUrl: string = Deno.env.get('MOCK_SERVER_URL') ?? 'http://localhost:3002';

/** Runtime executing the shared specs. */
export const runtime = 'deno' as const;
