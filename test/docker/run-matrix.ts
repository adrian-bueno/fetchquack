/**
 * Runs the CI test matrix locally in Docker (Linux only): every Node.js, Bun, Deno, browser and Angular version
 * listed in test/matrix.json, each in its own container built from the official image for that version.
 *
 * Usage (from the repo root):
 *   bun run test:matrix                          # everything (the "full" set)
 *   bun run test:matrix node bun:1.2 deno:2.0    # groups or single entries
 *   bun run test:matrix angular:17,22 browser:firefox types package compile
 *   bun run test:matrix --pr                     # the reduced pull-request set
 *   bun run test:matrix --parallel 2             # containers at once (default: 1, one after another)
 *   bun run test:matrix --memory 8g --cpus 4     # limits per container (default: 6g, half the CPUs)
 *   bun run test:matrix --list                   # show the jobs without running them
 *   bun run test:matrix --no-build               # reuse the current dist/ instead of rebuilding it
 *
 * The repo is mounted read-only and copied inside each container, so containers never write to your checkout.
 * Each container has its own network, so the mock-server ports don't collide. Logs: test/.matrix-logs/<job>.log
 * Jobs run one at a time and each container has a memory/CPU cap, so a heavy job (Angular build + 3 browsers)
 * is killed by Docker instead of exhausting the host's memory.
 */
import * as fs from 'node:fs';
import * as path from 'node:path';
import { spawn } from 'bun';

const TEST_DIR = path.resolve(import.meta.dir, '..');
const ROOT_DIR = path.resolve(TEST_DIR, '..');
const LOG_DIR = path.join(TEST_DIR, '.matrix-logs');
const DOCKERFILE = path.join(import.meta.dir, 'Dockerfile');
const BUN_CACHE_VOLUME = 'fetchquack-matrix-bun-cache';

interface DenoEntry {
  name: string;
  setup: string;
  image?: string;
  noLock?: boolean;
  allowFailure?: boolean;
}
interface BrowserEntry {
  name: string;
  browsers: string;
  channel: string;
}
type Sets<T> = { full: T[]; pr: T[] };
interface Matrix {
  node: Sets<string>;
  bun: Sets<string>;
  deno: Sets<DenoEntry>;
  browser: Sets<BrowserEntry>;
  angular: Sets<number> & { node: string; browsers: { full: string; pr: string } };
  playwrightImage: string;
}

interface Image {
  baseImage: string;
  nodeImage?: string;
  replaceNode?: boolean;
  channels?: string;
}
interface Job {
  id: string;
  group: string;
  target: 'node' | 'bun' | 'deno' | 'browser' | 'angular' | 'types' | 'package' | 'coverage' | 'compile';
  image: Image;
  env: Record<string, string>;
  /** Install test/ deps with the latest Bun first (older Bun can't read bun.lock). */
  installWithLatestBun?: boolean;
  allowFailure?: boolean;
}

const c = { reset: '\x1b[0m', bold: '\x1b[1m', red: '\x1b[31m', green: '\x1b[32m', yellow: '\x1b[33m', blue: '\x1b[34m', dim: '\x1b[2m' };

// ---------------------------------------------------------------------------
// Arguments
// ---------------------------------------------------------------------------

const args = process.argv.slice(2);
const flag = (name: string) => args.includes(name);
/** Value of `--name <value>`, or undefined. */
function option(name: string): string | undefined {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : undefined;
}
const VALUE_OPTIONS = ['--parallel', '--memory', '--cpus'];
const parallel = Math.max(1, Number(option('--parallel')) || 1);
const memory = option('--memory') ?? '6g';
const cpus = option('--cpus') ?? String(Math.max(1, Math.floor(navigator.hardwareConcurrency / 2)));
const filters = args.filter((a, i) => !a.startsWith('--') && !VALUE_OPTIONS.includes(args[i - 1]));
const set: 'full' | 'pr' = flag('--pr') ? 'pr' : 'full';

