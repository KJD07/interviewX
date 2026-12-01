import type { TourKey, User } from "@/lib/api";
import { candidateTour } from "./candidate";
import { enterpriseTour } from "./enterprise";
import type { TourDef, TourStep } from "./types";

export type { TourDef, TourStep, Placement, DemoKey } from "./types";

// Every key here must also be in TOUR_KEYS in backend/apps/accounts/serializers.py.
export const TOURS: Record<TourKey, TourDef> = {
  candidate: candidateTour,
  enterprise: enterpriseTour,
};

const onPath = (pathname: string, base: string) => pathname === base || pathname.startsWith(base + "/");

/** The tour whose app this page belongs to, if any. */
export function tourForPath(pathname: string): TourDef | null {
  return Object.values(TOURS).find((t) => t.paths.some((p) => onPath(pathname, p))) ?? null;
}

/** Steps this user can see (plan-gated tabs removed). */
export function stepsFor(def: TourDef, user: User | null): TourStep[] {
  return def.steps.filter((s) => !s.when || (user ? s.when(user) : false));
}

export function isTourKey(value: string | null): value is TourKey {
  return !!value && value in TOURS;
}
