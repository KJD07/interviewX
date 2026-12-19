/**
 * Backend address for server-side fetches (server components, sitemap.xml).
 * Server-side the backend may live at a different address than the browser
 * uses (e.g. http://backend:8000 inside docker compose).
 */
export const SERVER_API_URL =
  process.env.INTERNAL_API_URL || process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000";
