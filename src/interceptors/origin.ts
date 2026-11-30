/**
 * Origin helpers shared by the credential interceptors (auth, csrf).
 * Bundled into each interceptor entry point; not part of the public API.
 * @internal
 */

/** An allowed origin: an exact origin string ("https://api.example.com") or a RegExp tested against the origin. */
export type OriginMatcher = string | RegExp;

/** Base URL of the current page, if any (browsers). */
function pageBase(): string | undefined {
  if (typeof document !== 'undefined' && document.baseURI) return document.baseURI;
  if (typeof location !== 'undefined' && location.href) return location.href;
  return undefined;
}

/**
 * Resolves the origin a request URL points to. Relative URLs resolve against the current page.
 * Returns `null` for URLs that cannot be resolved.
 */
export function requestOrigin(url: string): string | null {
  try {
    return new URL(url, pageBase()).origin;
  } catch {
    return null;
  }
}

/** True when the URL is relative or points to the origin of the current page. */
export function isSameOrigin(url: string): boolean {
  if (!/^[a-z][a-z\d+\-.]*:/i.test(url) && !url.startsWith('//')) return true; // relative URL
  if (typeof location === 'undefined') return false;
  return requestOrigin(url) === location.origin;
}

/** True when the URL's origin matches one of the allowed origins. */
export function matchesOrigin(url: string, allowed: readonly OriginMatcher[]): boolean {
  const origin = requestOrigin(url);
  if (!origin) return false;
  return allowed.some((matcher) => {
    if (matcher instanceof RegExp) return matcher.test(origin);
    try {
      return new URL(matcher).origin === origin;
    } catch {
      return matcher === origin;
    }
  });
}
