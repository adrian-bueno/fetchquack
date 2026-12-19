#!/usr/bin/env bun

/**
 * Test runner for the shared fetchquack test suite (test/specs).
 *
 * The same specs run on every runtime:
 *   - node     → Vitest (Node.js project)
 *   - bun      → bun:test
 *   - deno     → deno test (@std/testing/bdd + @std/expect)
 *   - browser  → Vitest browser mode (Playwright: chromium, firefox, webkit)
 *   - types    → type-checks a consumer of dist/*.d.ts with several TypeScript versions
 *                (TS_VERSIONS=5.5.4,7.0.2 to limit; bundler and NodeNext resolution, plus node10 on 5.x)
 *   - coverage → the Node.js suite against src/ with v8 coverage (fails under 90% lines in src/common)
 *   - package  → checks the packed tarball: publint, attw, and ESM/CJS/bundled smoke tests on Node.js, Bun and Deno
 *   - angular  → one app per Angular major (test/angular/vNN) built from the shared source in
 *                test/angular/app, checked by the shared Playwright suite in test/angular/e2e
 *
 * Each runtime gets its own mock server port so runs never interfere.
 * The suite consumes the built package: test/node_modules/fetchquack is a symlink to dist/.
 *
 * Usage:
 *   bun test/run-tests.ts                    # all runtimes
 *   bun test/run-tests.ts node deno          # selected runtimes
 *   TEST_BROWSERS=chromium bun test/run-tests.ts browser
 *   ANGULAR_VERSIONS=19,22 bun test/run-tests.ts angular
 */

import { spawn, type Subprocess } from 'bun';
import * as fs from 'node:fs';
import * as path from 'node:path';

const TEST_DIR = import.meta.dir;
const ROOT_DIR = path.resolve(TEST_DIR, '..');
const DIST_DIR = path.join(ROOT_DIR, 'dist');
const VITEST = ['node', path.join(TEST_DIR, 'node_modules/vitest/vitest.mjs')];
const PLAYWRIGHT = ['node', path.join(TEST_DIR, 'node_modules/@playwright/test/cli.js')];
const ANGULAR_DIR = path.join(TEST_DIR, 'angular');
const ANGULAR_WORK_DIR = path.join(ANGULAR_DIR, '.work');

interface RuntimeConfig {
  name: string;
  displayName: string;
  port: number;
  /** Executable that must exist for this runtime to run. */
  requires: string;
  /** Optional preparation step (e.g. installing browsers). */
  prepare?: string[];
  /** Test command, run with MOCK_SERVER_URL set. */
  command?: string[];
  /** Custom runner used instead of `command` (receives the mock server URL). */
  runWith?: (mockServerUrl: string) => Promise<boolean>;
}

/**
 * On CI, a branded channel (TEST_BROWSER_CHANNEL=chrome|msedge) is (re)installed at its current stable version,
 * instead of relying on whatever version the runner image ships. `--force` is needed when it's already installed.
 * Locally, the installed branded browser is used as-is (installing it needs root).
 */
const browserChannel = process.env.TEST_BROWSER_CHANNEL || '';
const installBrowsers = [
  'bun',
  'x',
  'playwright',
  'install',
  ...(process.env.CI ? ['--with-deps'] : []),
  ...browserList(),
  ...(process.env.CI && browserChannel ? ['--force', browserChannel] : []),
];

