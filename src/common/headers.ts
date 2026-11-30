/**
 * Case-insensitive helpers for the plain-object headers used in requests and interceptor contexts.
 * HTTP header names are case-insensitive, so `Content-Type` and `content-type` are the same header:
 * writing both would send it twice (fetch joins them as `a, b`).
 * @internal
 */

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
