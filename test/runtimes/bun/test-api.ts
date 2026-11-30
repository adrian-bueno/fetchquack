/**
 * Test API adapter for Bun (bun:test).
 */
export { describe, it, expect, beforeEach, afterEach } from 'bun:test';

/** Base URL of the mock server for this run. */
export const baseUrl: string = process.env.MOCK_SERVER_URL ?? 'http://localhost:3003';

/** Runtime executing the shared specs. */
export const runtime = 'bun' as const;