// ---------------------------------------------------------------------------
// Jobs from test/matrix.json
// ---------------------------------------------------------------------------

const matrix: Matrix = JSON.parse(fs.readFileSync(path.join(TEST_DIR, 'matrix.json'), 'utf8'));
const playwrightVersion = JSON.parse(fs.readFileSync(path.join(TEST_DIR, 'package.json'), 'utf8')).devDependencies.playwright as string;

function buildJobs(): { jobs: Job[]; skipped: string[] } {
  const jobs: Job[] = [];
  const skipped: string[] = [];

  for (const v of matrix.node[set]) {
    jobs.push({ id: `node:${v}`, group: 'node', target: 'node', image: { baseImage: `node:${v}-bookworm` }, env: {} });
  }
  for (const v of matrix.bun[set]) {
    jobs.push({ id: `bun:${v}`, group: 'bun', target: 'bun', image: { baseImage: `oven/bun:${v}` }, env: {}, installWithLatestBun: true });
  }
  for (const d of matrix.deno[set]) {
    if (!d.image) {
      skipped.push(`deno:${d.name} (CI only, no Docker image)`);
      continue;
    }
    jobs.push({
      id: `deno:${d.name}`,
      group: 'deno',
      target: 'deno',
      image: { baseImage: d.image },
      env: d.noLock ? { TEST_DENO_NO_LOCK: '1' } : {},
      allowFailure: d.allowFailure,
    });
  }
  for (const b of matrix.browser[set]) {
    jobs.push({
      id: `browser:${b.name}`,
      group: 'browser',
      target: 'browser',
      image: { baseImage: matrix.playwrightImage, channels: b.channel || undefined },
      env: { TEST_BROWSERS: b.browsers, TEST_BROWSER_CHANNEL: b.channel },
    });
  }
  for (const v of matrix.angular[set]) {
    jobs.push({
      id: `angular:${v}`,
      group: 'angular',
      target: 'angular',
      image: { baseImage: matrix.playwrightImage, nodeImage: `node:${matrix.angular.node}-bookworm`, replaceNode: true },
      env: { ANGULAR_VERSIONS: String(v), TEST_BROWSERS: matrix.angular.browsers[set] },
    });
  }
  jobs.push({ id: 'types', group: 'types', target: 'types', image: { baseImage: 'node:24-bookworm' }, env: {} });
  jobs.push({ id: 'package', group: 'package', target: 'package', image: { baseImage: 'node:24-bookworm' }, env: {} });
  // bun compile (native compilation) needs Bun 1.5+
  jobs.push({ id: 'compile', group: 'compile', target: 'compile', image: { baseImage: 'oven/bun:1.5' }, env: {} });
  jobs.push({ id: 'coverage', group: 'coverage', target: 'coverage', image: { baseImage: 'node:24-bookworm' }, env: {} });
  return { jobs, skipped };
}

/** Keeps jobs matching any filter: a group ("node"), an id ("bun:1.2"), or a group with a list ("angular:17,22"). */
function selectJobs(all: Job[]): Job[] {
  if (filters.length === 0) return all;
  const selected = new Set<Job>();
  for (const filter of filters) {
    const [group, list] = filter.split(':');
    const ids = list ? list.split(',').map((v) => `${group}:${v}`) : null;
    const matches = all.filter((j) => (ids ? ids.includes(j.id) : j.group === group || j.id === filter));
    if (matches.length === 0) {
      console.error(`${c.red}Unknown matrix entry "${filter}".${c.reset} Available: ${all.map((j) => j.id).join(', ')}`);
      process.exit(2);
    }
    for (const job of matches) selected.add(job);
  }
  return all.filter((j) => selected.has(j));
}

// ---------------------------------------------------------------------------
// Docker helpers
// ---------------------------------------------------------------------------

