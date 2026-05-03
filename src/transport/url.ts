/**
 * Lightweight URL parts extraction. Avoids allocating a URL object on
 * the hot path.
 */

export function pickPath(url: string): string {
  const schemeEnd = url.indexOf("://");
  if (schemeEnd === -1) return "/";
  const pathStart = url.indexOf("/", schemeEnd + 3);
  if (pathStart === -1) return "/";
  const queryStart = url.indexOf("?", pathStart);
  if (queryStart === -1) return url.slice(pathStart);
  return url.slice(pathStart, queryStart);
}

export function pickQuery(url: string): string {
  const at = url.indexOf("?");
  return at === -1 ? "" : url.slice(at);
}

export function pathMatchesRoute(pathname: string, route: string): boolean {
  if (pathname === route) return true;
  return pathname.startsWith(`${route}/`);
}
