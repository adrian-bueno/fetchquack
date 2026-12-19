/**
 * "#msw" adapter for browsers (Vitest browser mode): MSW 3's setupWorker. The worker script is served by
 * the `msw/vite` plugin (see vitest.config.ts). It intercepts fetch and XMLHttpRequest (the progress transport).
 * Requests no handler matches go to the network as usual.
 */
import { setupWorker } from 'msw/browser';
import type { MswSetup } from './types';

export { http, HttpResponse, delay, sse } from 'msw';
export type { MswSetup } from './types';

export async function startMsw(): Promise<MswSetup> {
  const worker = setupWorker();
  await worker.start({ onUnhandledFrame: 'bypass', quiet: true });
  return {
    use: (...handlers) => worker.use(...handlers),
    stop: async () => {
      await worker.stop();
    },
  };
}
