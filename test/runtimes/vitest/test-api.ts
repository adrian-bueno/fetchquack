/**
 * Test API adapter for Vitest (Node.js project and browser-mode projects).
 * `__MOCK_SERVER_URL__` is injected by test/vitest.config.ts.
 */
export { describe, it, expect, beforeEach, afterEach } from 'vitest';

declare const __MOCK_SERVER_URL__: string;

/** Base URL of the mock server for this run. */
export const baseUrl: string = __MOCK_SERVER_URL__;

/** Runtime executing the shared specs. */
export const runtime: 'node' | 'browser' = typeof window === 'undefined' ? 'node' : 'browser';
