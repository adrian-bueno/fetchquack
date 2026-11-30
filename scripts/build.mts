#!/usr/bin/env bun
import { readFile, writeFile, rm, mkdir, cp } from "node:fs/promises";
import { join } from "node:path";
import { build, type BuildOptions } from 'bunup';
import * as esbuild from 'esbuild';
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";

const ROOT_DIR = join(import.meta.dir, "..");
const DIST_DIR = join(ROOT_DIR, "dist");
const NGX_DIR = join(ROOT_DIR, "ngx");

// Interceptor names for dynamic configuration
const INTERCEPTORS = ['auth', 'csrf', 'header', 'logging'] as const;

// Fields to exclude from the published package.json
const PACKAGEJSON_EXCLUDED_FIELDS = [
  "private",
  "workspaces",
  "scripts",
  "devDependencies",
  "overrides",
  "resolutions"
];

// Generate interceptor exports dynamically
const interceptorExports = Object.fromEntries(
  INTERCEPTORS.map(name => [
    `./interceptors/${name}`,
    {
      import: {
        types: `./interceptors/${name}/${name}-interceptor.d.ts`,
        default: `./interceptors/${name}/${name}-interceptor.js`
      },
      require: {
        types: `./interceptors/${name}/${name}-interceptor.d.cts`,
        default: `./interceptors/${name}/${name}-interceptor.cjs`
      }
    }
  ])
);

// Fallbacks for tools that ignore "exports" (TypeScript `moduleResolution: "node"`/node10, old bundlers and Node.js require).
// "exports" takes precedence wherever it is supported.
const typesVersionsPaths: Record<string, string[]> = {
  ...Object.fromEntries(INTERCEPTORS.map(name => [`interceptors/${name}`, [`./interceptors/${name}/${name}-interceptor.d.ts`]])),
  ngx: ["./ngx/index.d.ts"],
};

const PACKAGEJSON_INCLUDED_FIELDS = {
  main: "./server/index.cjs",
  types: "./server/index.d.ts",
  typesVersions: { "*": typesVersionsPaths },
  // The entry points register the platform's progress transport when they load (registerStrategy).
  // Everything else (interceptors, ngx) is side-effect free.
  sideEffects: [
    "./browser/index.js",
    "./browser/index.iife.js",
    "./server/index.js",
    "./server/index.cjs",
  ],
  exports: {
    ".": {
      bun: {
        types: "./server/index.d.ts",
        import: "./server/index.js",
        default: "./server/index.js"
      },
      deno: {
        types: "./server/index.d.ts",
        import: "./server/index.js",
        default: "./server/index.js"
      },
      node: {
        import: {
          types: "./server/index.d.ts",
          default: "./server/index.js"
        },
        require: {
          types: "./server/index.d.cts",
          default: "./server/index.cjs"
        }
      },
      browser: {
        types: "./browser/index.d.ts",
        import: "./browser/index.js",
        default: "./browser/index.js"
      },
      default: {
        types: "./browser/index.d.ts",
        import: "./browser/index.js",
        default: "./browser/index.js"
      }
    },
    ...interceptorExports,
    "./ngx": {
      types: "./ngx/index.d.ts",
      default: "./ngx/fesm2022/ngx.mjs"
    },
    "./package.json": {
      default: "./package.json"
    }
  },
};

// Generate interceptor build options dynamically
const interceptorBuildOptions: BuildOptions[] = INTERCEPTORS.map(name => ({
  name: `interceptors/${name}`,
  entry: `src/interceptors/${name}-interceptor.ts`,
  target: 'node',
  format: ['esm', 'cjs'],
  outDir: `dist/interceptors/${name}`,
  dts: true,
  sourcemap: "external"
}));

const bunupOptions: BuildOptions[] = [
  {
    name: 'browser',
    entry: 'src/browser/index.ts',
    target: 'browser',
    format: 'esm',
    outDir: 'dist/browser',
    dts: true,
    minify: true,
    sourcemap: "external"
  },
  {
    name: 'server',
    entry: 'src/server/index.ts',
    target: 'node',
    format: ['esm', 'cjs'],
    outDir: 'dist/server',
    dts: true,
    sourcemap: "external"
  },
  ...interceptorBuildOptions
];

