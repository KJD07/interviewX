"use client";
// Product tours: which tour is running, which step, and when to offer one.
//
// Mounted once in the root layout (not in AppShell, which every page mounts
// afresh) so a tour survives the page changes it drives. Progress is saved
// through AuthContext.recordTour → User.tour_state on the server, with the
// `ix_user` snapshot (+ lib/tours/cache.ts) as the instant local copy.

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { useAuth } from "@/context/AuthContext";
import type { TourKey, TourStatus } from "@/lib/api";
import { trackEvent } from "@/lib/posthog";
import { TOURS, isTourKey, stepsFor, tourForPath, type TourDef, type TourStep } from "@/lib/tours";
import TourOverlay from "@/components/tour/TourOverlay";
import TourPrompt from "@/components/tour/TourPrompt";

/** full = the whole tour; page = only the current page's steps; new = steps added since the user's version. */
export type TourMode = "full" | "page" | "new";

interface ActiveTour {
  def: TourDef;
  steps: TourStep[];
  index: number;
  mode: TourMode;
}

export interface TourOffer {
  def: TourDef;
  kind: "intro" | "new";
  steps: TourStep[];
}

interface TourContextValue {
  active: ActiveTour | null;
  step: TourStep | null;
  offer: TourOffer | null;
  /** True while the current step points at the sidebar (AppShell opens the mobile drawer). */
  sidebarFocus: boolean;
  start: (key: TourKey, opts?: { mode?: TourMode; fromStep?: number }) => void;
  next: () => void;
  back: () => void;
  /** Close the running tour early. */
  skip: () => void;
  acceptOffer: () => void;
  declineOffer: () => void;
  /** Pages call this (via useTourReady) once they've loaded enough to be toured. */
  setReady: (key: TourKey, ready: boolean) => void;
  /** The tour for the current page plus how far the user got, for the help menu. */
  pageTour: { def: TourDef; pageSteps: number; resumeFrom: number | null } | null;
}

const TourContext = createContext<TourContextValue | null>(null);

const OFFER_DELAY_MS = 900;

