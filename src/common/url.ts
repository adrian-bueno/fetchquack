import type { HttpQueryParams } from './types';

/** `scheme:` (http:, https:, data:, blob:...) or protocol-relative `//host`. @internal */
const ABSOLUTE_URL = /^([a-z][a-z\d+\-.]*:|\/\/)/i;

/**
 * Builds the URL a request is sent to:
 * 1. A relative `url` is appended to `baseUrl` (absolute URLs ignore it). Exactly one `/` joins them.
 * 2. `query` parameters are appended (`?` or `&`), before any `#fragment`.
 *
 * @example
 * ```typescript
 * buildUrl('https://api.example.com/v1/', '/users', { page: 2 }); // 'https://api.example.com/v1/users?page=2'
 * ```
 * @internal
 */
export function buildUrl(baseUrl: string | undefined, url: string, query?: HttpQueryParams): string {
    let result = url;
    if (baseUrl && !ABSOLUTE_URL.test(url)) {
        result = url ? `${baseUrl.replace(/\/+$/, '')}/${url.replace(/^\/+/, '')}` : baseUrl;
    }
    if (!query) return result;

    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(query)) {
        const values = Array.isArray(value) ? value : [value];
        for (const item of values) {
            if (item !== null && item !== undefined) params.append(key, String(item));
        }
    }
    const search = params.toString();
    if (!search) return result;

    const hashIndex = result.indexOf('#');
    const hash = hashIndex === -1 ? '' : result.slice(hashIndex);
    const path = hashIndex === -1 ? result : result.slice(0, hashIndex);
    const separator = !path.includes('?') ? '?' : /[?&]$/.test(path) ? '' : '&';
    return `${path}${separator}${search}${hash}`;
}
