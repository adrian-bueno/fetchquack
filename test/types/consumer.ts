/**
 * Type-level consumer of the published package (dist/*.d.ts).
 * Compiled with several TypeScript versions by `bun test/run-tests.ts types`.
 * Only checks types: it is never executed.
 */
import {
  HttpClient,
  FetchquackClient,
  HttpError,
  HttpJsonParseError,
  HttpAbortError,
  HttpTimeoutError,
  SseParser,
  RetryPolicy,
  RETRY_DEFAULTS,
  DEFAULT_MAX_EVENT_SIZE,
  fetchHttp,
  type HttpInterceptorFn,
  type HttpRequest,
  type HttpSseRequest,
  type HttpStreamRequest,
  type SseEvent,
  type RetryPolicyConfig,
  type HttpQueryParams,
  type HttpFetchOptions,
  type HttpResponse,
  type HttpObserve,
  type HttpRequestKind,
  type HttpHeadersInit,
  type HttpTransport,
  type HttpStreamHandle,
} from 'fetchquack';
import { authInterceptor } from 'fetchquack/interceptors/auth';
import { csrfInterceptor } from 'fetchquack/interceptors/csrf';
import { headerInterceptor } from 'fetchquack/interceptors/header';
import { loggingInterceptor } from 'fetchquack/interceptors/logging';
import { requestIdInterceptor } from 'fetchquack/interceptors/request-id';
import { refreshTokenInterceptor } from 'fetchquack/interceptors/refresh-token';

const timing: HttpInterceptorFn = async (ctx, next) => {
  ctx.headers['X-Start'] = String(Date.now());
  const response = await next(ctx);
  const status: number = response.status;
  void status;
  return response;
};

const client = new HttpClient({
  baseUrl: 'https://api.example',
  globalInterceptors: [
    authInterceptor({ getToken: () => 'token' }),
    csrfInterceptor(),
    headerInterceptor({ headers: { 'X-App': 'types' } }),
    refreshTokenInterceptor({
      refresh: async () => undefined,
      shouldRefresh: (response, ctx) => response.status === 401 && ctx.method !== 'POST',
    }),
    loggingInterceptor({ prefix: '[types]' }),
    requestIdInterceptor({ headerName: 'X-Correlation-Id', allowedOrigins: [/\.example$/], generateId: (ctx) => ctx.method }),
    timing,
  ],
});

interface User {
  id: number;
  name: string;
}

