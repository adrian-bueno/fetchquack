/**
 * Header names are case-insensitive: headers set by the library or the built-in interceptors
 * must not be duplicated when the user wrote them with a different casing.
 */
import { describe, it, expect, runtime } from '#test-api';
import { HttpClient, type HttpInterceptorFn, type HttpInterceptorResponse } from 'fetchquack';
import { authInterceptor } from 'fetchquack/interceptors/auth';
import { csrfInterceptor } from 'fetchquack/interceptors/csrf';
import { headerInterceptor } from 'fetchquack/interceptors/header';

/** Headers (name and value) whose name matches `name`, ignoring case. */
function matching(headers: Record<string, string>, name: string): Array<[string, string]> {
  return Object.entries(headers).filter(([key]) => key.toLowerCase() === name.toLowerCase());
}

function noContent(): HttpInterceptorResponse {
  return { status: 204, statusText: 'No Content', headers: new Headers(), ok: true, response: new Response(null, { status: 204 }) };
}

/** Runs a fetch() and returns the headers the request would be sent with (short-circuits before the network). */
async function fetchHeaders(
  request: { method?: string; url?: string; headers?: Record<string, string>; body?: unknown },
  interceptors: HttpInterceptorFn[] = []
): Promise<Record<string, string>> {
  let headers: Record<string, string> = {};
  const capture: HttpInterceptorFn = async (ctx) => {
    headers = { ...ctx.headers };
    return noContent();
  };
  const client = new HttpClient({ globalInterceptors: [...interceptors, capture] });
  await client.fetch({ method: 'POST', url: '/api/items', parseJson: false, ...request });
  return headers;
}

describe('Case-insensitive headers', () => {
  it('keeps a Content-Type written in any casing', async () => {
    const headers = await fetchHeaders({ headers: { 'CONTENT-TYPE': 'application/vnd.api+json' }, body: { a: 1 } });
    expect(matching(headers, 'content-type')).toEqual([['CONTENT-TYPE', 'application/vnd.api+json']]);
  });

  it('keeps an Accept header written in any casing for SSE', async () => {
    let headers: Record<string, string> = {};
    const capture: HttpInterceptorFn = async (ctx) => {
      headers = { ...ctx.headers };
      return noContent();
    };
    const client = new HttpClient({ globalInterceptors: [capture] });
    await new Promise<void>((resolve) => {
      client.sse({ method: 'GET', url: '/api/events', headers: { ACCEPT: 'text/event-stream' }, onComplete: resolve });
    });
    expect(matching(headers, 'accept')).toEqual([['ACCEPT', 'text/event-stream']]);
  });

  it('authInterceptor replaces an Authorization header written in another casing', async () => {
    const headers = await fetchHeaders(
      { headers: { authorization: 'Basic old' } },
      [authInterceptor({ getToken: () => 'secret-token' })]
    );
    expect(matching(headers, 'authorization')).toEqual([['Authorization', 'Bearer secret-token']]);
  });

  it('headerInterceptor replaces a header written in another casing', async () => {
    const headers = await fetchHeaders(
      { headers: { 'x-api-version': '1' } },
      [headerInterceptor({ headers: { 'X-API-Version': '2' } })]
    );
    expect(matching(headers, 'x-api-version')).toEqual([['X-API-Version', '2']]);
  });

  if (runtime === 'browser') {
    it('csrfInterceptor keeps a token header written in another casing', async () => {
      document.cookie = 'XSRF-TOKEN=from-cookie; path=/';
      try {
        const headers = await fetchHeaders({ headers: { 'x-Xsrf-Token': 'explicit' } }, [csrfInterceptor()]);
        expect(matching(headers, 'x-xsrf-token')).toEqual([['x-Xsrf-Token', 'explicit']]);
      } finally {
        document.cookie = 'XSRF-TOKEN=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/';
      }
    });
  }
});
