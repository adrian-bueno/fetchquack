/**
 * Built-in interceptors (fetchquack/interceptors/*), imported through the package exports.
 */
import { describe, it, expect, baseUrl, runtime } from '#test-api';
import { HttpClient } from 'fetchquack';
import { csrfInterceptor } from 'fetchquack/interceptors/csrf';

describe('csrfInterceptor', () => {
  // document.cookie only exists in browsers
  if (runtime === 'browser') {
    it('does not fail the request when the token cookie is not valid percent-encoding', async () => {
      document.cookie = 'XSRF-TOKEN=bad%E0%A4%A; path=/';
      try {
        const client = new HttpClient({ globalInterceptors: [csrfInterceptor()] });
        const headers = await client.fetch<Record<string, string>>({ method: 'POST', url: `${baseUrl}/headers`, body: {} });
        // The raw cookie value is used when it cannot be decoded
        expect(headers['x-xsrf-token']).toBe('bad%E0%A4%A');
      } finally {
        document.cookie = 'XSRF-TOKEN=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/';
      }
    });
  }

  it('adds no header when there is no cookie (or no document)', async () => {
    const client = new HttpClient({ globalInterceptors: [csrfInterceptor()] });
    const headers = await client.fetch<Record<string, string>>({ method: 'POST', url: `${baseUrl}/headers`, body: {} });
    expect(headers['x-xsrf-token']).toBeUndefined();
  });
});
