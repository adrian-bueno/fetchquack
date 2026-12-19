/**
 * refreshTokenInterceptor: on a 401, refreshes the credentials once (shared by concurrent requests) and retries the request once.
 */
import { describe, it, expect, baseUrl } from '#test-api';
import { HttpClient, HttpError } from 'fetchquack';
import { authInterceptor } from 'fetchquack/interceptors/auth';
import { refreshTokenInterceptor, type RefreshTokenInterceptorOptions } from 'fetchquack/interceptors/refresh-token';

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function failure(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  throw new Error('expected the request to fail');
}

/** A client whose token starts as `initial` and becomes `refreshed` after refresh() */
function setup(options: { initial?: string; refreshed?: string; fail?: boolean } & Partial<RefreshTokenInterceptorOptions> = {}) {
  const origins = [new URL(baseUrl).origin];
  const state = { token: options.initial ?? 'expired', refreshes: 0 };
  const refresh = async () => {
    state.refreshes++;
    await sleep(30);
    if (options.fail) throw new Error('refresh failed');
    state.token = options.refreshed ?? 'valid';
  };
  const client = new HttpClient({
    globalInterceptors: [
      refreshTokenInterceptor({ refresh, allowedOrigins: origins, ...options }),
      authInterceptor({ getToken: () => state.token, allowedOrigins: origins }),
    ],
  });
  return { client, state };
}

describe('refreshTokenInterceptor', () => {
  it('refreshes on 401 and retries the request with the new token', async () => {
    const { client, state } = setup();
    const data = await client.fetch({ method: 'GET', url: `${baseUrl}/protected` });
    expect(data).toEqual({ ok: true });
    expect(state.refreshes).toBe(1);
  });

  it('does not refresh when the response is not a 401', async () => {
    const { client, state } = setup({ initial: 'valid' });
    await client.fetch({ method: 'GET', url: `${baseUrl}/protected` });
    expect(state.refreshes).toBe(0);
  });

  it('concurrent 401s share a single refresh', async () => {
    const { client, state } = setup();
    const results = await Promise.all([1, 2, 3, 4].map(() => client.fetch({ method: 'GET', url: `${baseUrl}/protected` })));
    expect(results).toEqual([{ ok: true }, { ok: true }, { ok: true }, { ok: true }]);
    expect(state.refreshes).toBe(1);
  });

  it('a 401 that arrives after a finished refresh retries without refreshing again', async () => {
    const { client, state } = setup();
    // Both are sent with the expired token; the slow one's 401 arrives after the fast one's refresh (30 ms) has finished
    const [fast, slow] = await Promise.all([
      client.fetch({ method: 'GET', url: `${baseUrl}/protected` }),
      client.fetch({ method: 'GET', url: `${baseUrl}/protected?delay=200` }),
    ]);
    expect(fast).toEqual({ ok: true });
    expect(slow).toEqual({ ok: true });
    expect(state.refreshes).toBe(1);
  });

  it('returns the original 401 when the refresh fails', async () => {
    const { client, state } = setup({ fail: true });
    const error = await failure(client.fetch({ method: 'GET', url: `${baseUrl}/protected` }));
    expect(error).toBeInstanceOf(HttpError);
    expect((error as HttpError).statusCode).toBe(401);
    expect(state.refreshes).toBe(1);
  });

  it('retries only once: a second 401 is returned', async () => {
    const { client, state } = setup({ refreshed: 'still-wrong' });
    const error = await failure(client.fetch({ method: 'GET', url: `${baseUrl}/protected` }));
    expect((error as HttpError).statusCode).toBe(401);
    expect(state.refreshes).toBe(1);
  });

  it('shouldRefresh decides which responses refresh', async () => {
    const { client, state } = setup({ shouldRefresh: (response, ctx) => response.status === 401 && !ctx.url.includes('/protected') });
    const error = await failure(client.fetch({ method: 'GET', url: `${baseUrl}/protected` }));
    expect((error as HttpError).statusCode).toBe(401);
    expect(state.refreshes).toBe(0);
  });

  it('does not refresh for other origins', async () => {
    const { client, state } = setup({ allowedOrigins: ['https://api.example'] });
    await failure(client.fetch({ method: 'GET', url: `${baseUrl}/protected` }));
    expect(state.refreshes).toBe(0);
  });

  it('works for fetchStream()', async () => {
    const { client, state } = setup();
    let text = '';
    await client.fetchStream({ method: 'GET', url: `${baseUrl}/protected`, decodeToString: true, onData: (chunk) => (text += chunk) }).done;
    expect(JSON.parse(text)).toEqual({ ok: true });
    expect(state.refreshes).toBe(1);
  });
});
