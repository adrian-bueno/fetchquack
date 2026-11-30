#!/usr/bin/env bun

/**
 * Test runner for the shared fetchquack test suite (test/specs).
 *
 * The same specs run on every runtime:
 *   - node     → Vitest (Node.js project)
 *   - bun      → bun:test
 *   - deno     → deno test (@std/testing/bdd + @std/expect)
 *   - browser  → Vitest browser mode (Playwright: chromium, firefox, webkit)
 *
 * Each runtime gets its own mock server port so runs never interfere.
 * The suite consumes the built package: test/node_modules/fetchquack is a symlink to dist/.
 *
 * Usage:
 *   bun test/run-tests.ts                    # all runtimes
 *   bun test/run-tests.ts node deno          # selected runtimes
 *   TEST_BROWSERS=chromium bun test/run-tests.ts browser
 */

import { spawn, type Subprocess } from 'bun';
import * as fs from 'node:fs';
import * as path from 'node:path';

const TEST_DIR = import.meta.dir;
const ROOT_DIR = path.resolve(TEST_DIR, '..');
const DIST_DIR = path.join(ROOT_DIR, 'dist');
const VITEST = ['node', path.join(TEST_DIR, 'node_modules/vitest/vitest.mjs')];

interface RuntimeConfig {
  name: string;
  displayName: string;
  port: number;
  /** Executable that must exist for this runtime to run. */
  requires: string;
  /** Optional preparation step (e.g. installing browsers). */
  prepare?: string[];
  command: string[];
}

const RUNTIMES: Record<string, RuntimeConfig> = {
  node: {
    name: 'node',
    displayName: 'Node.js',
    port: 3001,
    requires: 'node',
    command: [...VITEST, 'run', '--project', 'node'],
  },
  deno: {
    name: 'deno',
    displayName: 'Deno',
    port: 3002,
    requires: 'deno',
    command: ['deno', 'test', '--allow-net', '--allow-env', '--allow-read', '--no-check'],
  },
  bun: {
    name: 'bun',
    displayName: 'Bun',
    port: 3003,
    requires: 'bun',
    command: ['bun', 'test', './specs'],
  },
  browser: {
    name: 'browser',
    displayName: 'Browser',
    port: 3004,
    requires: 'node',
    prepare: ['bun', 'x', 'playwright', 'install', ...(process.env.CI ? ['--with-deps'] : []), ...browserList()],
    command: [...VITEST, 'run', '--project', 'browser'],
  },
};

function browserList(): string[] {
  return (process.env.TEST_BROWSERS ?? 'chromium,firefox,webkit').split(',').map((b) => b.trim()).filter(Boolean);
}

// ---------------------------------------------------------------------------
// Logging
// ---------------------------------------------------------------------------

const colors = {
  reset: '\x1b[0m',
  bright: '\x1b[1m',
  green: '\x1b[32m',
  red: '\x1b[31m',
  yellow: '\x1b[33m',
  blue: '\x1b[34m',
  cyan: '\x1b[36m',
};

function log(message: string, color?: keyof typeof colors) {
  const colorCode = color ? colors[color] : '';
  console.log(`${colorCode}${message}${colors.reset}`);
}

function logHeader(message: string) {
  console.log('');
  log('='.repeat(60), 'cyan');
  log(message, 'bright');
  log('='.repeat(60), 'cyan');
  console.log('');
}

const logStep = (m: string) => log(`▶ ${m}`, 'blue');
const logSuccess = (m: string) => log(`✓ ${m}`, 'green');
const logError = (m: string) => log(`✗ ${m}`, 'red');
const logWarning = (m: string) => log(`⚠ ${m}`, 'yellow');

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

async function run(command: string[], options: { cwd?: string; env?: Record<string, string> } = {}): Promise<boolean> {
  const proc = spawn(command, {
    cwd: options.cwd ?? TEST_DIR,
    stdout: 'inherit',
    stderr: 'inherit',
    env: { ...process.env, FORCE_COLOR: '1', ...options.env },
  });
  await proc.exited;
  return proc.exitCode === 0;
}

function commandExists(command: string): boolean {
  return Bun.which(command) !== null;
}

/** Newest modification time of any file below `dir` (ignores node_modules). */
function newestMtime(dir: string): number {
  let newest = 0;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules') continue;
    const full = path.join(dir, entry.name);
    const mtime = entry.isDirectory() ? newestMtime(full) : fs.statSync(full).mtimeMs;
    if (mtime > newest) newest = mtime;
  }
  return newest;
}