export function TourProvider({ children }: { children: React.ReactNode }) {
  const { user, loading, recordTour } = useAuth();
  const router = useRouter();
  const pathname = usePathname() ?? "";
  const [active, setActive] = useState<ActiveTour | null>(null);
  const [offer, setOffer] = useState<TourOffer | null>(null);
  const [ready, setReadyState] = useState<Partial<Record<TourKey, boolean>>>({});
  const [isMobile, setIsMobile] = useState(false);
  // Offer each tour at most once per page session, whatever the answer.
  const offered = useRef(new Set<TourKey>());

  useEffect(() => {
    const mq = window.matchMedia("(max-width: 767px)");
    const update = () => setIsMobile(mq.matches);
    update();
    mq.addEventListener("change", update);
    return () => mq.removeEventListener("change", update);
  }, []);

  const entryFor = useCallback((key: TourKey) => user?.tour_state?.[key], [user]);

  // Write the outcome, without ever downgrading a completed tour to
  // started/skipped (e.g. someone replays it and closes it halfway).
  const save = useCallback(
    (def: TourDef, status: TourStatus, step: number, version = def.version) => {
      const prev = entryFor(def.key);
      if (status !== "completed" && prev?.status === "completed" && prev.version >= version) return;
      recordTour(def.key, { status, version, step });
    },
    [entryFor, recordTour]
  );

  const start = useCallback<TourContextValue["start"]>(
    (key, opts = {}) => {
      const def = TOURS[key];
      const mode = opts.mode ?? "full";
      let steps = stepsFor(def, user);
      if (mode === "page") steps = steps.filter((s) => s.route === pathname);
      if (mode === "new") {
        const seen = entryFor(key)?.version ?? 0;
        steps = steps.filter((s) => (s.since ?? 1) > seen);
      }
      if (steps.length === 0) return;
      const index = Math.min(Math.max(opts.fromStep ?? 0, 0), steps.length - 1);
      offered.current.add(key);
      setOffer(null);
      setActive({ def, steps, index, mode });
      if (mode === "full") save(def, "started", index);
      trackEvent("tour_started", { tour: key, mode, from_step: index, steps: steps.length });
    },
    [user, pathname, entryFor, save]
  );

  const finish = useCallback(
    (tour: ActiveTour, completed: boolean) => {
      const { def, index, mode, steps } = tour;
      setActive(null);
      if (completed) {
        if (mode !== "page") save(def, "completed", index);
        trackEvent("tour_completed", { tour: def.key, mode, steps: steps.length });
      } else {
        if (mode === "full") save(def, "skipped", index);
        // Closing a "what's new" tour still counts as having seen this version.
        if (mode === "new") {
          const prev = entryFor(def.key);
          save(def, prev?.status ?? "skipped", prev?.step ?? 0);
        }
        trackEvent("tour_skipped", { tour: def.key, mode, at_step: index, step_id: steps[index]?.id });
      }
    },
    [save, entryFor]
  );

  const next = useCallback(() => {
    if (!active) return;
    if (active.index >= active.steps.length - 1) finish(active, true);
    else setActive({ ...active, index: active.index + 1 });
  }, [active, finish]);

  const back = useCallback(() => {
    if (!active || active.index === 0) return;
    setActive({ ...active, index: active.index - 1 });
  }, [active]);

  const skip = useCallback(() => {
    if (active) finish(active, false);
  }, [active, finish]);

  const step = active ? active.steps[active.index] : null;

  // Drive navigation: when a step lives on another page, go there.
  const stepRoute = step?.route;
  useEffect(() => {
    if (stepRoute && pathname !== stepRoute) router.push(stepRoute);
    // Only on step change — not when the user navigates themselves.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active?.def.key, active?.index]);

  // If the user leaves the tour's app (back button, logo, sign-out), close it.
  useEffect(() => {
    if (!active) return;
    if (!user || !active.def.paths.some((p) => pathname === p || pathname.startsWith(p + "/"))) {
      finish(active, false);
    }
  }, [pathname, user, active, finish]);

  useEffect(() => {
    if (step) trackEvent("tour_step_viewed", { tour: active?.def.key, step_id: step.id, index: active?.index });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step?.id, active?.def.key]);

  // `?tour=candidate|enterprise|page` starts a tour from any link (emails, support chat).
  useEffect(() => {
    if (loading || !user) return;
    const params = new URLSearchParams(window.location.search);
    const wanted = params.get("tour");
    if (!wanted) return;
    params.delete("tour");
    const qs = params.toString();
    window.history.replaceState(null, "", `${pathname}${qs ? `?${qs}` : ""}${window.location.hash}`);
    const pageDef = tourForPath(pathname);
    if (wanted === "page" && pageDef) start(pageDef.key, { mode: "page" });
    else if (isTourKey(wanted)) start(wanted);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pathname, loading, user?.id]);

  // Auto-offer: first visit to an app with no record for its tour, or a newer
  // tour version with new steps.
  useEffect(() => {
    if (loading || !user || active || offer) return;
    const def = tourForPath(pathname);
    if (!def || offered.current.has(def.key)) return;
    if (def.needsReady && !ready[def.key]) return;
    const entry = user.tour_state?.[def.key];
    let candidate: TourOffer | null = null;
    if (!entry) {
      candidate = { def, kind: "intro", steps: stepsFor(def, user) };
    } else if (entry.version < def.version) {
      const fresh = stepsFor(def, user).filter((s) => (s.since ?? 1) > entry.version);
      if (fresh.length > 0) candidate = { def, kind: "new", steps: fresh };
    }
    if (!candidate) return;
    const chosen = candidate;
    const timer = window.setTimeout(() => {
      offered.current.add(def.key);
      setOffer(chosen);
      trackEvent("tour_offer_shown", { tour: def.key, kind: chosen.kind });
    }, OFFER_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [loading, user, pathname, active, offer, ready]);

  // Drop a pending offer when the user moves to another app.
  useEffect(() => {
    if (offer && tourForPath(pathname)?.key !== offer.def.key) setOffer(null);
  }, [pathname, offer]);

  const acceptOffer = useCallback(() => {
    if (!offer) return;
    start(offer.def.key, { mode: offer.kind === "new" ? "new" : "full" });
  }, [offer, start]);

  const declineOffer = useCallback(() => {
    if (!offer) return;
    const { def, kind } = offer;
    setOffer(null);
    if (kind === "intro") save(def, "skipped", 0);
    else {
      const prev = entryFor(def.key);
      save(def, prev?.status ?? "skipped", prev?.step ?? 0);
    }
    trackEvent("tour_offer_declined", { tour: def.key, kind });
  }, [offer, save, entryFor]);

  const setReady = useCallback((key: TourKey, value: boolean) => {
    setReadyState((prev) => (prev[key] === value ? prev : { ...prev, [key]: value }));
  }, []);

  const pageTour = useMemo<TourContextValue["pageTour"]>(() => {
    const def = tourForPath(pathname);
    if (!def) return null;
    const steps = stepsFor(def, user);
    const entry = user?.tour_state?.[def.key];
    const resumable =
      entry && entry.status !== "completed" && entry.version === def.version && entry.step > 0 && entry.step < steps.length;
    return {
      def,
      pageSteps: steps.filter((s) => s.route === pathname).length,
      resumeFrom: resumable ? entry.step : null,
    };
  }, [pathname, user]);

  const value: TourContextValue = {
    active,
    step,
    offer,
    sidebarFocus: !!(step?.sidebar && isMobile),
    start,
    next,
    back,
    skip,
    acceptOffer,
    declineOffer,
    setReady,
    pageTour,
  };

  return (
    <TourContext.Provider value={value}>
      {children}
      {active && step && <TourOverlay />}
      {!active && offer && <TourPrompt />}
    </TourContext.Provider>
  );
}

export function useTour(): TourContextValue {
  const ctx = useContext(TourContext);
  if (!ctx) throw new Error("useTour must be used within <TourProvider>");
  return ctx;
}

/** Mark a tour as safe to auto-offer once the page has what it needs (e.g. an org). */
export function useTourReady(key: TourKey, ready: boolean) {
  const { setReady } = useTour();
  useEffect(() => {
    setReady(key, ready);
    return () => setReady(key, false);
  }, [key, ready, setReady]);
}