async function main() {
  console.log("🧹 Cleaning dist directory...");
  await rm(DIST_DIR, { recursive: true, force: true });
  await mkdir(DIST_DIR, { recursive: true });

  console.log("🚀 Starting build pipeline...");

  // Build all bunup targets
  for (const option of bunupOptions) {
    console.log(`🔨 Building ${option.name}...`);
    await build(option);
  }

  // Build browser IIFE with esbuild
  console.log("🔨 Building browser IIFE...");
  await esbuild.build({
    entryPoints: ['src/browser/index.ts'],
    bundle: true,
    format: 'iife',
    platform: 'browser',
    target: 'es2020',
    outfile: 'dist/browser/index.iife.js',
    minify: true,
    sourcemap: 'external',
    globalName: 'fetchquack',
    // Deprecated global name from 1.0, removed in 2.0
    footer: { js: 'var FetchStreamSSE=fetchquack;' },
  });

  // Build Angular package with its own toolchain (ngx/package.json: Angular 18 + ng-packagr 18, partial compilation)
  console.log("🔨 Building ngx...");
  await buildNgx();

  console.log("✅ Build finished successfully!");

  // Clean up unnecessary Angular-generated files
  console.log("🗑️  Cleaning up ngx artifacts...");
  await Promise.all([
    rm(join(DIST_DIR, "ngx/package.json"), { force: true }),
    rm(join(DIST_DIR, "ngx/.npmignore"), { force: true }),
    rm(join(DIST_DIR, "ngx/README.md"), { force: true }),
    // Unbundled ESM output emitted by ng-packagr 18; the package exports only fesm2022
    rm(join(DIST_DIR, "ngx/esm2022"), { recursive: true, force: true }),
  ]);

  // Generate dist/package.json
  console.log("📝 Generating dist/package.json...");
  const rootPkg = JSON.parse(await readFile(join(ROOT_DIR, "package.json"), "utf-8"));

  const distPkg = Object.fromEntries(
    Object.entries(rootPkg).filter(([key]) => !PACKAGEJSON_EXCLUDED_FIELDS.includes(key))
  );
  Object.assign(distPkg, PACKAGEJSON_INCLUDED_FIELDS);

  await writeFile(join(DIST_DIR, "package.json"), JSON.stringify(distPkg, null, 2));

  // Copy README and LICENSE
  console.log("📄 Copying README.md, LICENSE.md and CHANGELOG.md...");
  await Promise.all([
    cp(join(ROOT_DIR, "README.md"), join(DIST_DIR, "README.md")),
    cp(join(ROOT_DIR, "LICENSE.md"), join(DIST_DIR, "LICENSE.md")),
    cp(join(ROOT_DIR, "CHANGELOG.md"), join(DIST_DIR, "CHANGELOG.md")),
    cp(join(ROOT_DIR, "readme-header.webp"), join(DIST_DIR, "readme-header.webp")),
    cp(join(ROOT_DIR, "README-tests.md"), join(DIST_DIR, "README-tests.md")),
  ]);

  console.log("✅ Build complete! Output in dist/");
}

/**
 * Builds fetchquack/ngx with the Angular toolchain installed in ngx/ (isolated from the root
 * dev dependencies so the core can use a newer TypeScript). The library is compiled in partial
 * mode with the oldest supported Angular major, so apps on that major and newer can link it.
 */
async function buildNgx() {
  const install = Bun.spawn(["bun", "install", ...(process.env.CI ? ["--frozen-lockfile"] : [])], {
    cwd: NGX_DIR,
    stdout: "inherit",
    stderr: "inherit",
  });
  if ((await install.exited) !== 0) {
    throw new Error("Failed to install the ngx build toolchain (ngx/package.json)");
  }

  const requireFromNgx = createRequire(join(NGX_DIR, "package.json"));
  const { ngPackagr } = await import(pathToFileURL(requireFromNgx.resolve("ng-packagr")).href);
  await ngPackagr()
    .forProject(join(NGX_DIR, "ng-package.json"))
    .withTsConfig(join(NGX_DIR, "tsconfig.build.json"))
    .build();
}

main().catch((err) => {
  console.error("❌ Build failed:", err);
  process.exit(1);
});
