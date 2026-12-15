/**
 * Where to send someone after signing in, signing up or verifying their email:
 * the `next` query parameter, when it's a path on this site. Resolving through
 * URL() also rejects "/\\evil.com" and "/<tab>/evil.com", which browsers
 * normalise to another site.
 */
export function getRedirectPath(next: string | null | undefined, fallback = "/dashboard") {
  if (!next || !next.startsWith("/") || typeof window === "undefined") return fallback;
  try {
    const url = new URL(next, window.location.origin);
    return url.origin === window.location.origin ? url.pathname + url.search + url.hash : fallback;
  } catch {
    return fallback;
  }
}

/** The current page's `?next=`, for pages that don't read search params themselves. */
export function nextFromLocation(fallback = "/dashboard") {
  if (typeof window === "undefined") return fallback;
  return getRedirectPath(new URLSearchParams(window.location.search).get("next"), fallback);
}

/** "?next=<path>" to carry a destination through sign-in / sign-up links, or "". */
export function nextQuery(path: string | null | undefined) {
  return path && path.startsWith("/") ? `?next=${encodeURIComponent(path)}` : "";
}
