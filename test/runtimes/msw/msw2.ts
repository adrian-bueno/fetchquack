/**
 * "#msw" adapter for Bun and Deno: MSW 2's setupServer (installed as the `msw2` alias).
 * MSW 3's setupServer doesn't intercept fetch on Bun and hangs on Deno; MSW 2 works on both.
 * Requests no handler matches go to the network as usual.
 */
import { setupServer } from 'msw2/node';
import type { MswSetup } from './types';

export { http, HttpResponse, delay, sse } from 'msw2';
export type { MswSetup } from './types';

export async function startMsw(): Promise<MswSetup> {
  const server = setupServer();
  server.listen({ onUnhandledRequest: 'bypass' });
  return {
    use: (...handlers) => server.use(...handlers),
    stop: async () => server.close(),
  };
}