async function requests() {
  const options: HttpFetchOptions = { credentials: 'include', redirect: 'error', priority: 'high' };
  void (await client.fetch({ method: 'GET', url: '/me', ...options }));
  const query: HttpQueryParams = { page: 2, tags: ['a', 'b'], draft: undefined };
  const user: User = await client.fetch<User>({ method: 'GET', url: '/user', timeout: 5000, query });
  const text: string = await client.fetch({ method: 'GET', url: '/page', parseJson: false });
  const bytes: Uint8Array = await client.fetch({ method: 'GET', url: '/file', decodeToString: false });
  void user;
  const deleted: User | undefined = await client.fetch<User>({ method: 'DELETE', url: '/user/1', emptyBody: 'undefined' });
  void deleted;
  // throwHttpErrors: false resolves non-2xx responses; the status comes with observe: 'response'
  const maybe: HttpResponse<User | { error: string }> = await client.fetch<User | { error: string }>({
    method: 'GET',
    url: '/user/1',
    observe: 'response',
    throwHttpErrors: false,
  });
  const maybeStatus: number = maybe.status;
  void maybeStatus;
  // @ts-expect-error throwHttpErrors is a boolean
  void client.fetch({ method: 'GET', url: '/user/1', throwHttpErrors: 'no' });
  void text;
  void bytes;

  // responseType (1.2) picks the result type
  const asText: string = await client.fetch({ method: 'GET', url: '/page', responseType: 'text' });
  const asBytes: Uint8Array = await client.fetch({ method: 'GET', url: '/file', responseType: 'bytes' });
  const asJson: User = await client.fetch<User>({ method: 'GET', url: '/user', responseType: 'json' });
  const asJsonOrEmpty: User | undefined = await client.fetch<User>({
    method: 'GET',
    url: '/user',
    responseType: 'json',
    emptyBody: 'undefined',
  });
  // An explicit type argument with the deprecated flags keeps its pre-1.2 result type (no Blob in the union)
  const legacyLength: number = (await client.fetch<string>({ method: 'GET', url: '/page', parseJson: false })).length;
  void asText;
  void asBytes;
  void asJson;
  void asJsonOrEmpty;
  void legacyLength;

  // observe (1.2): 'response' resolves { data, status, statusText, headers, url }, 'raw' the native Response
  const withMeta: HttpResponse<User> = await client.fetch<User>({ method: 'GET', url: '/user', observe: 'response' });
  const textMeta: HttpResponse<string> = await client.fetch({ method: 'GET', url: '/page', responseType: 'text', observe: 'response' });
  const bytesMeta: HttpResponse<Uint8Array> = await client.fetch({ method: 'GET', url: '/f', responseType: 'bytes', observe: 'response' });
  const emptyMeta: HttpResponse<User | undefined> = await client.fetch<User>({
    method: 'DELETE',
    url: '/user',
    emptyBody: 'undefined',
    observe: 'response',
  });
  const raw: Response = await client.fetch({ method: 'GET', url: '/report.pdf', observe: 'raw' });
  const explicitBody: User = await client.fetch<User>({ method: 'GET', url: '/user', observe: 'body' });
  const explicitText: string = await client.fetch({ method: 'GET', url: '/page', responseType: 'text', observe: 'body' });
  const observeMode: HttpObserve = Math.random() > 0.5 ? 'raw' : 'response';
  const dynamic: User | string | Uint8Array | HttpResponse<User | string | Uint8Array> | Response = await client.fetch<User>({
    method: 'GET',
    url: '/user',
    observe: observeMode,
  });
  // headers as HeadersInit (1.2)
  const pairs: HttpHeadersInit = [['X-A', '1']];
  await client.fetch({ method: 'GET', url: '/user', headers: new Headers({ 'X-A': '1' }) });
  await client.fetch({ method: 'GET', url: '/user', headers: pairs });
  client.fetchStream({ method: 'GET', url: '/s', headers: [['X-A', '1']] });
  client.sse({ method: 'GET', url: '/e', headers: new Headers() });
  // ctx.kind (1.2)
  const byKind: HttpInterceptorFn = (ctx, next) => {
    const kind: HttpRequestKind | undefined = ctx.kind;
    if (kind === 'sse') ctx.headers['X-Sse'] = '1';
    return next(ctx);
  };
  void byKind;
  // request metadata (1.2)
  await client.fetch({ method: 'GET', url: '/user', metadata: { skipAuth: true } });
  client.sse({ method: 'GET', url: '/e', metadata: { tag: 1 } });
  // retry (1.2)
  const retried: User = await client.fetch<User>({
    method: 'GET',
    url: '/user',
    retry: { maxRetries: 3, statusCodes: [503], onRetry: ({ attempt, delay, error }) => [attempt, delay, error.statusCode] },
  });
  void retried;
  void new HttpClient({ retry: 2 });
  const status: number = withMeta.status;
  const total: string | null = textMeta.headers.get('X-Total-Count');
  void status;
  void total;
  void bytesMeta;
  void emptyMeta;
  void raw;
  void explicitBody;
  void explicitText;
  void dynamic;

  // A request built elsewhere and typed as the general HttpRequest (boolean flags)
  const request: HttpRequest = { method: 'POST', url: '/upload', body: { a: 1 }, parseJson: Math.random() > 0.5 };
  const result: User | string | Uint8Array = await client.fetch<User>(request);
  void result;

  const upload = await client.fetch<{ ok: boolean }>({ method: 'POST', url: '/upload', body: { a: 1 }, onUploadProgress: (p) => p.loaded });
  void upload;
}

