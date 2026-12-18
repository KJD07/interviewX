import type { EmploymentType, OpeningQuestionType, OpeningWorkMode } from "@/lib/api";

export const WORK_MODE_LABEL: Record<Exclude<OpeningWorkMode, "">, string> = {
  remote: "Remote",
  hybrid: "Hybrid",
  onsite: "On-site",
};

export const EMPLOYMENT_LABEL: Record<EmploymentType, string> = {
  full_time: "Full-time",
  part_time: "Part-time",
  internship: "Internship",
  contract: "Contract",
};

export const QUESTION_TYPE_LABEL: Record<OpeningQuestionType, string> = {
  short: "Short text",
  long: "Long text",
  yes_no: "Yes / No",
  choice: "Single choice",
  number: "Number",
};

export function experienceLabel(min: number | null, max: number | null) {
  if (min == null && max == null) return "";
  if (min != null && max != null) return min === max ? `${min} yrs` : `${min}–${max} yrs`;
  return min != null ? `${min}+ yrs` : `Up to ${max} yrs`;
}

/** Location · work mode · employment type · experience, skipping blanks. */
export function openingFacts(o: {
  location: string; work_mode: OpeningWorkMode; employment_type: EmploymentType;
  exp_min: number | null; exp_max: number | null;
}) {
  return [
    o.location,
    o.work_mode ? WORK_MODE_LABEL[o.work_mode] : "",
    EMPLOYMENT_LABEL[o.employment_type],
    experienceLabel(o.exp_min, o.exp_max),
  ].filter(Boolean);
}

/**
 * Words for a public opening's URL: "senior-backend-engineer-at-acme".
 * The page lives at /openings/<id>/<words>; only the id is looked up, so a
 * renamed opening's old links still resolve (and redirect to the new words).
 * Keep in step with `opening_slug` in backend/apps/enterprise/openings.py.
 */
export function openingSlug(o: { title: string; organization: string }) {
  return `${o.title} at ${o.organization}`
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80)
    .replace(/-+$/, "");
}

/** "/openings/42/senior-backend-engineer-at-acme" (just "/openings/42" if the title has no latin letters or digits). */
export function openingPath(o: { id: number; title: string; organization: string }) {
  const words = openingSlug(o);
  return words ? `/openings/${o.id}/${words}` : `/openings/${o.id}`;
}

/** The opening id from the URL's first segment; null if it isn't one. */
export function openingIdParam(segment: string): number | null {
  return /^\d{1,12}$/.test(segment) ? Number(segment) : null;
}
