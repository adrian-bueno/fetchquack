import type { HttpHeadersInit } from './types';

/**
 * Case-insensitive helpers for the plain-object headers used in requests and interceptor contexts.
 * HTTP header names are case-insensitive, so `Content-Type` and `content-type` are the same header:
 * writing both would send it twice (fetch joins them as `a, b`).
 * @internal
 */

/**
 * Copies request headers given in any `HttpHeadersInit` form into a new plain object.
 * Plain objects and `[name, value]` pairs keep their casing (repeated names are joined with `, `, like `Headers`);
 * a `Headers` instance yields lowercase names.
 * @internal
 */
export function toHeaderRecord(init: HttpHeadersInit | undefined): Record<string, string> {
  if (!init) return {};
  if (Array.isArray(init)) {
    const headers: Record<string, string> = {};
    for (const [name, value] of init as ReadonlyArray<readonly [string, string]>) {
      const existing = findHeaderName(headers, name);
      if (existing === undefined) headers[name] = String(value);
      else headers[existing] = `${headers[existing]}, ${value}`;
    }
    return headers;
  }
  // A Headers instance (also from another realm or a polyfill): header values are strings, never functions
  if (typeof (init as Headers).forEach === 'function') {
    const headers: Record<string, string> = {};
    (init as Headers).forEach((value, name) => {
      headers[name] = value;
    });
    return headers;
  }
  return { ...(init as Record<string, string>) };
}

/**
 * Returns the key under which `name` is stored, ignoring case, or `undefined`.
 * @internal
 */
export function findHeaderName(headers: Record<string, string>, name: string): string | undefined {
  if (name in headers) return name;
  const lower = name.toLowerCase();
  return Object.keys(headers).find((key) => key.toLowerCase() === lower);
}

/**
 * Checks whether a header is set, ignoring case.
 * @internal
 */
export function hasHeader(headers: Record<string, string>, name: string): boolean {
  return findHeaderName(headers, name) !== undefined;
}

/**
 * Sets a header, replacing any existing value whatever its casing.
 * @internal
 */
export function setHeader(headers: Record<string, string>, name: string, value: string): void {
  deleteHeader(headers, name);
  headers[name] = value;
}

/**
 * Removes a header in every casing.
 * @internal
 */
export function deleteHeader(headers: Record<string, string>, name: string): void {
  const lower = name.toLowerCase();
  for (const key of Object.keys(headers)) {
    if (key.toLowerCase() === lower) delete headers[key];
  }
}
