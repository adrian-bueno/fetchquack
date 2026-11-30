/**
 * Native fetch options (credentials, mode, cache, redirect, keepalive, ...) passed through to fetch.
 */
import { describe, it, expect, baseUrl } from '#test-api';
import { HttpClient, HttpError, type HttpFetchOptions, type HttpInterceptorFn } from 'fetchquack';

function redirectUrl(): string {
  return `${baseUrl}/redirect-307?key=${Math.random().toString(36).slice(2)}`;
}

describe('Native fetch options', () => {
  it('follows redirects by default', async () => {
    const client = new HttpClient();
    const text = await client.fetch({ method: 'POST', url: redirectUrl(), body: 'hello', parseJson: false });
    expect(text).toBe('hello');
  });

  it("passes redirect: 'error' to fetch", async () => {
    const client = new HttpClient();
    let caught: unknown;
    try {
      await client.fetch({ method: 'POST', url: redirectUrl(), body: 'hello', parseJson: false, redirect: 'error' });
    } catch (error) {
      caught = error;
    }
    // fetch rejects (network error) instead of following or returning the 307
    expect(caught).toBeInstanceOf(HttpError);
    expect((caught as HttpError).statusCode).toBe(0);
  });

  it("passes redirect: 'error' to fetch for fetchStream()", async () => {
    const client = new HttpClient();
    const error = await new Promise<Error | undefined>((resolve) => {
      client.fetchStream({
        method: 'POST',
        url: redirectUrl(),
        body: 'hello',
        redirect: 'error',
        onError: resolve,
        onComplete: () => resolve(undefined),
      });
    });
    expect(error).toBeInstanceOf(HttpError);
  });

  it('exposes only the options that are set to interceptors', async () => {
    const seen: Array<HttpFetchOptions | undefined> = [];
    const record: HttpInterceptorFn = (ctx, next) => {
      seen.push(ctx.fetchOptions);
      return next(ctx);
    };
    const client = new HttpClient({ globalInterceptors: [record] });
    await client.fetch({ method: 'GET', url: `${baseUrl}/json` });
    await client.fetch({ method: 'GET', url: `${baseUrl}/json`, cache: 'no-store', keepalive: false });
    expect(seen).toEqual([undefined, { cache: 'no-store', keepalive: false }]);
  });

  it('lets interceptors change the options', async () => {
    const forbidRedirects: HttpInterceptorFn = (ctx, next) => next({ ...ctx, fetchOptions: { ...ctx.fetchOptions, redirect: 'error' } });
    const client = new HttpClient({ globalInterceptors: [forbidRedirects] });
    let caught: unknown;
    try {
      await client.fetch({ method: 'POST', url: redirectUrl(), body: 'hello', parseJson: false });
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(HttpError);
  });
});
