/** Live mock-interview session — help chat must stay hidden here. */
export function isLiveInterviewPath(pathname: string): boolean {
  return /^\/interview\/[^/]+$/.test(pathname);
}

/** Staff admin UI (/malik/admin/…) — no help chat there. */
export function isAdminPath(pathname: string): boolean {
  return /^\/malik\/admin(\/|$)/.test(pathname);
}
