// Checks that every internal link (and #anchor) in the built site resolves. Runs after `astro build`.
// The site is served under a base path (`base` in astro.config.mjs), so internal links must include it:
// a root-relative Markdown link such as `](/features/sse)` builds fine but 404s on GitHub Pages.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const root = new URL('../dist/', import.meta.url).pathname;
const base = '/fetchquack';

/** Page path (e.g. `/features/sse/`) → HTML. */
const pages = new Map();
for (const file of readdirSync(root, { recursive: true })) {
  if (file.endsWith('.html')) pages.set(`/${file.replace(/index\.html$/, '')}`, readFileSync(join(root, file), 'utf8'));
}

const ids = (html) => new Set([...html.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]));
const broken = [];
let checked = 0;

for (const [page, html] of pages) {
  for (const [, href] of html.matchAll(/<a [^>]*href="([^"]+)"/g)) {
    if (/^(https?:|mailto:|#$)/.test(href)) continue;
    checked++;
    const url = new URL(href, `http://site${base}${page}`);
    if (url.pathname !== base && !url.pathname.startsWith(`${base}/`)) {
      broken.push(`${page}: ${href} (missing the ${base}/ base)`);
      continue;
    }
    let path = url.pathname.slice(base.length) || '/';
    if (/\.\w+$/.test(path)) {
      if (!existsSync(join(root, path))) broken.push(`${page}: ${href} (no such file)`);
      continue;
    }
    if (!path.endsWith('/')) path += '/';
    const target = pages.get(path);
    if (!target) broken.push(`${page}: ${href} (no such page)`);
    else if (url.hash && !ids(target).has(decodeURIComponent(url.hash.slice(1)))) broken.push(`${page}: ${href} (no such anchor)`);
  }
}

if (broken.length) {
  console.error(`Broken internal links (${broken.length}):\n  ${broken.join('\n  ')}`);
  process.exit(1);
}
console.log(`check-links: ${checked} internal links OK`);
