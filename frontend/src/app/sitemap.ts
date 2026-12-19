import type { MetadataRoute } from "next";
import { openingPath } from "@/lib/openings";
import { canonicalUrl } from "@/lib/seo";
import { SERVER_API_URL } from "@/lib/serverApi";

/** Rebuilt at most once an hour, so new and closed job openings show up. */
export const revalidate = 3600;

/** Public, indexable routes. Keep in sync with the disallow list in robots.ts. */
const ROUTES: { path: string; priority: number; changeFrequency: MetadataRoute.Sitemap[number]["changeFrequency"] }[] = [
  { path: "/", priority: 1.0, changeFrequency: "weekly" },
  { path: "/companies", priority: 0.9, changeFrequency: "weekly" },
  { path: "/skills", priority: 0.9, changeFrequency: "weekly" },
  { path: "/blogs/what-is-an-ai-interview-platform", priority: 0.8, changeFrequency: "monthly" },
  { path: "/blogs/ai-technical-interview", priority: 0.8, changeFrequency: "monthly" },
  { path: "/blogs/ai-coding-interview", priority: 0.8, changeFrequency: "monthly" },
  { path: "/blogs/interview-proctoring", priority: 0.8, changeFrequency: "monthly" },
  { path: "/enterprise", priority: 0.9, changeFrequency: "weekly" },
  { path: "/pricing", priority: 0.7, changeFrequency: "monthly" },
  { path: "/about", priority: 0.7, changeFrequency: "monthly" },
  { path: "/register", priority: 0.5, changeFrequency: "monthly" },
  { path: "/contact", priority: 0.4, changeFrequency: "yearly" },
  { path: "/terms", priority: 0.3, changeFrequency: "yearly" },
  { path: "/privacy", priority: 0.3, changeFrequency: "yearly" },
  { path: "/refund", priority: 0.3, changeFrequency: "yearly" },
  { path: "/cancellation", priority: 0.3, changeFrequency: "yearly" },
];

type LiveOpening = { id: number; title: string; organization: string; updated_at: string };

/**
 * Organizations' live job openings (GET /api/openings/), so search engines
 * can find each posting's public page and list it as a job. Closed openings
 * drop out on the next rebuild (their page then returns 404). If the backend
 * can't be reached, the sitemap is served without them rather than failing.
 */
async function liveOpenings(): Promise<MetadataRoute.Sitemap> {
  try {
    const res = await fetch(`${SERVER_API_URL}/api/openings/`, {
      next: { revalidate },
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) return [];
    const { results } = (await res.json()) as { results: LiveOpening[] };
    return results.map((o) => ({
      url: canonicalUrl(openingPath(o)),
      lastModified: new Date(o.updated_at),
      changeFrequency: "daily",
      priority: 0.6,
    }));
  } catch {
    return [];
  }
}

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const lastModified = new Date();
  const pages = ROUTES.map(({ path, priority, changeFrequency }) => ({
    url: canonicalUrl(path),
    lastModified,
    changeFrequency,
    priority,
  }));
  return [...pages, ...(await liveOpenings())];
}
