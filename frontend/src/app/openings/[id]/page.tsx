import type { Metadata } from "next";
import { notFound } from "next/navigation";
import type { PublicOpening } from "@/lib/api";
import { pageMetadata, SITE_URL } from "@/lib/seo";
import OpeningView from "./OpeningView";

// Server-side the backend may live at a different address than the browser
// uses (e.g. http://backend:8000 inside docker compose).
const API = process.env.INTERNAL_API_URL || process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000";

type Loaded = { opening: PublicOpening } | { missing: true } | { unreachable: true };

async function load(id: string): Promise<Loaded> {
  if (!/^\d{1,12}$/.test(id)) return { missing: true };
  try {
    // Cached for a minute: every visitor sees the same live posting.
    const res = await fetch(`${API}/api/openings/${id}/`, { next: { revalidate: 60 } });
    if (res.status === 404) return { missing: true };
    if (!res.ok) return { unreachable: true };
    return { opening: (await res.json()) as PublicOpening };
  } catch {
    return { unreachable: true };
  }
}

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const { id } = await params;
  const loaded = await load(id);
  if (!("opening" in loaded)) {
    return pageMetadata({ title: "Job opening", description: "A job opening on EvaluLabs.", path: `/openings/${id}`, noIndex: true });
  }
  const o = loaded.opening;
  return pageMetadata({
    title: `${o.title} at ${o.organization}`,
    description: `${o.title} at ${o.organization}${o.location ? `, ${o.location}` : ""}. Apply on EvaluLabs with your profile.`,
    path: `/openings/${o.id}`,
  });
}

// schema.org JobPosting, so search engines can list the opening as a job.
function jobPostingJsonLd(o: PublicOpening) {
  const remote = o.work_mode === "remote";
  return {
    "@context": "https://schema.org",
    "@type": "JobPosting",
    title: o.title,
    description: o.description,
    datePosted: o.published_at ?? undefined,
    employmentType: { full_time: "FULL_TIME", part_time: "PART_TIME", internship: "INTERN", contract: "CONTRACTOR" }[o.employment_type],
    hiringOrganization: { "@type": "Organization", name: o.organization },
    url: `${SITE_URL}/openings/${o.id}`,
    ...(remote
      ? { jobLocationType: "TELECOMMUTE", applicantLocationRequirements: { "@type": "Country", name: "India" } }
      : { jobLocation: { "@type": "Place", address: { "@type": "PostalAddress", addressLocality: o.location, addressCountry: "IN" } } }),
    ...(o.skills.length ? { skills: o.skills.join(", ") } : {}),
  };
}

export default async function OpeningPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const loaded = await load(id);
  if ("missing" in loaded) notFound();
  const opening = "opening" in loaded ? loaded.opening : null;
  return (
    <>
      {opening && (
        <script
          type="application/ld+json"
          // JSON.stringify output with "<" escaped cannot close the script tag.
          dangerouslySetInnerHTML={{ __html: JSON.stringify(jobPostingJsonLd(opening)).replace(/</g, "\\u003c") }}
        />
      )}
      <OpeningView id={Number(id)} initial={opening} />
    </>
  );
}
