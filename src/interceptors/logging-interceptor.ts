import type { HttpInterceptorFn, HttpInterceptorContext, HttpInterceptorNext } from '../common';

/**
 * ANSI color codes used for request IDs by default.
 * Each request gets the next color, so concurrent requests are easy to tell apart.
 */
export const DEFAULT_COLOR_PALETTE: readonly string[] = [
  '\x1b[36m', // Cyan
  '\x1b[35m', // Magenta
  '\x1b[33m', // Yellow
  '\x1b[32m', // Green
  '\x1b[34m', // Blue
  '\x1b[91m', // Bright Red
  '\x1b[92m', // Bright Green
  '\x1b[93m', // Bright Yellow
  '\x1b[94m', // Bright Blue
  '\x1b[95m', // Bright Magenta
  '\x1b[96m', // Bright Cyan
  '\x1b[31m', // Red
  '\x1b[90m', // Bright Black (Gray)
  '\x1b[97m', // Bright White
  '\x1b[36;1m', // Bold Cyan
  '\x1b[35;1m', // Bold Magenta
  '\x1b[33;1m', // Bold Yellow
  '\x1b[32;1m', // Bold Green
  '\x1b[34;1m', // Bold Blue
  '\x1b[91;1m', // Bold Bright Red
];
const RESET = '\x1b[0m';

/** Default maximum logged length (characters) of a request or response body. */
export const DEFAULT_MAX_BODY_LOG_LENGTH = 10_000;

let colorIndex = 0;

/** @internal */
function getNextColor(palette: readonly string[]): string {
  const color = palette[colorIndex % palette.length];
  colorIndex = (colorIndex + 1) % palette.length;
  return color;
}

/**
 * Reads an environment variable on Node.js, Bun and Deno (`undefined` in browsers or without permission).
 * @internal
 */
function readEnv(name: string): string | undefined {
  try {
    const env = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env;
    return env?.[name];
  } catch {
    return undefined;
  }
}

/**
 * Decides whether `colors: 'auto'` uses ANSI colors: never in browsers; `NO_COLOR` disables and
 * `FORCE_COLOR` enables them; otherwise only when stdout is a terminal.
 * @internal
 */
function supportsColor(): boolean {
  const g = globalThis as {
    document?: unknown;
    process?: { stdout?: { isTTY?: boolean } };
    Deno?: { stdout?: { isTerminal?: () => boolean }; noColor?: boolean };
  };
  // Browser consoles don't render ANSI escape codes
  if (typeof g.document !== 'undefined') return false;
  const noColor = readEnv('NO_COLOR');
  if (noColor !== undefined && noColor !== '') return false;
  const forceColor = readEnv('FORCE_COLOR');
  if (forceColor !== undefined) return forceColor !== '0' && forceColor !== 'false';
  try {
    if (g.Deno?.stdout?.isTerminal) return !g.Deno.noColor && g.Deno.stdout.isTerminal();
    return g.process?.stdout?.isTTY === true;
  } catch {
    return false;
  }
}

/**
 * Short unique request ID (crypto.randomUUID where available; it needs a secure context in browsers).
 * @internal
 */
function createRequestId(): string {
  const cryptoApi = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  if (typeof cryptoApi?.randomUUID === 'function') {
    try {
      return cryptoApi.randomUUID().slice(0, 8);
    } catch {
      // Not a secure context: fall through
    }
  }
  return Math.random().toString(36).slice(2, 10).padEnd(8, '0');
}

/**
 * Truncates long strings for logging.
 * @internal
 */
function truncateForLog(text: string, maxLength: number): string {
  return text.length > maxLength ? `${text.slice(0, maxLength)}… <${text.length - maxLength} more characters>` : text;
}

/**
 * Configuration for the logging interceptor.
 */
export interface LoggingInterceptorOptions {
  /** Log message prefix. @default '[HTTP]' */
  prefix?: string;

  /**
   * Request and response headers to mask in logs (values shown as '<secret>'), case-insensitive.
   * Replaces the default list when provided.
   * @default ['Authorization', 'Proxy-Authorization', 'Cookie', 'Set-Cookie', 'X-API-Key', 'X-XSRF-TOKEN', 'X-CSRF-Token']
   */
  secretHeaders?: string[];