/** Ensures dist/ exists and warns when sources are newer than the build. */
function checkDist(): boolean {
  const distPkg = path.join(DIST_DIR, 'package.json');
  if (!fs.existsSync(distPkg)) {
    logError('dist/ not found. Run `bun run build` first.');
    return false;
  }
  const builtAt = fs.statSync(distPkg).mtimeMs;
  const sourcesAt = Math.max(newestMtime(path.join(ROOT_DIR, 'src')), newestMtime(path.join(ROOT_DIR, 'ngx', 'src')));
  if (sourcesAt > builtAt) {
    logWarning('Sources changed after the last build — tests will run against a stale dist/. Run `bun run build`.');
  }
  return true;
}

/**
 * Installs the test dependencies and links node_modules/fetchquack → dist/.
 * A symlink (instead of a `file:` dependency) guarantees every run uses the current build;
 * package managers copy `file:` directories at install time, which silently tests stale code.
 */
async function setup(): Promise<boolean> {
  logStep('Installing test dependencies (bun install)...');
  if (!(await run(['bun', 'install']))) {
    logError('bun install failed');
    return false;
  }
  const link = path.join(TEST_DIR, 'node_modules', 'fetchquack');
  fs.rmSync(link, { recursive: true, force: true });
  fs.symlinkSync(path.relative(path.dirname(link), DIST_DIR), link, 'dir');
  logSuccess('Linked node_modules/fetchquack → dist/');
  return true;
}

async function startMockServer(port: number): Promise<Subprocess | null> {
  const serverScript = path.join(TEST_DIR, 'mock-server/server.ts');
  logStep(`Starting mock server on port ${port}...`);
  const server = spawn(['bun', serverScript, '--port', String(port)], { stdout: 'pipe', stderr: 'inherit' });

  // Wait until the server answers (max ~5s)
  for (let i = 0; i < 50; i++) {
    try {
      const response = await fetch(`http://localhost:${port}/json`);
      await response.body?.cancel();
      logSuccess(`Mock server started on http://localhost:${port}`);
      return server;
    } catch {
      await Bun.sleep(100);
    }
  }
  server.kill();
  logError(`Mock server failed to start on port ${port}`);
  return null;
}

async function stopMockServer(server: Subprocess | null) {
  if (!server) return;
  server.kill();
  await server.exited;
}

async function runRuntime(config: RuntimeConfig): Promise<boolean> {
  logHeader(`Testing ${config.displayName}`);

  if (config.prepare) {
    logStep(`Preparing: ${config.prepare.join(' ')}`);
    if (!(await run(config.prepare))) {
      logError('Preparation failed');
      return false;
    }
  }

  const server = await startMockServer(config.port);
  if (!server) return false;

  try {
    logStep(`Running: ${config.command.join(' ')}`);
    const ok = await run(config.command, { env: { MOCK_SERVER_URL: `http://localhost:${config.port}` } });
    ok ? logSuccess(`${config.displayName} tests passed`) : logError(`${config.displayName} tests failed`);
    return ok;
  } finally {
    await stopMockServer(server);
  }
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

async function main() {
  const args = process.argv.slice(2).map((a) => a.toLowerCase());
  const unknown = args.filter((a) => !RUNTIMES[a]);
  if (unknown.length) {
    logError(`Unknown runtime(s): ${unknown.join(', ')}. Available: ${Object.keys(RUNTIMES).join(', ')}`);
    process.exit(1);
  }
  const selected = args.length ? args.map((a) => RUNTIMES[a]) : Object.values(RUNTIMES);

  logHeader('fetchquack test runner');
  log(`Runtimes: ${selected.map((r) => r.displayName).join(', ')}`);

  if (!checkDist() || !(await setup())) process.exit(1);

  const results: Array<{ name: string; status: 'passed' | 'failed' | 'skipped' }> = [];
  for (const config of selected) {
    if (!commandExists(config.requires)) {
      logWarning(`${config.displayName}: '${config.requires}' not found, skipping`);
      results.push({ name: config.displayName, status: 'skipped' });
      continue;
    }
    const ok = await runRuntime(config);
    results.push({ name: config.displayName, status: ok ? 'passed' : 'failed' });
  }

  logHeader('Test Summary');
  for (const r of results) {
    if (r.status === 'passed') logSuccess(`${r.name}: PASSED`);
    else if (r.status === 'skipped') logWarning(`${r.name}: SKIPPED`);
    else logError(`${r.name}: FAILED`);
  }

  const failed = results.some((r) => r.status === 'failed');
  console.log('');
  failed ? logError('Some tests failed') : logSuccess('All tests passed! 🎉');
  process.exit(failed ? 1 : 0);
}

main().catch((error) => {
  logError(`Unexpected error: ${error}`);
  process.exit(1);
});
