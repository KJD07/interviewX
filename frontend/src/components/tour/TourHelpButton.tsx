"use client";
// "?" button in the sidebar footer: replay the tour, resume a skipped one, or
// tour only the current page.

import { useEffect, useRef, useState } from "react";
import { useTour } from "@/context/TourContext";

function HelpIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 20 20" fill="currentColor" fillRule="evenodd">
      <path d="M10 2.5a7.5 7.5 0 1 1 0 15 7.5 7.5 0 0 1 0-15Zm.05 10.6a1.05 1.05 0 1 0 0 2.1 1.05 1.05 0 0 0 0-2.1ZM10.1 5.2c-1.7 0-2.85 1-2.95 2.5h1.8c.07-.6.5-.95 1.1-.95.65 0 1.05.38 1.05.9 0 .45-.2.7-.85 1.1-.8.48-1.15 1.03-1.1 1.95v.4h1.75v-.3c0-.5.18-.75.85-1.15.78-.47 1.25-1.08 1.25-2.02 0-1.45-1.2-2.43-2.9-2.43Z" />
    </svg>
  );
}

export default function TourHelpButton({ onStart }: { onStart?: () => void }) {
  const { pageTour, start, active } = useTour();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  if (!pageTour) return null;
  const { def, pageSteps, resumeFrom } = pageTour;

  const run = (opts?: Parameters<typeof start>[1]) => {
    setOpen(false);
    onStart?.();
    start(def.key, opts);
  };

  const items = [
    ...(resumeFrom !== null ? [{ label: `Resume tour (step ${resumeFrom + 1})`, onClick: () => run({ fromStep: resumeFrom }) }] : []),
    { label: "Take the full tour", onClick: () => run() },
    ...(pageSteps > 0 ? [{ label: "Tour this page", onClick: () => run({ mode: "page" }) }] : []),
  ];

  return (
    // No `relative` here: the menu anchors to the sidebar's footer row (the
    // nearest positioned parent) so it spans the sidebar instead of hanging
    // off the narrow button into the screen edge.
    <div ref={ref}>
      <button
        data-tour="tour-help"
        onClick={() => setOpen((v) => !v)}
        disabled={!!active}
        className="p-1 rounded-md hover:opacity-80"
        style={{ color: "var(--ink-faint)" }}
        title="Product tour"
        aria-label="Product tour"
        aria-haspopup="menu"
        aria-expanded={open}
      >
        <HelpIcon />
      </button>
      {open && (
        <div
          role="menu"
          className="absolute bottom-full left-0 right-0 mb-2 rounded-[12px] p-1.5 z-10 shadow-[0_12px_32px_rgba(20,19,15,0.16)]"
          style={{ background: "var(--surface)", border: "1px solid var(--border-mid)" }}
        >
          <div className="px-2.5 pt-1.5 pb-1 font-mono text-[9px] uppercase tracking-[0.16em]" style={{ color: "var(--ink-faint)" }}>
            Product tour
          </div>
          {items.map((item) => (
            <button
              key={item.label}
              role="menuitem"
              onClick={item.onClick}
              className="w-full text-left px-2.5 py-2 rounded-[8px] text-[13.5px] font-medium hover:bg-[var(--surface-2)]"
              style={{ color: "var(--ink)" }}
            >
              {item.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