  /** Filter to skip logging for certain requests */
  shouldSkipLogging?: (context: HttpInterceptorContext) => boolean;

  /**
   * ANSI colors for request IDs (each request gets the next color of `colorPalette`):
   * - `'auto'` (default): only when the output is a terminal (stdout is a TTY), never in browsers.
   *   `NO_COLOR` disables colors and `FORCE_COLOR` enables them.
   * - `true`: always; `false`: never.
   * @default 'auto'
   */
  colors?: boolean | 'auto';

  /**
   * ANSI escape codes used for request IDs, in order.
   * @default DEFAULT_COLOR_PALETTE
   * @example ['\x1b[36m', '\x1b[35m'] // cyan, magenta
   */
  colorPalette?: readonly string[];

  /**
   * Whether to colorize request IDs. Used when `colors` isn't set.
   * @deprecated Use `colors` (`true`/`false`/`'auto'`). `colorizeRequestId` will be removed in 2.0.
   */
  colorizeRequestId?: boolean;

  /**
   * Maximum logged length (characters) of a request or response body; longer bodies are truncated.
   * @default 10000
   */
  maxBodyLogLength?: number;

  /**
   * Whether to sanitize/hide request and response bodies in logs.
   * When true, bodies will be logged as '<sanitized>' to prevent
   * sensitive data (passwords, PII, tokens) from appearing in logs.
   * @default false
   */
  sanitizeBody?: boolean;

  /**
   * Transforms the URL before it is logged, e.g. to hide tokens in query strings.
   * @example (url) => url.replace(/token=[^&]+/, 'token=<secret>')
   */
  redactUrl?: (url: string) => string;

  /**
   * Transforms request and response bodies before they are logged (ignored when `sanitizeBody` is true),
   * e.g. to mask password fields. Must not mutate its input.
   */
  redactBody?: (body: unknown, direction: 'request' | 'response') => unknown;
}

/** Headers masked by default: credentials and session/CSRF tokens. */
export const DEFAULT_SECRET_HEADERS: readonly string[] = [
  'Authorization',
  'Proxy-Authorization',
  'Cookie',
  'Set-Cookie',
  'X-API-Key',
  'X-XSRF-TOKEN',
  'X-CSRF-Token',
];

/**
 * Creates a logging interceptor for debugging and monitoring HTTP traffic.
 *
 * Features:
 * - Unique request IDs (colorized in terminals) for easy tracking
 * - Automatic masking of sensitive headers
 * - Request/response timing
 * - Body sanitization option for security
 * - Smart handling of streaming responses
 * - The response is returned right away: the response body is logged once it has been read
 *
 * @param options - Configuration for logging behavior
 * @returns Configured interceptor function
 *
 * @example
 * ```typescript
 * // Basic logging
 * const client = new HttpClient({
 *   globalInterceptors: [loggingInterceptor()]
 * });
 *
 * // Production-safe logging (sanitized bodies)
 * const client = new HttpClient({
 *   globalInterceptors: [
 *     loggingInterceptor({
 *       prefix: '[API]',
 *       secretHeaders: ['Authorization', 'X-API-Key', 'Cookie'],
 *       sanitizeBody: true,
 *       shouldSkipLogging: (ctx) => ctx.url.includes('/health')
 *     })
 *   ]
 * });
 * ```
 *
 * **Log output example:**
 * ```
 * [HTTP] [1f2e3d4c] [REQ] { method: 'POST', url: '/api/users', ... }
 * [HTTP] [1f2e3d4c] [RES] { status: 201, duration: '45ms', ... }
 * ```
 */