/** The installed Deno version (e.g. "2.0.6"), or "" when Deno is not installed. */
function installedDenoVersion(): string {
  try {
    const result = Bun.spawnSync(['deno', '--version'], { stdout: 'pipe', stderr: 'ignore' });
    return result.stdout.toString().match(/deno (\d+\.\d+\.\d+)/)?.[1] ?? '';
  } catch {
    return '';
  }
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
    // TEST_DENO_NO_LOCK=1 skips test/deno.lock for Deno versions that can't read its format (e.g. Deno 2.0).
    // The @std versions are pinned exactly in test/deno.json, so the resolution stays the same.
    command: [
      'deno',
      'test',
      '--allow-net',
      '--allow-env',
      '--allow-read',
      '--no-check',
      ...(process.env.TEST_DENO_NO_LOCK ? ['--no-lock'] : []),
      // MSW's Node.js interceptors import internal Node modules (_http_common) that Deno 2.0 can't resolve
      ...(installedDenoVersion().startsWith('2.0.') ? ['--ignore=specs/msw.test.ts'] : []),
    ],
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
    prepare: installBrowsers,
    command: [...VITEST, 'run', '--project', 'browser'],
  },
  coverage: {
    name: 'coverage',
    displayName: 'Coverage (Node.js, src/)',
    port: 3006,
    requires: 'node',
    runWith: (mockServerUrl) =>
      run([...VITEST, 'run', '--project', 'node', '--coverage'], { env: { MOCK_SERVER_URL: mockServerUrl, TEST_COVERAGE: '1' } }),
  },
  types: {
    name: 'types',
    displayName: 'TypeScript consumers',
    port: 0, // no mock server needed
    requires: 'bun',
    runWith: runTypeChecks,
  },
  package: {
    name: 'package',
    displayName: 'Package',
    port: 0, // no mock server needed
    requires: 'npm',
    runWith: runPackageChecks,
  },
  compile: {
    name: 'compile',
    displayName: 'Bun native compilation',
    port: 0, // the program starts its own server
    requires: 'bun',
    runWith: runCompileChecks,
  },
  angular: {
    name: 'angular',
    displayName: 'Angular',
    port: 3005,
    requires: 'node',
    prepare: installBrowsers,
    runWith: runAngularApps,
  },
};

