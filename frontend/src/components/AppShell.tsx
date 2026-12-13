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
    <div className="flex min-h-screen" style={{ background: "var(--page)" }}>
      <Sidebar
        enterprise={enterprise}
        partner={partner}
        mobileOpen={mobileOpen || sidebarFocus}
        onClose={() => setMobileOpen(false)}
      />

      <div className="flex-1 min-w-0">
        <header className="flex min-h-16 items-center justify-between gap-3 border-b border-[var(--border)] bg-white px-4 py-3 md:px-[4%]">
          <div className="flex min-w-0 items-center gap-3">
            <button onClick={() => setMobileOpen(true)} className="p-2 md:hidden" aria-label="Open menu" aria-expanded={mobileOpen || sidebarFocus}>
              <svg width="20" height="20" viewBox="0 0 20 20" fill="none" aria-hidden>
                <path d="M3 6h14M3 10h14M3 14h14" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
              </svg>
            </button>
            <Link href="/" className="font-bold tracking-tight md:hidden">EvaluLabs</Link>
            <span className="hidden font-bold md:inline">{partner ? "Partner workspace" : enterprise ? "Hiring workspace" : "Candidate portal"}</span>
          </div>
          <div className="flex min-w-0 items-center gap-3">
            <span className="truncate text-sm">{user?.username}</span>
            <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-[var(--success-bg)] font-bold text-[var(--olive)]" aria-hidden>
              {user?.username?.charAt(0).toUpperCase()}
            </span>
          </div>
        </header>

        {children}
      </div>
    </div>
  );
}
