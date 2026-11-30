/**
 * True for requests to our own API (`/api` or `/api/...` on the app's origin).
 * Absolute URLs to another origin never match, so tokens and request ids stay on our API.
 */
export function isApiRequest(url: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(url, window.location.origin);
  } catch {
    return false;
  }
  if (parsed.origin !== window.location.origin) {
    return false;
  }
  return parsed.pathname === '/api' || parsed.pathname.startsWith('/api/');
}
