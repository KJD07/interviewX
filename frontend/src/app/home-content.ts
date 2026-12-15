import { FiBriefcase, FiCheckSquare, FiFileText, FiMic } from "react-icons/fi";
import { ATS_FREE_DAILY_LIMIT, PLANS } from "@/lib/plans";

/**
 * Homepage copy shared by the classic landing page (`/`) and the 3D desk
 * landing page (`/home`), so the two never drift apart.
 */

/* The candidate portal, in the order a job search actually happens. */
export const PORTAL_FEATURES = [
  {
    n: "01",
    title: "A profile from your resume",
    body: "Upload your resume once. Skills, experience, education and projects fill themselves in, ready to edit.",
  },
  {
    n: "02",
    title: "Live jobs, ranked for you",
    body: "Open roles from 1,100+ companies' own career boards, India-first, each with a match score against your profile.",
  },
  {
    n: "03",
    title: "Free ATS resume check",
    body: `Check your resume against any job. See the score breakdown, the keywords you match, the ones you're missing and what to add. ${ATS_FREE_DAILY_LIMIT} jobs a day, free.`,
    highlight: true,
  },
  {
    n: "04",
    title: "A copy-ready apply kit",
    body: "Your details as copy-ready fields beside the application form, in a panel that can float on top while you fill it in.",
  },
  {
    n: "05",
    title: "Every application, tracked",
    body: "Saved jobs and applications in one place, with status and notes. Add roles you found elsewhere too.",
  },
  {
    n: "06",
    title: "Practice for each role",
    body: "Questions likely for every job you track: the company's own bank, skill tracks and HR rounds, scored instantly.",
  },
];

export const INTERVIEW_FEATURES = [
  {
    title: "Questions from real insiders",
    body: "Curated by people working at that company, or candidates who interviewed there recently.",
    icon: "◆",
  },
  {
    title: "Verified contributors only",
    body: "Every contributor proves identity with a company email or offer letter. No anonymous guesswork.",
    icon: "◇",
  },
  {
    title: "Voice mode",
    body: "Speak your answers naturally. It listens, transcribes and responds in real time.",
    icon: "▲",
  },
  {
    title: "Honest, rubric-based scores",
    body: "Communication, technical depth and problem solving on a strict 0–10 scale, with feedback on what to fix.",
    icon: "△",
  },
];

export const STEPS = [
  { n: "01", title: "Upload your resume", body: "Your candidate profile builds itself, and powers job matching." },
  { n: "02", title: "Find jobs that fit", body: "Filter live roles by skill, location, experience and best match." },
  { n: "03", title: "Check, apply, track", body: "Run the ATS check, apply with the kit, and track every application." },
  { n: "04", title: "Practice & interview", body: "Rehearse that role's questions, then a full AI mock interview." },
];

export const STATS = [
  { label: "Live jobs from", value: "1,100+ career boards" },
  { label: "ATS resume checks", value: `${ATS_FREE_DAILY_LIMIT} jobs free every day` },
  { label: "AI mock interviews", value: `${PLANS.max.monthlyLimit} a month` },
  { label: "Price for candidates", value: "₹0 — no card needed" },
];

export const SHORTCUTS = [
  { title: "Live jobs", text: "Find roles ranked for your profile.", href: "/jobs", icon: FiBriefcase, tone: "bg-emerald-100 text-emerald-800" },
  { title: "ATS resume check", text: "Spot missing skills for each role.", href: "/jobs", icon: FiFileText, tone: "bg-amber-100 text-amber-800" },
  { title: "AI mock interviews", text: "Practise real company questions.", href: "/companies", icon: FiMic, tone: "bg-violet-100 text-violet-800" },
  { title: "Application tracker", text: "Follow each application to an offer.", href: "/profile?tab=applications", icon: FiCheckSquare, tone: "bg-indigo-100 text-indigo-800" },
];
