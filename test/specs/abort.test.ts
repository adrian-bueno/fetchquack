/**
 * Cancellation through AbortSignal, for every request kind and code path.
 */
import { describe, it, expect, baseUrl } from '#test-api';
import { HttpClient, HttpError } from 'fetchquack';

const SLOW_URL = () => `${baseUrl}/json-delayed?delay=2000`;

describe('Abort', () => {
  it('aborts a regular request', async () => {
    const client = new HttpClient();
    const controller = new AbortController();
    const start = Date.now();
    const promise = client.fetch({ method: 'GET', url: SLOW_URL(), signal: controller.signal });
    setTimeout(() => controller.abort(), 50);

    await expect(promise).rejects.toBeInstanceOf(HttpError);
    expect(Date.now() - start).toBeLessThan(1500);
  });

  it('aborts a request that has a download progress callback', async () => {
    const client = new HttpClient();
    const controller = new AbortController();
    const start = Date.now();
    const promise = client.fetch({ method: 'GET', url: SLOW_URL(), signal: controller.signal, onDownloadProgress: () => {} });
    setTimeout(() => controller.abort(), 50);

    await expect(promise).rejects.toBeInstanceOf(HttpError);
    expect(Date.now() - start).toBeLessThan(1500);
  });

  it('aborts a request that has an upload progress callback', async () => {
    const client = new HttpClient();
    const controller = new AbortController();
    const start = Date.now();
    const promise = client.fetch({
      method: 'POST',
      url: SLOW_URL(),
      body: { hello: 'world' },
      signal: controller.signal,
      onUploadProgress: () => {},
    });
    setTimeout(() => controller.abort(), 50);

    await expect(promise).rejects.toBeInstanceOf(HttpError);
    expect(Date.now() - start).toBeLessThan(1500);
  });

  it('rejects immediately when the signal is already aborted (progress path)', async () => {
    const client = new HttpClient();
    const controller = new AbortController();
    controller.abort();
    const start = Date.now();

    await expect(
      client.fetch({ method: 'GET', url: SLOW_URL(), signal: controller.signal, onDownloadProgress: () => {} }),
    ).rejects.toBeInstanceOf(HttpError);
    expect(Date.now() - start).toBeLessThan(1500);
  });
});