async function exec(cmd: string[], options: { logFile?: string; quiet?: boolean; cwd?: string } = {}): Promise<number> {
  // One file descriptor for both streams, so stdout and stderr interleave in the log instead of overwriting each other
  const fd = options.logFile ? fs.openSync(options.logFile, 'w') : undefined;
  try {
    const proc = spawn(cmd, {
      cwd: options.cwd ?? ROOT_DIR,
      stdout: fd ?? (options.quiet ? 'ignore' : 'inherit'),
      stderr: fd ?? (options.quiet ? 'ignore' : 'inherit'),
    });
    return await proc.exited;
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}

function imageTag(image: Image): string {
  const key = [image.baseImage, image.replaceNode ? image.nodeImage : '', image.channels ?? ''].filter(Boolean).join('-');
  return `fetchquack-test:${key
    .replace(/[^a-zA-Z0-9_.-]+/g, '-')
    .replace(/^-+/, '')
    .slice(0, 120)}`;
}

async function buildImage(image: Image): Promise<boolean> {
  const tag = imageTag(image);
  const logFile = path.join(LOG_DIR, `image-${tag.split(':')[1]}.log`);
  console.log(`${c.blue}▶ Building ${tag}${c.reset}`);
  const code = await exec(
    [
      'docker',
      'build',
      '-f',
      DOCKERFILE,
      '-t',
      tag,
      '--build-arg',
      `BASE_IMAGE=${image.baseImage}`,
      '--build-arg',
      `NODE_IMAGE=${image.nodeImage ?? 'node:24-bookworm'}`,
      '--build-arg',
      `REPLACE_NODE=${image.replaceNode ? '1' : ''}`,
      '--build-arg',
      `BROWSER_CHANNELS=${image.channels ?? ''}`,
      '--build-arg',
      `PLAYWRIGHT_VERSION=${playwrightVersion}`,
      import.meta.dir,
    ],
    { logFile }
  );
  if (code !== 0) console.error(`${c.red}✗ Image build failed: ${tag} (see ${path.relative(ROOT_DIR, logFile)})${c.reset}`);
  return code === 0;
}

/** Shell script run inside the container: copy the read-only checkout, install, run one test target. */
function containerScript(job: Job): string {
  const copy = [
    'cd /src',
    'tar --exclude=node_modules --exclude=./test/angular/.work --exclude=./test/.matrix-logs --exclude=./docs --exclude=./.git -cf - . | tar -xf - -C /work',
    'cd /work',
  ];
  const install = job.installWithLatestBun
    ? ['(cd test && /opt/bun-latest/bun install --frozen-lockfile)', 'export TEST_SKIP_INSTALL=1']
    : [];
  return [
    'set -e',
    ...copy,
    ...install,
    'echo "versions: bun $(bun --version); node $(command -v node >/dev/null && node --version || echo -); deno $(command -v deno >/dev/null && deno --version | head -n1 || echo -)"',
    `bun test/run-tests.ts ${job.target}`,
  ].join('\n');
}

async function runJob(job: Job): Promise<{ job: Job; ok: boolean; seconds: number }> {
  const start = Date.now();
  const logFile = path.join(LOG_DIR, `${job.id.replace(/[^a-zA-Z0-9_.-]+/g, '-')}.log`);
  const env = { CI: '1', TEST_SKIP_BROWSER_INSTALL: '1', FORCE_COLOR: '0', ...job.env };
  const code = await exec(
    [
      'docker',
      'run',
      '--rm',
      '--init',
      '--ipc=host',
      `--memory=${memory}`,
      `--memory-swap=${memory}`,
      `--cpus=${cpus}`,
      '-v',
      `${ROOT_DIR}:/src:ro`,
      '-v',
      `${BUN_CACHE_VOLUME}:/root/.bun/install/cache`,
      ...Object.entries(env).flatMap(([k, v]) => ['-e', `${k}=${v}`]),
      imageTag(job.image),
      'sh',
      '-c',
      containerScript(job),
    ],
    { logFile }
  );
  const seconds = Math.round((Date.now() - start) / 1000);
  const ok = code === 0;
  if (code === 137) fs.appendFileSync(logFile, `\nContainer killed (exit 137): it probably exceeded --memory ${memory}.\n`);
  if (ok) {
    console.log(`${c.green}✓ ${job.id}${c.reset} ${c.dim}(${seconds}s)${c.reset}`);
  } else {
    const tail = fs.readFileSync(logFile, 'utf8').split('\n').slice(-25).join('\n');
    const label = job.allowFailure ? `${c.yellow}⚠ ${job.id} failed (allowed)` : `${c.red}✗ ${job.id}`;
    console.log(`${label}${c.reset} ${c.dim}(${seconds}s, log: ${path.relative(ROOT_DIR, logFile)})${c.reset}\n${c.dim}${tail}${c.reset}`);
  }
  return { job, ok, seconds };
}

async function runPool<T, R>(items: T[], limit: number, worker: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = [];
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (next < items.length) {
        const index = next++;
        results[index] = await worker(items[index]);
      }
    })
  );
  return results;
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

