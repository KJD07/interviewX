"use client";
// Spotlight + step card for the running tour (see context/TourContext.tsx).
//
// The highlighted element is found by its `data-tour` attribute. Until it
// shows up (page change, data loading) the screen just dims; if it hasn't
// appeared after TARGET_TIMEOUT_MS the step is shown as a centred card so the
// tour never gets stuck on an empty state. A full-screen layer swallows
// clicks, so the tour can only point at features, never trigger them.

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { usePathname } from "next/navigation";
import { useTour } from "@/context/TourContext";
import type { Placement } from "@/lib/tours";

const TARGET_TIMEOUT_MS = 5000;
const PAD = 6; // spotlight padding around the target
const GAP = 14; // space between spotlight and card
const MARGIN = 12; // keep the card this far inside the viewport
const CARD_W = 340;
const DEMO_CARD_W = 460; // wider card when the step shows an animated example

// Demo scenes (framer-motion) load only when a step needs one.
const TourDemo = dynamic(() => import("./demos"), {
  ssr: false,
  loading: () => <div className="h-[244px] rounded-[12px]" style={{ background: "var(--surface-2)" }} />,
});
const DIM = "rgba(20, 19, 15, 0.55)";

type Box = { top: number; left: number; width: number; height: number };

function findVisible(id: string): HTMLElement | null {
  const nodes = document.querySelectorAll<HTMLElement>(`[data-tour="${id}"]`);
  for (const el of Array.from(nodes)) {
    const r = el.getBoundingClientRect();
    if (r.width > 0 && r.height > 0) return el;
  }
  return null;
}

const sameBox = (a: Box | null, b: Box) =>
  !!a && Math.abs(a.top - b.top) < 0.5 && Math.abs(a.left - b.left) < 0.5 &&
  Math.abs(a.width - b.width) < 0.5 && Math.abs(a.height - b.height) < 0.5;

function placeCard(
  target: Box | null,
  card: { w: number; h: number },
  vw: number,
  vh: number,
  preferred: Placement = "bottom"
): { top: number; left: number } {
  const clampX = (x: number) => Math.min(Math.max(x, MARGIN), vw - card.w - MARGIN);
  const clampY = (y: number) => Math.min(Math.max(y, MARGIN), vh - card.h - MARGIN);
  if (!target) return { top: clampY((vh - card.h) / 2), left: clampX((vw - card.w) / 2) };

  const t = { top: target.top - PAD, left: target.left - PAD, bottom: target.top + target.height + PAD, right: target.left + target.width + PAD };
  const midX = target.left + target.width / 2 - card.w / 2;
  const midY = target.top + target.height / 2 - card.h / 2;
  const options: Record<Placement, { top: number; left: number; fits: boolean }> = {
    bottom: { top: t.bottom + GAP, left: clampX(midX), fits: t.bottom + GAP + card.h <= vh - MARGIN },
    top: { top: t.top - GAP - card.h, left: clampX(midX), fits: t.top - GAP - card.h >= MARGIN },
    right: { top: clampY(midY), left: t.right + GAP, fits: t.right + GAP + card.w <= vw - MARGIN },
    left: { top: clampY(midY), left: t.left - GAP - card.w, fits: t.left - GAP - card.w >= MARGIN },
  };
  const order: Placement[] = [preferred, "bottom", "top", "right", "left"];
  const hit = order.find((p) => options[p].fits);
  if (hit) return { top: options[hit].top, left: options[hit].left };
  // Target fills the screen: sit in the bottom-right corner, over it.
  return { top: vh - card.h - MARGIN, left: vw - card.w - MARGIN };
}

