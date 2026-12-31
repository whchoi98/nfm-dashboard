// Where a login leads to afterwards: a link in a message opens the incident, not the home (ADR-021).
// The value comes from the address, so anybody can write anything into it.
const BASE = 'https://dashboard.invalid';
const MAX = 512;
/** Not a page: an API call could log out again, and the login would lead to itself. */
const NO_PAGE = /^\/(api|login)(\/|$)/;

/** The path when it is one of this dashboard, else the home. */
export function returnPath(value: string | null | undefined): string {
  if (!value?.startsWith('/') || value.length > MAX || /[\\\p{Cc}]/u.test(value)) return '/';
  try {
    const url = new URL(value, BASE);
    const path = `${url.pathname}${url.search}${url.hash}`;
    // `/.//evil` only becomes two slashes, and so another site, once its dots are resolved.
    if (url.origin !== BASE || path.startsWith('//') || NO_PAGE.test(decodeURIComponent(url.pathname))) return '/';
    return path;
  } catch {
    return '/';
  }
}

/** `/login` or `/api/auth/login` with the target, which is left out for the home. */
export function withNext(path: string, next: string): string {
  return next === '/' ? path : `${path}${path.includes('?') ? '&' : '?'}next=${encodeURIComponent(next)}`;
}
