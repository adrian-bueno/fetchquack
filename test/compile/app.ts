/**
 * Program for the Bun native compilation check (`bun run test:compile`, Bun 1.5+).
 *
 * The runner runs it with `bun run`, then compiles it with `bun compile` (with and without `--trim`)
 * and runs the executables: every run must pass its own checks and print the same summary.
 * It starts its own server, so it needs no mock server and no network.
 */
import { HttpClient, HttpError, HttpTimeoutError, type SseEvent } from 'fetchquack';
import { authInterceptor } from 'fetchquack/interceptors/auth';
import { requestIdInterceptor } from 'fetchquack/interceptors/request-id';

const encoder = new TextEncoder();

const server = Bun.serve({
  port: 0,
  async fetch(request) {
    const { pathname, searchParams } = new URL(request.url);
    switch (pathname) {
      case '/json':
        return Response.json({ auth: request.headers.get('authorization'), requestId: request.headers.get('x-request-id') !== null });
      case '/echo':
        return new Response(await request.text(), { headers: { 'Content-Type': request.headers.get('content-type') ?? 'text/plain' } });
      case '/headers':
        return Response.json(Object.fromEntries(request.headers));
      case '/status':
        return new Response('failed', { status: Number(searchParams.get('code')) });
      case '/slow':
        await Bun.sleep(500);
        return new Response('late');
      case '/stream':
        return new Response(
          new ReadableStream({
            async start(controller) {
              for (const part of ['a', 'b', 'c']) {
                controller.enqueue(encoder.encode(part));
                await Bun.sleep(5);
              }
              controller.close();
            },
          })
        );
      case '/sse':
        return new Response('id: 1\ndata: {"n":1}\n\nevent: done\ndata: {"n":2}\n\n', { headers: { 'Content-Type': 'text/event-stream' } });
      default:
        return new Response('not found', { status: 404 });
    }
  },
});

const baseUrl = `http://localhost:${server.port}`;
const client = new HttpClient({
  baseUrl,
  globalInterceptors: [
    requestIdInterceptor({ allowedOrigins: [baseUrl] }),
    authInterceptor({ getToken: () => 'token', allowedOrigins: [baseUrl] }),
  ],
});

const summary: Record<string, unknown> = {};
const failures: string[] = [];
function check(name: string, actual: unknown, expected: unknown): void {
  summary[name] = actual;
  if (JSON.stringify(actual) !== JSON.stringify(expected))
    failures.push(`${name}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
}
async function rejection(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  return undefined;
}

try {
  // fetch() and the interceptors
  check('json', await client.fetch({ method: 'GET', url: '/json' }), { auth: 'Bearer token', requestId: true });
  check('post', await client.fetch({ method: 'POST', url: '/echo', body: { hello: 'aot' } }), { hello: 'aot' });
  check('text', await client.fetch({ method: 'GET', url: '/echo', responseType: 'text' }), '');
  const bytes = await client.fetch({ method: 'POST', url: '/echo', body: 'xyz', responseType: 'bytes' });
  check('bytes', [bytes instanceof Uint8Array, bytes.length], [true, 3]);
  const headers = await client.fetch<Record<string, string>>({
    method: 'GET',
    url: '/headers',
    headers: [['X-Pair', '1']],
    query: { q: 1 },
  });
  check('headersInit', headers['x-pair'], '1');

  // observe
  const response = await client.fetch<{ auth: string }>({ method: 'GET', url: '/json', observe: 'response' });
  check(
    'observeResponse',
    [response.status, response.data.auth, response.headers.get('content-type')?.startsWith('application/json')],
    [200, 'Bearer token', true]
  );
  const raw = await client.fetch({ method: 'POST', url: '/echo', body: 'raw!', observe: 'raw' });
  check('observeRaw', [raw instanceof Response, await raw.text()], [true, 'raw!']);

  // Progress path (fetch + ReadableStream on server runtimes)
  let progressEvents = 0;
  await client.fetch({
    method: 'POST',
    url: '/echo',
    body: { up: 1 },
    onUploadProgress: () => progressEvents++,
    onDownloadProgress: () => progressEvents++,
  });
  check('progress', progressEvents > 0, true);

  // Errors
  const statusError = await rejection(client.fetch({ method: 'GET', url: '/status?code=503' }));
  check('httpError', [statusError instanceof HttpError, (statusError as HttpError).statusCode], [true, 503]);
  const timeoutError = await rejection(client.fetch({ method: 'GET', url: '/slow', responseType: 'text', timeout: 50 }));
  check('timeout', timeoutError instanceof HttpTimeoutError, true);
  let attempts = 0;
  const retried = await rejection(
    client.fetch({ method: 'GET', url: '/status?code=503', retry: { maxRetries: 2, initialInterval: 1, onRetry: () => attempts++ } })
  );
  check('retry', [attempts, (retried as HttpError).statusCode], [2, 503]);

  // fetchStream(), its handle and the iterable
  let streamed = '';
  const handle = client.fetchStream({ method: 'GET', url: '/stream', decodeToString: true, onData: (chunk) => (streamed += chunk) });
  await handle.done;
  check('fetchStream', streamed, 'abc');
  let iterated = '';
  for await (const chunk of client.streamIterable({ method: 'GET', url: '/stream', decodeToString: true })) iterated += chunk;
  check('streamIterable', iterated, 'abc');

  // sse() and the iterable
  const events: SseEvent[] = [];
  await client.sse({ method: 'GET', url: '/sse', parseJson: true, onEvent: (event) => events.push(event) }).done;
  check(
    'sse',
    events.map((event) => [event.event ?? 'message', event.data]),
    [
      ['message', { n: 1 }],
      ['done', { n: 2 }],
    ]
  );
  const iteratedEvents: unknown[] = [];
  for await (const event of client.sseIterable({ method: 'GET', url: '/sse', parseJson: true })) iteratedEvents.push(event.data);
  check('sseIterable', iteratedEvents, [{ n: 1 }, { n: 2 }]);

  // ctx.kind and request metadata
  const kinds: string[] = [];
  const tracing = new HttpClient({
    baseUrl,
    globalInterceptors: [
      (ctx, next) => {
        kinds.push(`${ctx.kind}:${ctx.metadata?.tag}`);
        return next(ctx);
      },
    ],
  });
  await tracing.fetch({ method: 'GET', url: '/json', metadata: { tag: 1 } });
  await tracing.fetchStream({ method: 'GET', url: '/stream', metadata: { tag: 2 }, onData: () => {} }).done;
  await tracing.sse({ method: 'GET', url: '/sse', metadata: { tag: 3 }, onEvent: () => {} }).done;
  check('kindAndMetadata', kinds, ['fetch:1', 'stream:2', 'sse:3']);
} catch (error) {
  failures.push(`unexpected error: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`);
} finally {
  server.stop(true);
}

console.log(JSON.stringify(summary));
if (failures.length) {
  console.error(failures.join('\n'));
  process.exit(1);
}
