/**
 * Upload/download progress paths (XMLHttpRequest in browsers, fetch + streams on server runtimes).
 */
import { describe, it, expect, baseUrl } from '#test-api';
import { HttpClient, HttpError, HttpJsonParseError } from 'fetchquack';
import type { HttpInterceptorFn } from 'fetchquack';

describe('Progress path errors', () => {
  it('rejects with HttpJsonParseError for an invalid JSON body when tracking download progress', async () => {
    const client = new HttpClient();
    const progress: Array<{ loaded: number; total?: number }> = [];
    let caught: unknown;
    try {
      await client.fetch({
        method: 'POST',
        url: `${baseUrl}/echo`,
        body: 'not json',
        onDownloadProgress: (event) => progress.push(event),
      });
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(HttpJsonParseError);
    expect((caught as HttpJsonParseError).responseText).toBe('not json');
    // No synthetic "fallback" progress events (loaded: 1 / total: 1)
    expect(progress.some((event) => event.loaded === 1 && event.total === 1)).toBe(false);
  });

  it('never sends a request twice when a streamed upload fails after being sent', async () => {
    const client = new HttpClient();
    const key = Math.random().toString(36).slice(2);

    // Runtimes cannot replay a streamed body on a 307 redirect, so this upload may fail.
    // Whatever happens, the server must not receive the POST twice.
    await client
      .fetch({
        method: 'POST',
        url: `${baseUrl}/redirect-307?key=${key}`,
        body: 'x'.repeat(1000),
        parseJson: false,
        onUploadProgress: () => {},
      })
      .catch(() => undefined);

    const { hits } = await client.fetch<{ hits: number }>({ method: 'GET', url: `${baseUrl}/hits?key=${key}` });
    expect(hits).toBe(1);
  });

  it('passes error responses through the interceptors when tracking progress', async () => {
    const statuses: number[] = [];
    const recordStatus: HttpInterceptorFn = async (ctx, next) => {
      const response = await next(ctx);
      statuses.push(response.status);
      return response;
    };
    const client = new HttpClient({ globalInterceptors: [recordStatus] });

    await expect(client.fetch({ method: 'GET', url: `${baseUrl}/status?code=401`, onDownloadProgress: () => {} })).rejects.toBeInstanceOf(
      HttpError
    );
    // Same as without progress callbacks: the interceptor sees the 401 response
    expect(statuses).toEqual([401]);
  });

  it('lets an interceptor recover from an error response when tracking progress', async () => {
    // e.g. "refresh the token on 401 and retry"
    const retryOn401: HttpInterceptorFn = async (ctx, next) => {
      const response = await next(ctx);
      if (response.status !== 401) return response;
      return next({ ...ctx, url: `${baseUrl}/json` });
    };
    const client = new HttpClient({ globalInterceptors: [retryOn401] });

    const data = await client.fetch<{ message: string }>({
      method: 'GET',
      url: `${baseUrl}/status?code=401`,
      onDownloadProgress: () => {},
    });
    expect(data).toHaveProperty('message');
  });

  it('does not log to the console when the Content-Type does not match the requested format', async () => {
    const client = new HttpClient();
    const originalWarn = console.warn;
    const warnings: unknown[][] = [];
    console.warn = (...args: unknown[]) => {
      warnings.push(args);
    };
    try {
      // text/plain response read as binary
      const data = await client.fetch({
        method: 'POST',
        url: `${baseUrl}/echo`,
        body: 'plain text',
        decodeToString: false,
        onDownloadProgress: () => {},
      });
      expect(new TextDecoder().decode(data)).toBe('plain text');
    } finally {
      console.warn = originalWarn;
    }
    expect(warnings).toEqual([]);
  });
});
