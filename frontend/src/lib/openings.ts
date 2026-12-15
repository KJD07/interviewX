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
