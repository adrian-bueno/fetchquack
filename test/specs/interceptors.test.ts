/**
 * Built-in interceptors (fetchquack/interceptors/*), imported through the package exports.
 */
import { describe, it, expect, baseUrl, runtime } from '#test-api';
import { HttpClient, type HttpInterceptorFn } from 'fetchquack';
import { csrfInterceptor } from 'fetchquack/interceptors/csrf';

/** Returns the headers the request would be sent with (short-circuits before the network). */
async function capturedHeaders(interceptor: HttpInterceptorFn, url: string, method = 'POST'): Promise<Record<string, string>> {
  let headers: Record<string, string> = {};
  const capture: HttpInterceptorFn = async (ctx) => {
    headers = { ...ctx.headers };
    return { status: 204, statusText: 'No Content', headers: new Headers(), ok: true, response: new Response(null, { status: 204 }) };
  };
  const client = new HttpClient({ globalInterceptors: [interceptor, capture] });
  await client.fetch({ method, url, parseJson: false });
  return headers;
}

describe('csrfInterceptor', () => {
  // document.cookie only exists in browsers
  if (runtime === 'browser') {
    const setCookie = (value: string) => (document.cookie = `XSRF-TOKEN=${value}; path=/`);
    const clearCookie = () => (document.cookie = 'XSRF-TOKEN=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/');

    it('adds the token to same-origin and relative URLs', async () => {
      setCookie('abc');
      try {
        expect((await capturedHeaders(csrfInterceptor(), '/api/items'))['X-XSRF-TOKEN']).toBe('abc');
        expect((await capturedHeaders(csrfInterceptor(), `${location.origin}/api/items`))['X-XSRF-TOKEN']).toBe('abc');
      } finally {
        clearCookie();
      }
    });

    it('does not send the token to other origins by default', async () => {
      setCookie('abc');
      try {
        expect((await capturedHeaders(csrfInterceptor(), 'https://third-party.example/collect'))['X-XSRF-TOKEN']).toBeUndefined();
      } finally {
        clearCookie();
      }
    });

    it('sends the token to origins listed in allowedOrigins', async () => {
      setCookie('abc');
      try {
        const interceptor = csrfInterceptor({ allowedOrigins: ['https://api.example', /^https:\/\/[a-z]+\.example\.org$/] });
        expect((await capturedHeaders(interceptor, 'https://api.example/items'))['X-XSRF-TOKEN']).toBe('abc');
        expect((await capturedHeaders(interceptor, 'https://eu.example.org/items'))['X-XSRF-TOKEN']).toBe('abc');
        expect((await capturedHeaders(interceptor, 'https://other.example/items'))['X-XSRF-TOKEN']).toBeUndefined();
      } finally {
        clearCookie();
      }
    });

    it('does not fail the request when the token cookie is not valid percent-encoding', async () => {
      setCookie('bad%E0%A4%A');
      try {
        // The mock server runs on another origin, so it must be allowed explicitly
        const client = new HttpClient({ globalInterceptors: [csrfInterceptor({ allowedOrigins: [new URL(baseUrl).origin] })] });
        const headers = await client.fetch<Record<string, string>>({ method: 'POST', url: `${baseUrl}/headers`, body: {} });
        // The raw cookie value is used when it cannot be decoded
        expect(headers['x-xsrf-token']).toBe('bad%E0%A4%A');
      } finally {
        clearCookie();
      }
    });
  }

  it('adds no header when there is no cookie (or no document)', async () => {
    const client = new HttpClient({ globalInterceptors: [csrfInterceptor()] });
    const headers = await client.fetch<Record<string, string>>({ method: 'POST', url: `${baseUrl}/headers`, body: {} });
    expect(headers['x-xsrf-token']).toBeUndefined();
  });
});
