/**
 * Built-in interceptors (fetchquack/interceptors/*), imported through the package exports.
 */
import { describe, it, expect, baseUrl, runtime } from '#test-api';
import { HttpClient, type HttpInterceptorFn } from 'fetchquack';
import { csrfInterceptor } from 'fetchquack/interceptors/csrf';
import { authInterceptor } from 'fetchquack/interceptors/auth';
import { loggingInterceptor } from 'fetchquack/interceptors/logging';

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

describe('authInterceptor', () => {
  const getToken = () => 'secret-token';

  it('adds the token to every URL by default (1.x behavior)', async () => {
    const interceptor = authInterceptor({ getToken });
    expect((await capturedHeaders(interceptor, 'https://api.example/items', 'GET'))['Authorization']).toBe('Bearer secret-token');
    expect((await capturedHeaders(interceptor, 'https://other.example/items', 'GET'))['Authorization']).toBe('Bearer secret-token');
  });

  it('only adds the token to allowed origins when allowedOrigins is set', async () => {
    const interceptor = authInterceptor({ getToken, allowedOrigins: ['https://api.example', /^https:\/\/[a-z]+\.example\.org$/] });
    expect((await capturedHeaders(interceptor, 'https://api.example/items', 'GET'))['Authorization']).toBe('Bearer secret-token');
    expect((await capturedHeaders(interceptor, 'https://eu.example.org/items', 'GET'))['Authorization']).toBe('Bearer secret-token');
    expect((await capturedHeaders(interceptor, 'https://other.example/items', 'GET'))['Authorization']).toBeUndefined();
    expect((await capturedHeaders(interceptor, 'https://api.example.evil.test/items', 'GET'))['Authorization']).toBeUndefined();
  });

  it('does not call getToken for requests that will not receive it', async () => {
    let calls = 0;
    const interceptor = authInterceptor({ getToken: () => (calls++, 'secret-token'), allowedOrigins: ['https://api.example'] });
    await capturedHeaders(interceptor, 'https://other.example/items', 'GET');
    expect(calls).toBe(0);
  });
});

describe('loggingInterceptor', () => {
  /** Runs one request through the logging interceptor and returns what it logged ([REQ], [RES]). */
  async function logged(
    options: Parameters<typeof loggingInterceptor>[0],
    request: { url: string; headers?: Record<string, string>; body?: unknown },
    responseHeaders: Record<string, string> = {},
  ): Promise<{ req: any; res: any }> {
    const entries: any[] = [];
    const originalLog = console.log;
    console.log = (...args: unknown[]) => entries.push(args);
    try {
      const respond: HttpInterceptorFn = async () => {
        const headers = new Headers({ 'Content-Type': 'application/json', ...responseHeaders });
        return { status: 200, statusText: 'OK', headers, ok: true, response: new Response('{"password":"hunter2"}', { status: 200, headers }) };
      };
      const client = new HttpClient({ globalInterceptors: [loggingInterceptor({ colorizeRequestId: false, ...options }), respond] });
      await client.fetch({ method: 'POST', url: request.url, headers: request.headers, body: request.body ?? { password: 'hunter2' } });
    } finally {
      console.log = originalLog;
    }
    const find = (tag: string) => entries.find((args) => String(args[0]).includes(tag))?.[1];
    return { req: find('[REQ]'), res: find('[RES]') };
  }

  it('redacts common credential headers by default', async () => {
    const { req } = await logged({}, {
      url: 'https://api.example/items',
      headers: { Authorization: 'Bearer t', Cookie: 'sid=1', 'X-API-Key': 'k', 'X-XSRF-TOKEN': 'x', 'Proxy-Authorization': 'p', 'X-Trace': 'visible' },
    });
    expect(req.headers).toEqual({
      Authorization: '<secret>',
      Cookie: '<secret>',
      'X-API-Key': '<secret>',
      'X-XSRF-TOKEN': '<secret>',
      'Proxy-Authorization': '<secret>',
      'X-Trace': 'visible',
      'Content-Type': 'application/json',
    });
  });

  it('redacts secret response headers', async () => {
    const { res } = await logged({}, { url: 'https://api.example/login' }, { 'Set-Cookie': 'sid=secret', 'X-Request-Id': 'r1' });
    expect(res.headers['set-cookie']).toBe('<secret>');
    expect(res.headers['x-request-id']).toBe('r1');
  });

  it('applies redactUrl to the logged URL', async () => {
    const { req } = await logged(
      { redactUrl: (url) => url.replace(/token=[^&]+/, 'token=<secret>') },
      { url: 'https://api.example/items?token=abc&page=2' },
    );
    expect(req.url).toBe('https://api.example/items?token=<secret>&page=2');
  });

  it('applies redactBody to request and response bodies', async () => {
    const { req, res } = await logged(
      { redactBody: (body: any) => (body && typeof body === 'object' ? { ...body, password: '<secret>' } : body) },
      { url: 'https://api.example/login' },
    );
    expect(req.body).toEqual({ password: '<secret>' });
    expect(res.body).toEqual({ password: '<secret>' });
  });
});
