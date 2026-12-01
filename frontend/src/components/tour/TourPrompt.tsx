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
      className="fixed z-[95] left-4 right-4 bottom-20 sm:left-auto sm:right-6 sm:w-[360px] rounded-[16px] p-5 fade-up shadow-[0_18px_50px_rgba(20,19,15,0.22)]"
      style={{ background: "var(--hero-bg)", color: "var(--hero-text)" }}
    >
      <div className="flex items-start justify-between gap-3">
        <span className="font-mono text-[10px] uppercase tracking-[0.16em]" style={{ color: "var(--lime)" }}>
          {isNew ? "What's new" : `Product tour · ${minutes} min`}
        </span>
        <button
          onClick={declineOffer}
          aria-label="Dismiss tour"
          className="-mt-1 -mr-1 p-1 rounded-md hover:opacity-70"
          style={{ color: "#A3A29A" }}
        >
          ✕
        </button>
      </div>
      <h2 id="tour-offer-title" className="mt-2 font-display text-[18px] font-bold tracking-[-0.02em] leading-snug">
        {isNew ? `${offer.steps.length} new ${offer.steps.length === 1 ? "thing" : "things"} to see` : offer.def.title}
      </h2>
      <p className="mt-1.5 text-[13.5px] leading-relaxed" style={{ color: "#A3A29A" }}>
        {isNew ? "We've added features since your last tour. Want a quick look?" : offer.def.intro}
      </p>
      <div className="mt-4 flex gap-2">
        <button onClick={acceptOffer} className="btn btn-lime btn-sm">
          {isNew ? "Show me" : "Start tour"}
        </button>
        <button
          onClick={declineOffer}
          className="btn btn-sm"
          style={{ color: "var(--hero-text)", border: "1px solid rgba(255,255,255,0.18)" }}
        >
          No thanks
        </button>
      </div>
      <p className="mt-3 text-[11.5px]" style={{ color: "#7E7D74" }}>
        You can always replay it from the ? button in the sidebar.
      </p>
    </div>
  );
}
