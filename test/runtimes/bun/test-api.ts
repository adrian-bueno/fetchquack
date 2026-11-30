/**
 * Test API adapter for Bun (bun:test).
 *
 * Bun < 1.3 doesn't expose the hooks (`beforeEach`, `afterEach`) as named exports of `bun:test` when it's
 * imported from a module that isn't the test file itself (`export 'beforeEach' not found in 'bun:test'`).
 * A namespace import never fails to link; the hooks fall back to the globals `bun test` always injects.
 */
import * as bunTest from 'bun:test';

const api = bunTest as Partial<typeof bunTest>;
const globals = globalThis as unknown as Partial<typeof bunTest>;

export const describe = (api.describe ?? globals.describe)!;
export const it = (api.it ?? globals.it)!;
export const expect = (api.expect ?? globals.expect)!;
export const beforeEach = (api.beforeEach ?? globals.beforeEach)!;
export const afterEach = (api.afterEach ?? globals.afterEach)!;

/** Base URL of the mock server for this run. */
export const baseUrl: string = process.env.MOCK_SERVER_URL ?? 'http://localhost:3003';

/** Runtime executing the shared specs. */
export const runtime = 'bun' as const;