function streaming(controller: AbortController) {
  const textStream: HttpStreamRequest = {
    method: 'GET',
    url: '/stream',
    decodeToString: true,
    signal: controller.signal,
    onData: (chunk: string) => chunk.length,
  };
  client.fetchStream(textStream);
  client.fetchStream({ method: 'GET', url: '/bin', onData: (chunk: Uint8Array) => chunk.byteLength });

  // fetchStream() and sse() return a handle (1.2)
  const handle: HttpStreamHandle = client.fetchStream(textStream);
  client.sse({
    method: 'GET',
    url: '/events',
    autoReconnect: true,
    retryOnStatus: (status: number) => status >= 500,
    onOpen: ({ status, headers, reconnected }) => [status, headers.get('x'), reconnected],
    onRetry: ({ attempt, delay, error }) => [attempt, delay, error?.message],
  });
  const ended: Promise<void> = handle.done;
  handle.close();
  void ended;

  const retryPolicy: RetryPolicyConfig = { maxRetries: 3, initialInterval: 1000, jitterRatio: 0.5 };
  // Deprecated, but still accepted in 1.x
  const legacyPolicy: RetryPolicyConfig = { jitter: 100 };
  void legacyPolicy;
  const sse: HttpSseRequest = {
    method: 'GET',
    url: '/events',
    autoReconnect: true,
    retryPolicy,
    onEvent: (event: SseEvent) => event.data,
    onError: (error) => (error instanceof HttpError ? error.statusCode : 0),
  };
  client.sse(sse);

  // sse<T>() types the event data passed to onEvent
  client.sse<User>({
    method: 'GET',
    url: '/users/events',
    parseJson: true,
    onEvent: (event) => {
      const name: string | undefined = event.data?.name;
      void name;
    },
  });
  client.sse<User>({
    method: 'GET',
    url: '/users/events',
    parseJson: true,
    onEvent: (event) => {
      // @ts-expect-error data is User, so name is a string
      const wrong: number | undefined = event.data?.name;
      void wrong;
    },
  });
}

function errors(error: unknown): string | undefined {
  if (error instanceof HttpJsonParseError) return error.responseText;
  if (error instanceof HttpTimeoutError) return 'timeout';
  if (error instanceof HttpAbortError) return 'aborted';
  if (error instanceof HttpError) {
    const cause: unknown = error.cause;
    const headers: Headers | undefined = error.headers;
    void cause;
    void headers;
    return `${error.statusCode} ${error.method} ${error.url} ${error.statusText} ${error.responseBody}`;
  }
  return undefined;
}

function lowLevel() {
  const parser = new SseParser<User>({ parseJson: true });
  parser.onEvent = (event) => event.data?.name;
  parser.feedText('data: {"id":1,"name":"a"}\n\n');
  const delay: number = new RetryPolicy({ jitter: 0 }).getNextInterval();
  void delay;
  // Exported constants must keep their real types in the .d.ts (not `unknown`).
  const maxEventSize: number = DEFAULT_MAX_EVENT_SIZE;
  const maxRetries: number = RETRY_DEFAULTS.MAX_RETRIES;
  void maxEventSize;
  void maxRetries;
  return fetchHttp<User>({ method: 'GET', url: '/user' }, { baseUrl: 'https://api.example' });
}

const aliased: FetchquackClient = new FetchquackClient({ baseUrl: '/api' });
const sameClass: HttpClient = aliased;
void sameClass;

// Async iterators (1.2): the chunk type follows decodeToString, the event type follows T
async function iterators() {
  for await (const chunk of client.streamIterable({ method: 'GET', url: '/text', decodeToString: true })) {
    const text: string = chunk;
    void text;
  }
  for await (const chunk of client.streamIterable({ method: 'GET', url: '/bin' })) {
    const bytes: Uint8Array = chunk;
    void bytes;
  }
  for await (const event of client.sseIterable<User>({ method: 'GET', url: '/events', parseJson: true, autoReconnect: true })) {
    const user: User | undefined = event.data;
    void user;
  }
}

export { requests, streaming, errors, lowLevel, iterators };

// transport: (context, signal) => Promise<Response>
const transport: HttpTransport = async (context, signal) => {
  const aborted: boolean | undefined = signal?.aborted;
  return Response.json({ url: context.url, kind: context.kind, aborted });
};
new HttpClient({ transport });
// @ts-expect-error the transport must resolve a Response
new HttpClient({ transport: async () => ({ status: 200 }) });
