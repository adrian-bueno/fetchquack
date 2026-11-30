/**
 * The IIFE build (dist/browser/index.iife.js, for <script> tags and CDNs) exposes the
 * `fetchquack` global, plus the deprecated `FetchStreamSSE` name.
 */
import { describe, it, expect, runtime } from '#test-api';

async function readIife(): Promise<string> {
  if (runtime === 'browser') {
    // Served by the Vite dev server from test/node_modules (a symlink to dist/)
    const response = await fetch('/node_modules/fetchquack/browser/index.iife.js');
    return response.text();
  }
  const { readFile } = await import('node:fs/promises');
  return readFile(new URL('../node_modules/fetchquack/browser/index.iife.js', import.meta.url), 'utf8');
}

describe('IIFE build', () => {
  it('defines the fetchquack global and the deprecated FetchStreamSSE alias', async () => {
    const code = await readIife();
    // Run as a classic script would: top-level `var`s become globals (here: locals of the function)
    const [modern, legacy] = new Function(
      `${code}\nreturn [typeof fetchquack === 'undefined' ? undefined : fetchquack, typeof FetchStreamSSE === 'undefined' ? undefined : FetchStreamSSE];`
    )();

    expect(typeof modern?.HttpClient).toBe('function');
    expect(typeof modern?.HttpError).toBe('function');
    expect(legacy).toBe(modern);
  });
});