const { jobs: allJobs, skipped: allSkipped } = buildJobs();
const jobs = selectJobs(allJobs);
// Only mention skipped entries of the groups that were asked for
const skipped = allSkipped.filter((s) => filters.length === 0 || filters.some((f) => s.startsWith(`${f.split(':')[0]}:`)));

if (flag('--list')) {
  for (const job of jobs) console.log(`${job.id.padEnd(20)} ${imageTag(job.image)}`);
  for (const s of skipped) console.log(`${c.dim}skipped: ${s}${c.reset}`);
  process.exit(0);
}

if ((await exec(['docker', 'info'], { quiet: true })) !== 0) {
  console.error(`${c.red}Docker is not available. Install Docker and make sure the daemon is running.${c.reset}`);
  process.exit(1);
}

const imageVersion = matrix.playwrightImage.match(/:v([\d.]+)/)?.[1];
if (jobs.some((j) => j.image.baseImage === matrix.playwrightImage) && imageVersion !== playwrightVersion) {
  console.error(
    `${c.red}playwrightImage (${matrix.playwrightImage}) must match playwright ${playwrightVersion} in test/package.json.${c.reset}`
  );
  process.exit(1);
}

fs.mkdirSync(LOG_DIR, { recursive: true });

if (!flag('--no-build')) {
  console.log(`${c.blue}▶ Building dist/ (bun run build)${c.reset}`);
  if ((await exec(['bun', 'run', 'build'], { logFile: path.join(LOG_DIR, 'build.log') })) !== 0) {
    console.error(`${c.red}✗ Build failed (see test/.matrix-logs/build.log)${c.reset}`);
    process.exit(1);
  }
} else if (!fs.existsSync(path.join(ROOT_DIR, 'dist', 'package.json'))) {
  console.error(`${c.red}dist/ is missing. Run without --no-build.${c.reset}`);
  process.exit(1);
}

// Build each distinct image once, before running anything
const images = [...new Map(jobs.map((j) => [imageTag(j.image), j.image])).values()];
const failedImages = new Set<string>();
for (const image of images) {
  if (!(await buildImage(image))) failedImages.add(imageTag(image));
}

console.log(
  `\n${c.bold}Running ${jobs.length} job(s), ${parallel} at a time (${set} set, ${memory} RAM and ${cpus} CPUs per container)${c.reset}`
);
for (const s of skipped) console.log(`${c.dim}skipped: ${s}${c.reset}`);

const results = await runPool(jobs, parallel, async (job) => {
  if (failedImages.has(imageTag(job.image))) {
    console.log(`${c.red}✗ ${job.id}${c.reset} (image build failed)`);
    return { job, ok: false, seconds: 0 };
  }
  return runJob(job);
});

const failed = results.filter((r) => !r.ok && !r.job.allowFailure);
console.log(`\n${c.bold}Summary:${c.reset} ${results.length - failed.length}/${results.length} passed`);
for (const r of failed) console.log(`${c.red}  ✗ ${r.job.id}${c.reset}`);
process.exit(failed.length === 0 ? 0 : 1);