export default function TourOverlay() {
  const { active, step, next, back, skip } = useTour();
  const pathname = usePathname() ?? "";
  const [box, setBox] = useState<Box | null>(null);
  const [missing, setMissing] = useState(false);
  const [cardH, setCardH] = useState(200);
  const [viewport, setViewport] = useState({ w: 0, h: 0 });
  const cardRef = useRef<HTMLDivElement>(null);
  const nextRef = useRef<HTMLButtonElement>(null);

  const target = step?.target;
  const sidebar = !!step?.sidebar;
  const onRoute = !!step && pathname === step.route;

  // Find and follow the target every frame (it may move: drawer sliding in,
  // content loading above it, scrolling).
  useEffect(() => {
    setBox(null);
    setMissing(false);
    if (!target || !onRoute) return;
    let raf = 0;
    let el: HTMLElement | null = null;
    let scrolled = false;
    const startedAt = performance.now();
    const tick = () => {
      if (!el || !el.isConnected) el = findVisible(target);
      if (el) {
        const r = el.getBoundingClientRect();
        if (r.width > 0 && r.height > 0) {
          const found = { top: r.top, left: r.left, width: r.width, height: r.height };
          setBox((prev) => (sameBox(prev, found) ? prev : found));
          // Bring it on screen once — unless it's in the (sticky) sidebar,
          // where scrolling would only move the page behind it.
          if (!scrolled) {
            scrolled = true;
            const vh = window.innerHeight;
            if (!sidebar && (r.top < 0 || r.bottom > vh - 24)) {
              el.scrollIntoView({ block: r.height > vh * 0.6 ? "start" : "center", behavior: "smooth" });
            }
          }
        } else {
          el = null;
        }
      } else if (performance.now() - startedAt > TARGET_TIMEOUT_MS) {
        setMissing(true);
        return;
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [target, sidebar, onRoute, step?.id]);

  useEffect(() => {
    const update = () => setViewport({ w: window.innerWidth, h: window.innerHeight });
    update();
    window.addEventListener("resize", update);
    return () => window.removeEventListener("resize", update);
  }, []);

  // Keyboard: ← / → to move, Esc to close.
  const centred = !target || missing;
  const showCard = onRoute && (centred || !!box);

  // Arrows only move once the step is on screen, so presses made while the
  // next page loads can't skip steps the user never saw. Esc always closes.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") { e.preventDefault(); skip(); }
      else if (!showCard) return;
      else if (e.key === "ArrowRight") { e.preventDefault(); next(); }
      else if (e.key === "ArrowLeft") { e.preventDefault(); back(); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [next, back, skip, showCard]);

  // Track the card's height (it grows when a demo scene finishes loading) so
  // placement keeps it fully on screen.
  useLayoutEffect(() => {
    const el = cardRef.current;
    if (!el) return;
    setCardH(el.offsetHeight);
    const ro = new ResizeObserver(() => setCardH(el.offsetHeight));
    ro.observe(el);
    return () => ro.disconnect();
  }, [step?.id, showCard]);

  useEffect(() => {
    if (showCard) nextRef.current?.focus({ preventScroll: true });
  }, [showCard, step?.id]);

  if (!active || !step) return null;

  const mobile = viewport.w > 0 && viewport.w < 640;
  const cardW = mobile ? viewport.w - MARGIN * 2 : Math.min(step.demo ? DEMO_CARD_W : CARD_W, viewport.w - MARGIN * 2);
  const spot = !centred && box ? box : null;
  let pos: { top: number; left: number };
  if (mobile) {
    // Docked sheet: bottom of the screen, or top when the target is in the lower half.
    const lower = spot ? spot.top + spot.height / 2 > viewport.h / 2 : false;
    pos = { left: MARGIN, top: lower ? MARGIN : viewport.h - cardH - MARGIN };
  } else {
    pos = placeCard(spot, { w: cardW, h: cardH }, viewport.w, viewport.h, step.placement);
  }

  const isLast = active.index === active.steps.length - 1;
  const total = active.steps.length;

  return (
    <div className="fixed inset-0 z-[100]" aria-live="polite">
      {/* Click shield (also the dim layer when there's no spotlight). */}
      <div
        className="absolute inset-0"
        style={{ background: spot ? "transparent" : DIM }}
        onClick={(e) => e.stopPropagation()}
      />

      {!showCard && (
        <div
          className="absolute left-1/2 bottom-6 -translate-x-1/2 flex items-center gap-3 rounded-full pl-4 pr-2 py-2 text-[13px] shadow-lg"
          style={{ background: "var(--surface)", border: "1px solid var(--border-mid)", color: "var(--ink-dim)" }}
        >
          <span>Loading the next step…</span>
          <button onClick={skip} className="btn btn-ghost btn-sm">
            Skip tour
          </button>
        </div>
      )}

      {spot && (
        <div
          aria-hidden
          className="absolute pointer-events-none rounded-[12px] motion-safe:transition-all motion-safe:duration-200 motion-safe:ease-out"
          style={{
            top: spot.top - PAD,
            left: spot.left - PAD,
            width: spot.width + PAD * 2,
            height: spot.height + PAD * 2,
            boxShadow: `0 0 0 2px var(--lime), 0 0 0 9999px ${DIM}`,
          }}
        />
      )}

      {showCard && (
        <div
          ref={cardRef}
          role="dialog"
          aria-modal="true"
          aria-labelledby="tour-step-title"
          aria-describedby="tour-step-body"
          className="absolute rounded-[16px] p-5 shadow-[0_18px_50px_rgba(20,19,15,0.28)] motion-safe:transition-[top,left] motion-safe:duration-200 motion-safe:ease-out"
          style={{ top: pos.top, left: pos.left, width: cardW, background: "var(--surface)", border: "1px solid var(--border-mid)" }}
        >
          <div className="flex items-center justify-between gap-3 mb-2">
            <span className="font-mono text-[10px] uppercase tracking-[0.16em]" style={{ color: "var(--ink-faint)" }}>
              {active.mode === "new" ? "What's new · " : active.mode === "page" ? "This page · " : ""}
              {active.index + 1} of {total}
            </span>
            <button
              onClick={skip}
              className="text-[12px] font-medium hover:underline"
              style={{ color: "var(--ink-dim)" }}
            >
              {isLast ? "Close" : "Skip tour"}
            </button>
          </div>
          {step.demo && (
            <div className="mb-3.5">
              <TourDemo name={step.demo} />
            </div>
          )}
          <h2
            id="tour-step-title"
            className="font-display text-[18px] font-bold tracking-[-0.02em] leading-snug"
            style={{ color: "var(--ink)" }}
          >
            {step.title}
          </h2>
          <p id="tour-step-body" className="mt-1.5 text-[14px] leading-relaxed" style={{ color: "var(--ink-dim)" }}>
            {step.body}
          </p>

          <div className="mt-4 flex items-center justify-between gap-3">
            {/* Dots shrink to the space the buttons leave, so long tours
                (17 steps) never push Back/Finish out of the card. */}
            <div className="flex flex-1 min-w-0 gap-1" aria-hidden>
              {active.steps.map((s, i) => (
                <span
                  key={s.id}
                  className="h-1.5 rounded-full"
                  style={{
                    flex: `0 1 ${i === active.index ? 14 : 6}px`,
                    minWidth: 3,
                    background: i <= active.index ? "var(--ink)" : "var(--border-mid)",
                  }}
                />
              ))}
            </div>
            <div className="flex gap-2 shrink-0 whitespace-nowrap">
              {active.index > 0 && (
                <button onClick={back} className="btn btn-secondary btn-sm">
                  Back
                </button>
              )}
              <button ref={nextRef} onClick={next} className="btn btn-primary btn-sm">
                {isLast ? "Finish" : "Next"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
