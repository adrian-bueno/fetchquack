/**
 * "#msw" adapter for Node.js (Vitest): MSW 3's setupServer.
 * Requests no handler matches go to the network as usual.
 */
import { setupServer } from 'msw/node';
import type { MswSetup } from './types';

export { http, HttpResponse, delay, sse } from 'msw';
export type { MswSetup } from './types';

export async function startMsw(): Promise<MswSetup> {
  const server = setupServer();
  server.listen({ onUnhandledFrame: 'bypass' });
  return {
    use: (...handlers) => server.use(...handlers),
    stop: async () => server.close(),
  };
}