function browserList(): string[] {
  return (process.env.TEST_BROWSERS ?? 'chromium,firefox,webkit')
    .split(',')
    .map((b) => b.trim())
    .filter(Boolean);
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

/** Points `link` at dist/ (a junction on Windows, which needs no special privileges). */
function linkDist(link: string) {
  fs.rmSync(link, { recursive: true, force: true });
  if (process.platform === 'win32') fs.symlinkSync(DIST_DIR, link, 'junction');
  else fs.symlinkSync(path.relative(path.dirname(link), DIST_DIR), link, 'dir');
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
  // TEST_SKIP_INSTALL=1: dependencies were already installed (e.g. CI installs them with the latest Bun,
  // then runs the suite on an older Bun that can't read the current bun.lock format).
  if (process.env.TEST_SKIP_INSTALL) {
    logStep('Skipping test dependency install (TEST_SKIP_INSTALL)');
  } else {
    logStep('Installing test dependencies (bun install)...');
    if (!(await run(['bun', 'install', ...(process.env.CI ? ['--frozen-lockfile'] : [])]))) {
      logError('bun install failed');
      return false;
    }
  }
  linkDist(path.join(TEST_DIR, 'node_modules', 'fetchquack'));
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

  // TEST_SKIP_BROWSER_INSTALL=1: the browsers are already installed (e.g. baked into the Docker image).
  if (config.prepare && !process.env.TEST_SKIP_BROWSER_INSTALL) {
    logStep(`Preparing: ${config.prepare.join(' ')}`);
    if (!(await run(config.prepare))) {
      logError('Preparation failed');
      return false;
    }
  }

  const server = config.port ? await startMockServer(config.port) : null;
  if (config.port && !server) return false;

  try {
    const mockServerUrl = `http://localhost:${config.port}`;
    let ok: boolean;
    if (config.runWith) {
      ok = await config.runWith(mockServerUrl);
    } else {
      logStep(`Running: ${config.command!.join(' ')}`);
      ok = await run(config.command!, { env: { MOCK_SERVER_URL: mockServerUrl } });
    }
    ok ? logSuccess(`${config.displayName} tests passed`) : logError(`${config.displayName} tests failed`);
    return ok;
  } finally {
    await stopMockServer(server);
  }
}

// ---------------------------------------------------------------------------
// TypeScript consumers
// ---------------------------------------------------------------------------

/** TypeScript versions used to type-check test/types/consumer.ts against dist/*.d.ts. */
const DEFAULT_TS_VERSIONS = ['5.5.4', '5.9.3', '6.0.3', '7.0.2'];

async function runTypeChecks(): Promise<boolean> {
  const versions =
    process.env.TS_VERSIONS?.split(',')
      .map((v) => v.trim())
      .filter(Boolean) ?? DEFAULT_TS_VERSIONS;
  const results: Array<[string, boolean]> = [];
  for (const version of versions) {
    // node10 (`moduleResolution: "node"`) is deprecated in TypeScript 6 and removed in 7: only checked on 5.x
    const resolutions = version.startsWith('5.') ? ['bundler', 'nodenext', 'node10'] : ['bundler', 'nodenext'];
    for (const resolution of resolutions) {
      const label = `TypeScript ${version} (${resolution})`;
      logStep(`Type-checking with ${label}...`);
      const ok = await run(['bun', 'x', '--package', `typescript@${version}`, 'tsc', '-p', `types/tsconfig.${resolution}.json`]);
      results.push([label, ok]);
    }
  }
  for (const [label, ok] of results) {
    ok ? logSuccess(`${label}: ok`) : logError(`${label}: failed`);
  }
  return results.every(([, ok]) => ok);
}

// ---------------------------------------------------------------------------
// Bun native compilation (bun compile, Bun 1.5+)
// ---------------------------------------------------------------------------

const COMPILE_WORK_DIR = path.join(TEST_DIR, '.work', 'compile');
const COMPILE_ENTRY = path.join(TEST_DIR, 'compile', 'app.ts');

/** Runs a command and returns its exit code and stdout (stderr is shown). */
async function capture(command: string[]): Promise<{ ok: boolean; stdout: string }> {
  const proc = spawn(command, { cwd: TEST_DIR, stdout: 'pipe', stderr: 'inherit', env: { ...process.env } });
  const stdout = await new Response(proc.stdout).text();
  await proc.exited;
  return { ok: proc.exitCode === 0, stdout: stdout.trim() };
}

/**
 * Compiles test/compile/app.ts to a native executable with `bun compile` (ahead-of-time, Bun 1.5+), with and without `--trim`,
 * and checks that each executable passes the program's own checks and prints the same summary as `bun run`.
 */
async function runCompileChecks(): Promise<boolean> {
  const [major, minor] = Bun.version.split('.').map(Number);
  if (major < 1 || (major === 1 && minor < 5)) {
    logError(`bun compile needs Bun 1.5 or later (found ${Bun.version})`);
    return false;
  }
  fs.rmSync(COMPILE_WORK_DIR, { recursive: true, force: true });
  fs.mkdirSync(COMPILE_WORK_DIR, { recursive: true });

  logStep('bun run compile/app.ts (reference)');
  const reference = await capture(['bun', 'run', COMPILE_ENTRY]);
  console.log(reference.stdout);
  if (!reference.ok) return false;

  const results: Array<[string, boolean]> = [];
  for (const [label, flags] of [
    ['bun compile', []],
    ['bun compile --trim', ['--trim']],
  ] as Array<[string, string[]]>) {
    const outfile = path.join(COMPILE_WORK_DIR, flags.length ? 'app-trim' : 'app');
    logStep(label);
    if (!(await run(['bun', 'compile', COMPILE_ENTRY, '--outfile', outfile, ...flags]))) {
      results.push([label, false]);
      continue;
    }
    const result = await capture([outfile]);
    const same = result.stdout === reference.stdout;
    if (!same) logError(`${label}: output differs from bun run:\n${result.stdout}`);
    results.push([label, result.ok && same]);
  }
  for (const [label, ok] of results) {
    ok ? logSuccess(`${label}: ok`) : logError(`${label}: failed`);
  }
  return results.every(([, ok]) => ok);
}

// ---------------------------------------------------------------------------
// Package checks (the tarball that npm publishes)
// ---------------------------------------------------------------------------

const PACKAGE_WORK_DIR = path.join(TEST_DIR, '.work', 'package');
const BIN_DIR = path.join(TEST_DIR, 'node_modules', '.bin');

/** Data URL answered by fetch without a network: the smoke tests need no mock server. */
const SMOKE_URL = `data:application/json,${encodeURIComponent('{"ok":true}')}`;

/** Smoke test: core + interceptors import, and a fetch() with progress (needs the registered progress transport). */
const SMOKE_ESM = `
import { HttpClient, HttpError } from 'fetchquack';
import { authInterceptor } from 'fetchquack/interceptors/auth';
const client = new HttpClient({ globalInterceptors: [authInterceptor({ getToken: () => 't' })] });
const data = await client.fetch({ method: 'GET', url: ${JSON.stringify(SMOKE_URL)}, onDownloadProgress: () => {} });
if (typeof HttpError !== 'function' || data.ok !== true) throw new Error('unexpected result: ' + JSON.stringify(data));
console.log('ok');
`;

const SMOKE_CJS = `
const { HttpClient, HttpError } = require('fetchquack');
const { authInterceptor } = require('fetchquack/interceptors/auth');
const client = new HttpClient({ globalInterceptors: [authInterceptor({ getToken: () => 't' })] });
client.fetch({ method: 'GET', url: ${JSON.stringify(SMOKE_URL)}, onDownloadProgress: () => {} }).then((data) => {
  if (typeof HttpError !== 'function' || data.ok !== true) throw new Error('unexpected result: ' + JSON.stringify(data));
  console.log('ok');
}).catch((error) => { console.error(error); process.exit(1); });
`;

/**
 * Browser bundle smoke test, run in a JS runtime without XMLHttpRequest: the progress request must fail
 * because XMLHttpRequest is missing, not because the bundler dropped the strategy registration.
 */
const SMOKE_BROWSER = `
import { HttpClient } from 'fetchquack';
const message = await new HttpClient()
  .fetch({ method: 'GET', url: '/x', onDownloadProgress: () => {} })
  .then(() => 'resolved', (error) => String(error && error.message));
if (/No fetch strategy registered/.test(message)) throw new Error('the progress strategy registration was tree-shaken: ' + message);
console.log('ok');
`;

async function runPackageChecks(): Promise<boolean> {
  fs.rmSync(PACKAGE_WORK_DIR, { recursive: true, force: true });
  fs.mkdirSync(PACKAGE_WORK_DIR, { recursive: true });
  const results: Array<[string, boolean]> = [];
  const check = async (label: string, command: string[], options: { cwd?: string } = {}) => {
    logStep(label);
    results.push([label, await run(command, options)]);
  };

  await check('publint (strict)', [path.join(BIN_DIR, 'publint'), DIST_DIR, '--strict']);

  // The tarball npm would publish
  logStep('npm pack');
  if (!(await run(['npm', 'pack', '--silent', '--pack-destination', PACKAGE_WORK_DIR], { cwd: DIST_DIR }))) return false;
  const tarball = fs.readdirSync(PACKAGE_WORK_DIR).find((file) => file.endsWith('.tgz'));
  if (!tarball) {
    logError('npm pack did not produce a tarball');
    return false;
  }
  const tarballPath = path.join(PACKAGE_WORK_DIR, tarball);

  // fetchquack/ngx is checked by the Angular apps: its types import the (absent) Angular peers and it is ESM-only
  await check('arethetypeswrong', [path.join(BIN_DIR, 'attw'), tarballPath, '--exclude-entrypoints', './ngx']);

  // Smoke project with the tarball installed as node_modules/fetchquack (no registry access needed)
  const smokeDir = path.join(PACKAGE_WORK_DIR, 'smoke');
  const installDir = path.join(smokeDir, 'node_modules', 'fetchquack');
  fs.mkdirSync(installDir, { recursive: true });
  if (!(await run(['tar', '-xzf', tarballPath, '-C', installDir, '--strip-components=1']))) return false;
  fs.writeFileSync(path.join(smokeDir, 'package.json'), JSON.stringify({ name: 'smoke', private: true, type: 'module' }));
  fs.writeFileSync(path.join(smokeDir, 'esm.mjs'), SMOKE_ESM);
  fs.writeFileSync(path.join(smokeDir, 'cjs.cjs'), SMOKE_CJS);
  fs.writeFileSync(path.join(smokeDir, 'browser-entry.mjs'), SMOKE_BROWSER);

  // Bundles built with the package's "exports" conditions and "sideEffects" (as an app bundler would)
  const esbuild = await import('esbuild');
  for (const platform of ['node', 'browser'] as const) {
    logStep(`esbuild bundle (${platform})`);
    try {
      await esbuild.build({
        absWorkingDir: smokeDir,
        entryPoints: [platform === 'node' ? 'esm.mjs' : 'browser-entry.mjs'],
        outfile: `bundle-${platform}.mjs`,
        bundle: true,
        minify: true,
        treeShaking: true,
        format: 'esm',
        platform,
        target: 'es2022',
        logLevel: 'error',
      });
      results.push([`esbuild bundle (${platform})`, true]);
    } catch {
      results.push([`esbuild bundle (${platform})`, false]);
    }
  }

  await check('Node.js ESM import', ['node', 'esm.mjs'], { cwd: smokeDir });
  await check('Node.js CJS require', ['node', 'cjs.cjs'], { cwd: smokeDir });
  await check('Bun ESM import', ['bun', 'esm.mjs'], { cwd: smokeDir });
  await check('Bun CJS require', ['bun', 'cjs.cjs'], { cwd: smokeDir });
  if (commandExists('deno')) {
    await check('Deno ESM import', ['deno', 'run', '--allow-read', '--allow-env', 'esm.mjs'], { cwd: smokeDir });
  }
  await check('Node.js bundle (node)', ['node', 'bundle-node.mjs'], { cwd: smokeDir });
  await check('Node.js bundle (browser)', ['node', 'bundle-browser.mjs'], { cwd: smokeDir });

  for (const [label, ok] of results) {
    ok ? logSuccess(`${label}: ok`) : logError(`${label}: failed`);
  }
  return results.every(([, ok]) => ok);
}

// ---------------------------------------------------------------------------
// Angular apps
// ---------------------------------------------------------------------------

/** Angular majors to test: ANGULAR_VERSIONS=19,22 or every test/angular/vNN folder. */
function angularVersions(): string[] {
  const available = fs
    .readdirSync(ANGULAR_DIR)
    .filter((name) => /^v\d+$/.test(name))
    .map((name) => name.slice(1))
    .sort((a, b) => Number(a) - Number(b));
  const requested = process.env.ANGULAR_VERSIONS?.split(',')
    .map((v) => v.trim().replace(/^v/, ''))
    .filter(Boolean);
  return requested ?? available;
}

/** Copies a directory tree (files overwrite existing ones). */
function copyTree(from: string, to: string) {
  fs.mkdirSync(to, { recursive: true });
  for (const entry of fs.readdirSync(from, { withFileTypes: true })) {
    const source = path.join(from, entry.name);
    const target = path.join(to, entry.name);
    if (entry.isDirectory()) copyTree(source, target);
    else fs.copyFileSync(source, target);
  }
}

/** Serves a built Angular app (SPA fallback to index.html). */
function serveStatic(root: string, port: number) {
  return Bun.serve({
    port,
    async fetch(request) {
      const pathname = decodeURIComponent(new URL(request.url).pathname);
      const file = path.join(root, pathname);
      if (file.startsWith(root) && fs.existsSync(file) && fs.statSync(file).isFile()) {
        return new Response(Bun.file(file));
      }
      return new Response(Bun.file(path.join(root, 'index.html')));
    },
  });
}

/**
 * Builds and tests one Angular app per major:
 *   1. assemble test/angular/.work/vNN from test/angular/app + test/angular/vNN overrides
 *   2. bun install (lockfile kept in test/angular/vNN/bun.lock) and link node_modules/fetchquack → dist/
 *   3. ng build (preserveSymlinks keeps fetchquack/ngx on the app's own @angular/* copy)
 *   4. serve the build and run the shared Playwright suite
 */
/**
 * Checks the published Angular bundle: it must be compiled in partial mode (ɵɵngDeclare*), which the
 * Angular linker of the consuming app turns into code for its own version. Full-mode output calls
 * private, version-specific instructions (e.g. ɵɵdefineInjectable) and must never be published.
 */
function checkNgxPackage(): boolean {
  const bundle = path.join(DIST_DIR, 'ngx', 'fesm2022', 'ngx.mjs');
  if (!fs.existsSync(bundle)) {
    logError('dist/ngx/fesm2022/ngx.mjs not found');
    return false;
  }
  const code = fs.readFileSync(bundle, 'utf-8');
  const declarations = [...code.matchAll(/ɵɵngDeclare\w+\(\{ minVersion: "([^"]+)", version: "([^"]+)"/g)];
  if (/ɵɵdefine(Injectable|Component|Directive|Pipe|NgModule|Injector)\b/.test(code) || declarations.length === 0) {
    logError('dist/ngx is compiled in full mode; it must use partial compilation (angularCompilerOptions.compilationMode: "partial")');
    return false;
  }
  const versions = [...new Set(declarations.map((m) => m[2]))];
  logSuccess(`dist/ngx uses partial compilation (compiled with Angular ${versions.join(', ')})`);
  return true;
}

async function runAngularApps(mockServerUrl: string): Promise<boolean> {
  if (!checkNgxPackage()) return false;
  const versions = angularVersions();
  const results: Array<[string, boolean]> = [];

  for (const [index, version] of versions.entries()) {
    const versionDir = path.join(ANGULAR_DIR, `v${version}`);
    const workDir = path.join(ANGULAR_WORK_DIR, `v${version}`);
    log(`\n— Angular ${version} —`, 'bright');

    if (!fs.existsSync(versionDir)) {
      logError(`test/angular/v${version} does not exist`);
      results.push([version, false]);
      continue;
    }

    // 1. Assemble the app (keeps node_modules between runs)
    fs.rmSync(path.join(workDir, 'src'), { recursive: true, force: true });
    fs.rmSync(path.join(workDir, 'dist'), { recursive: true, force: true });
    copyTree(path.join(ANGULAR_DIR, 'app'), workDir);
    copyTree(versionDir, workDir);

    // 2. Install dependencies and link the built package
    const lockfile = path.join(versionDir, 'bun.lock');
    const installArgs = ['bun', 'install', ...(process.env.CI && fs.existsSync(lockfile) ? ['--frozen-lockfile'] : [])];
    logStep(`Installing Angular ${version} dependencies...`);
    if (!(await run(installArgs, { cwd: workDir }))) {
      results.push([version, false]);
      continue;
    }
    fs.copyFileSync(path.join(workDir, 'bun.lock'), lockfile);
    linkDist(path.join(workDir, 'node_modules', 'fetchquack'));

    // 3. Build
    logStep(`Building the Angular ${version} app...`);
    const ng = ['node', path.join(workDir, 'node_modules/@angular/cli/bin/ng.js')];
    if (!(await run([...ng, 'build'], { cwd: workDir, env: { NG_CLI_ANALYTICS: 'false' } }))) {
      logError(`Angular ${version}: build failed`);
      results.push([version, false]);
      continue;
    }

    // 4. Serve and run the e2e suite
    const appPort = 4200 + index;
    const server = serveStatic(path.join(workDir, 'dist', 'browser'), appPort);
    try {
      logStep(`Running e2e tests for Angular ${version}...`);
      const ok = await run([...PLAYWRIGHT, 'test', '--config', path.join(ANGULAR_DIR, 'e2e/playwright.config.ts')], {
        env: {
          APP_URL: `http://localhost:${appPort}`,
          MOCK_SERVER_URL: mockServerUrl,
          ANGULAR_MAJOR: version,
        },
      });
      results.push([version, ok]);
    } finally {
      server.stop(true);
    }
  }

  for (const [version, ok] of results) {
    ok ? logSuccess(`Angular ${version}: passed`) : logError(`Angular ${version}: failed`);
  }
  return results.length > 0 && results.every(([, ok]) => ok);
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
