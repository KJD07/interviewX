import type { TourKey, User } from "@/lib/api";

export type Placement = "top" | "bottom" | "left" | "right";

/** Animated example scenes (components/tour/demos.tsx) for features a new user has no data for yet. */
export type DemoKey = "voice" | "results" | "progress" | "ats-check" | "ats-improve" | "recruiter-email" | "ent-report" | "ent-scoring" | "ent-topics" | "talent" | "ent-openings";

export interface TourStep {
  /** Stable id, used for analytics. */
  id: string;
  /** Page this step lives on; the tour navigates there first. */
  route: string;
  /** `data-tour` value of the element to highlight. Omit for a centred card. */
  target?: string;
  title: string;
  body: string;
  /** Preferred side for the card on desktop; flips when it doesn't fit. */
  placement?: Placement;
  /** Target lives in the sidebar, so the mobile drawer is opened for it. */
  sidebar?: boolean;
  /** Tour version that added this step (default 1). Drives "What's new" tours. */
  since?: number;
  /**
   * Show an animated example in the card. Use it where the live page is empty
   * for a new user (no interviews, scores or ATS results yet).
   */
  demo?: DemoKey;
  /** Hide the step for users who can't see the feature (e.g. plan-gated tabs). */
  when?: (user: User) => boolean;
}

export interface TourDef {
  key: TourKey;
  /**
   * Bump when steps are added or materially changed, and tag the new steps
   * with `since: <new version>`. Users who finished an older version are
   * offered a short tour of only those steps.
   */
  version: number;
  /** Shown in the welcome prompt. */
  title: string;
  intro: string;
  /** Pages that belong to this tour's app (prefix match). */
  paths: string[];
  /**
   * Don't auto-offer until the page calls `useTourReady(key)` — for tours
   * whose pages can render an empty/not-a-member state.
   */
  needsReady?: boolean;
  steps: TourStep[];
}
