import { recordActivity } from "./api";

const features = new Set([
  "tour_started", "tour_completed", "tour_skipped", "tailored_resume_downloaded",
  "resume_uploaded", "latex_resume_uploaded", "enterprise_talent_search",
  "enterprise_invite_sent", "enterprise_dashboard_viewed", "checkout_started",
]);

function pageName(path: string) {
  if (path === "/") return "home";
  if (/^\/enterprise\/(?:candidate|invite)(?:\/|$)/.test(path)) return "candidate_portal";
  if (/^\/enterprise\/talent(?:\/|$)/.test(path)) return "enterprise_talent";
  if (/^\/(?:candidate|candidate-portal|candidate-interview)(?:\/|$)/.test(path)) return "candidate_portal";
  const section = path.split("/")[1];
  if (["dashboard", "companies", "skills", "interview", "progress", "jobs", "profile", "pricing", "enterprise"].includes(section)) {
    return section;
  }
  if (["login", "register", "signup", "verify-email", "settings"].includes(section)) return "account";
  return "other";
}

function isProductPath(path: string) {
  return !/^\/(?:malik|analytics)(?:\/|$)/.test(path);
}

export function trackAccountPage(path: string) {
  if (isProductPath(path)) recordActivity("page_view", pageName(path));
}

export function trackAccountFeature(event: string) {
  if (features.has(event) && typeof window !== "undefined" && isProductPath(window.location.pathname)) {
    recordActivity("feature", event);
  }
}
