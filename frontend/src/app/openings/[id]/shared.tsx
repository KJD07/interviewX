import type { Metadata } from "next";
import { notFound, permanentRedirect } from "next/navigation";
import type { PublicOpening } from "@/lib/api";
import { openingIdParam, openingPath } from "@/lib/openings";
import { pageMetadata, SITE_URL } from "@/lib/seo";
import { SERVER_API_URL as API } from "@/lib/serverApi";
import OpeningView from "./OpeningView";

type Loaded = { opening: PublicOpening } | { missing: true } | { unreachable: true };

async function load(id: number | null): Promise<Loaded> {
  if (id == null) return { missing: true };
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

export async function openingMetadata(idParam: string): Promise<Metadata> {
  const loaded = await load(openingIdParam(idParam));
  if (!("opening" in loaded)) {
    return pageMetadata({ title: "Job opening", description: "A job opening on EvaluLabs.", path: "/openings", noIndex: true });
  }
  const o = loaded.opening;
  return pageMetadata({
    title: `${o.title} at ${o.organization}`,
    description: `${o.title} at ${o.organization}${o.location ? `, ${o.location}` : ""}. Apply on EvaluLabs with your profile.`,
    path: openingPath(o),
  });
}

const escapeHtml = (text: string) =>
  text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** Google wants the description as HTML: blank lines become paragraphs, single line breaks <br>. */
function descriptionHtml(text: string) {
  return text
    .trim()
    .split(/\n\s*\n/)
    .map((para) => `<p>${escapeHtml(para.trim()).replace(/\n/g, "<br>")}</p>`)
    .join("");
}

// schema.org JobPosting, so search engines can list the opening as a job
// (Google's job search). Country is only stated when the location names it.
function jobPostingJsonLd(o: PublicOpening) {
  const remote = o.work_mode === "remote";
  const inIndia = o.country_code === "IN";
  return {
    "@context": "https://schema.org",
    "@type": "JobPosting",
    title: o.title,
    description: descriptionHtml(o.description),
    identifier: { "@type": "PropertyValue", name: o.organization, value: String(o.id) },
    datePosted: o.published_at ?? undefined,
    validThrough: o.valid_through ?? undefined,
    employmentType: { full_time: "FULL_TIME", part_time: "PART_TIME", internship: "INTERN", contract: "CONTRACTOR" }[o.employment_type],
    hiringOrganization: { "@type": "Organization", name: o.organization },
    url: `${SITE_URL}${openingPath(o)}`,
    ...(remote
      ? {
          jobLocationType: "TELECOMMUTE",
          ...(inIndia ? { applicantLocationRequirements: { "@type": "Country", name: "India" } } : {}),
        }
      : {
          jobLocation: {
            "@type": "Place",
            address: {
              "@type": "PostalAddress",
              addressLocality: o.location,
              ...(inIndia ? { addressCountry: "IN" } : {}),
            },
          },
        }),
    ...(o.skills.length ? { skills: o.skills.join(", ") } : {}),
  };
}

/**
 * The public opening at /openings/<id>/<words>. Any other spelling of the URL
 * (the bare "/openings/<id>", or words from before a rename) redirects there.
 */
export async function OpeningPage({ idParam, requestedPath }: { idParam: string; requestedPath: string }) {
  const id = openingIdParam(idParam);
  const loaded = await load(id);
  if ("missing" in loaded) notFound();
  const opening = "opening" in loaded ? loaded.opening : null;
  if (opening && openingPath(opening) !== requestedPath) permanentRedirect(openingPath(opening));
  return (
    <>
      {opening && (
        <script
          type="application/ld+json"
          // JSON.stringify output with "<" escaped cannot close the script tag.
          dangerouslySetInnerHTML={{ __html: JSON.stringify(jobPostingJsonLd(opening)).replace(/</g, "\\u003c") }}
        />
      )}
      <OpeningView id={id!} initial={opening} />
    </>
  );
}