export function loggingInterceptor(options: LoggingInterceptorOptions = {}): HttpInterceptorFn {
  const prefix = options.prefix || '[HTTP]';
  const secretHeaders = options.secretHeaders || DEFAULT_SECRET_HEADERS;
  const redactUrl = options.redactUrl ?? ((url: string) => url);
  const redactBody = options.redactBody ?? ((body: unknown) => body);
  const shouldSkipLogging = options.shouldSkipLogging || (() => false);
  const colorMode = options.colors ?? options.colorizeRequestId ?? 'auto';
  const useColors = colorMode === 'auto' ? supportsColor() : colorMode;
  const palette = options.colorPalette && options.colorPalette.length > 0 ? options.colorPalette : DEFAULT_COLOR_PALETTE;
  const sanitizeBody = options.sanitizeBody ?? false;
  const maxBodyLogLength = options.maxBodyLogLength ?? DEFAULT_MAX_BODY_LOG_LENGTH;
  // Caps the logged size (after redaction): long strings are truncated, large objects are logged as truncated JSON
  const logBody = (body: unknown): unknown => {
    if (typeof body === 'string') return truncateForLog(body, maxBodyLogLength);
    if (Array.isArray(body) || (body !== null && typeof body === 'object' && body.constructor === Object)) {
      try {
        const json = JSON.stringify(body);
        if (json.length > maxBodyLogLength) return truncateForLog(json, maxBodyLogLength);
      } catch {
        // Not serializable (e.g. circular): log as-is
      }
    }
    return body;
  };

  // Normalize secret headers to lowercase for case-insensitive comparison
  const normalizedSecretHeaders = secretHeaders.map((h) => h.toLowerCase());

  return async (context: HttpInterceptorContext, next: HttpInterceptorNext) => {
    if (shouldSkipLogging(context)) {
      return next(context);
    }

    // Generate a unique request ID for tracking and assign a color
    const requestId = createRequestId();
    const color = useColors ? getNextColor(palette) : '';
    const reset = useColors ? RESET : '';
    const coloredRequestId = `${color}[${requestId}]${reset}`;
    const startTime = Date.now();

    // Masks secret headers (request and response), case-insensitively
    const maskHeaders = (entries: Iterable<[string, string]>): Record<string, string> => {
      const masked: Record<string, string> = {};
      for (const [key, value] of entries) {
        masked[key] = normalizedSecretHeaders.includes(key.toLowerCase()) ? '<secret>' : value;
      }
      return masked;
    };

    console.log(`${prefix} ${coloredRequestId} [REQ]`, {
      method: context.method,
      url: redactUrl(context.url),
      headers: maskHeaders(Object.entries(context.headers)),
      body: sanitizeBody ? '<sanitized>' : logBody(redactBody(context.body, 'request')),
    });

    try {
      const response = await next(context);
      const duration = Date.now() - startTime;

      // Check if this is a streaming request (fetchStream/sse)
      // Contexts built by hand may have no kind: fall back to the deprecated flag
      const isStreaming = context.kind ? context.kind !== 'fetch' : context.metadata?.streaming === true;

      const logResponse = (body: unknown) => {
        console.log(`${prefix} ${coloredRequestId} [RES]`, {
          status: response.status,
          statusText: response.statusText,
          duration: `${duration}ms`,
          ok: response.ok,
          headers: maskHeaders(response.headers as unknown as Iterable<[string, string]>),
          body,
        });
      };

      if (!response.response?.body) {
        logResponse(undefined);
      } else if (sanitizeBody) {
        logResponse('<sanitized>');
      } else if (isStreaming) {
        // Don't read streaming responses to avoid consuming the stream
        logResponse('<stream>');
      } else {
        // Read a clone in the background: the response is returned right away instead of
        // waiting for the whole body, and the [RES] line is logged once the body has arrived
        const contentType = response.headers.get('content-type') || '';
        if (contentType.includes('application/json') || contentType.includes('text/')) {
          response.response
            .clone()
            .text()
            .then(
              (text) => {
                let body: unknown = text;
                if (contentType.includes('application/json')) {
                  try {
                    body = JSON.parse(text);
                  } catch {
                    // Not valid JSON: log the text
                  }
                }
                logResponse(logBody(redactBody(body, 'response')));
              },
              () => logResponse('<unreadable>')
            );
        } else {
          logResponse('<binary>');
        }
      }

      return response;
    } catch (error) {
      const duration = Date.now() - startTime;
      console.error(`${prefix} ${coloredRequestId} [ERR]`, {
        duration: `${duration}ms`,
        error,
      });
      throw error;
    }
  };
}
