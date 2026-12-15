"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { useAuth } from "@/context/AuthContext";
import { useTour } from "@/context/TourContext";
import { isPaidPlan, planOf } from "@/lib/plans";
import Sidebar from "./Sidebar";

// Retain the compact navigation on legacy free plans.
export default function AppShell({
  children,
  enterprise = false,
  partner = false,
}: {
  children: React.ReactNode;
  enterprise?: boolean;
  partner?: boolean;
}) {
  const { user } = useAuth();
  const plan = planOf(user?.subscription_plan);
  const [mobileOpen, setMobileOpen] = useState(false);
  // A tour step pointing at the sidebar opens the mobile drawer for it.
  const { sidebarFocus } = useTour();

  useEffect(() => {
    document.body.setAttribute("data-plan", plan.id);
    return () => { document.body.removeAttribute("data-plan"); };
  }, [plan.id]);

  // Partner + enterprise pages always use the shared shell so they match the
  // rest of the product theme (same sidebar language, same tokens).
  if (!enterprise && !partner && !isPaidPlan(user?.subscription_plan)) {
    return <>{children}</>;
  }

  return (
    <div className="app-canvas flex min-h-screen">
      <Sidebar
        enterprise={enterprise}
        partner={partner}
        mobileOpen={mobileOpen || sidebarFocus}
        onClose={() => setMobileOpen(false)}
      />

      <div className="flex-1 min-w-0">
        <header className="sticky top-0 z-30 flex min-h-16 items-center justify-between gap-3 border-b-2 border-[var(--ink)] bg-[var(--color-paper)] px-4 py-3 md:px-[4%]">
          <div className="flex min-w-0 items-center gap-3">
            <button onClick={() => setMobileOpen(true)} className="p-2 md:hidden" aria-label="Open menu" aria-expanded={mobileOpen || sidebarFocus}>
              <svg width="20" height="20" viewBox="0 0 20 20" fill="none" aria-hidden>
                <path d="M3 6h14M3 10h14M3 14h14" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
              </svg>
            </button>
            <Link href="/" className="font-bold tracking-tight md:hidden">EvaluLabs</Link>
            <span className="hidden md:inline-flex items-center gap-2 rounded-full border-2 border-[var(--ink)] px-3.5 py-1 text-sm font-bold" style={{ background: partner ? "var(--c-peach)" : enterprise ? "var(--c-sky)" : "var(--c-lime)" }}>
              <span className="h-2 w-2 rounded-full bg-[var(--ink)] el-pulse" aria-hidden />
              {partner ? "Partner workspace" : enterprise ? "Hiring workspace" : "Candidate portal"}
            </span>
          </div>
          {/* The signed-in user is shown once, at the bottom of the sidebar. */}
        </header>

        {children}
      </div>
    </div>
  );
}
