"use client";
// Non-blocking "Take a tour?" card, offered once per app (see TourContext).

import { useTour } from "@/context/TourContext";

export default function TourPrompt() {
  const { offer, acceptOffer, declineOffer } = useTour();
  if (!offer) return null;

  const isNew = offer.kind === "new";
  const minutes = Math.max(1, Math.round(offer.steps.length / 10));

  return (
    <div
      role="dialog"
      aria-labelledby="tour-offer-title"
      className="fixed z-[95] left-4 right-4 bottom-20 sm:left-auto sm:right-6 sm:w-[360px] rounded-[22px] border-2 p-5 fade-up shadow-[6px_6px_0_var(--c-lime)]"
      style={{ borderColor: "var(--ink)", background: "radial-gradient(circle at 1px 1px, var(--color-dots) 1px, transparent 0) 0 0 / 22px 22px, var(--color-night)", color: "var(--color-night-ink)" }}
    >
      <div className="flex items-start justify-between gap-3">
        <span className="text-[12px] font-bold" style={{ color: "var(--c-lime)" }}>
          {isNew ? "What's new" : `Product tour · ${minutes} min`}
        </span>
        <button
          onClick={declineOffer}
          aria-label="Dismiss tour"
          className="-mt-1 -mr-1 p-1 rounded-md hover:opacity-70"
          style={{ color: "var(--color-night-dim)" }}
        >
          ✕
        </button>
      </div>
      <h2 id="tour-offer-title" className="mt-2 font-display text-[22px] font-bold tracking-[-0.03em] leading-tight">
        {isNew ? `${offer.steps.length} new ${offer.steps.length === 1 ? "thing" : "things"} to see` : offer.def.title}
      </h2>
      <p className="mt-1.5 text-[13.5px] leading-relaxed" style={{ color: "var(--color-night-dim)" }}>
        {isNew ? "We've added features since your last tour. Want a quick look?" : offer.def.intro}
      </p>
      <div className="mt-4 flex gap-2">
        <button onClick={acceptOffer} className="btn btn-lime btn-sm">
          {isNew ? "Show me" : "Start tour"}
        </button>
        <button
          onClick={declineOffer}
          className="btn btn-sm"
          style={{ color: "var(--color-night-ink)", borderColor: "var(--color-night-dim)" }}
        >
          No thanks
        </button>
      </div>
      <p className="mt-3 text-[11.5px]" style={{ color: "var(--color-night-dim)" }}>
        You can always replay it from the ? button in the sidebar.
      </p>
    </div>
  );
}
