"use client";
import { useEffect, useState, Suspense } from "react";
import Image from "next/image";
import Link from "next/link";
import { useRouter, usePathname, useSearchParams } from "next/navigation";
import { useAuth } from "@/context/AuthContext";
import { organizations } from "@/lib/api";
import { planOf, hasSkills, isPlatformFree, ATS_UNLIMITED_LABEL } from "@/lib/plans";
import TourHelpButton from "@/components/tour/TourHelpButton";
import icon from "@/app/icon.png";

import { FiGrid as GridIcon, FiBriefcase as BriefcaseIcon, FiCheckSquare, FiBookOpen as QuestionsIcon,
  FiVideo as VideoIcon, FiUser as UserIcon, FiTrendingUp as TrendIcon, FiSearch as SearchIcon,
  FiLogOut as LogoutIcon, FiUsers as HandshakeIcon, FiLayers as SparkleIcon, FiMail } from "react-icons/fi";
import { RiBuildingLine as BuildingIcon } from "react-icons/ri";

// Sidebar plan card: tier, "manage" link, and the monthly interview meter.
function PlanCard({
  planLabel,
  linkLabel = "manage",
  enterprise,
  partner,
  used,
  limit,
  bonus,
}: {
  planLabel: string;
  linkLabel?: string;
  enterprise: boolean;
  partner?: boolean;
  used: number;
  limit: number | null;
  bonus: number;
}) {
  const pct = limit && limit > 0 ? Math.min(100, Math.round((used / limit) * 100)) : 0;
  return (
    <div
      className="rounded-[18px] px-4 py-3.5 border-2"
      style={{
        borderColor: "var(--ink)",
        background: "radial-gradient(circle at 1px 1px, var(--color-dots) 1px, transparent 0) 0 0 / 18px 18px, var(--color-night)",
        boxShadow: "4px 4px 0 var(--c-lime)",
      }}
    >
      <div className="flex items-center justify-between mb-1">
        <span className="text-[11px] font-bold" style={{ color: "var(--color-night-dim)" }}>
          Plan
        </span>
        {!enterprise && !partner && (
          <Link
            href="/pricing"
            className="text-[11px] font-bold underline underline-offset-2 transition-opacity hover:opacity-70"
            style={{ color: "var(--c-lime)" }}
          >
            {linkLabel}
          </Link>
        )}
      </div>
      <div
        className="font-display text-[18px] font-bold tracking-[-0.02em] mb-2 truncate"
        style={{ color: "var(--c-lime)" }}
      >
        {planLabel}
        {bonus > 0 && <span className="text-[13px] font-medium" style={{ color: "#c1d6ca" }}> +{bonus}</span>}
      </div>
      {partner ? (
        <div className="text-[11.5px] font-bold" style={{ color: "var(--color-night-dim)" }}>
          20% referral commission
        </div>
      ) : (
        <>
          <div className="relative h-1.5 rounded-full" style={{ background: "rgba(255,255,255,0.14)" }}>
            <span
              className="absolute inset-y-0 left-0 rounded-full"
              style={{ width: `${pct}%`, background: "var(--c-lime)" }}
            />
          </div>
          <div className="text-[11.5px] font-bold mt-1.5 tabular-nums" style={{ color: "var(--color-night-dim)" }}>
            {enterprise
              ? limit == null
                ? "candidate quota"
                : `${used} / ${limit} candidate quota`
              : limit == null
                ? `${used} sessions used`
                : `${used} / ${limit} sessions used`}
          </div>
        </>
      )}
    </div>
  );
}

// Each enterprise page renders its own AppShell, so the sidebar remounts on
// every tab change. The org's candidate quota is kept here, outside React, so
// it is fetched once per page load and refetched only when a page reports a
// change ("enterprise-quota-changed"). Keyed by user so a different sign-in
// never sees the previous org's numbers.
type OrgQuota = { used: number; total: number };
let cachedOrgQuota: { userId: number; quota: OrgQuota } | null = null;
let orgQuotaRequest: { userId: number; promise: Promise<OrgQuota | null> } | null = null;

function loadOrgQuota(userId: number, force = false): Promise<OrgQuota | null> {
  if (!force && cachedOrgQuota?.userId === userId) return Promise.resolve(cachedOrgQuota.quota);
  if (!force && orgQuotaRequest?.userId === userId) return orgQuotaRequest.promise;
  const promise: Promise<OrgQuota | null> = organizations
    .dashboard()
    .then((d) => {
      const quota = { used: d.organization.candidates_used, total: d.organization.candidate_quota };
      cachedOrgQuota = { userId, quota };
      return quota;
    })
    .catch(() => null)
    .finally(() => {
      if (orgQuotaRequest?.promise === promise) orgQuotaRequest = null;
    });
  orgQuotaRequest = { userId, promise };
  return promise;
}

// Each nav item owns one of the home page's tones, in order, like its six moves.
const NAV_TONES = ["var(--c-lime)", "var(--c-sky)", "var(--c-coral)", "var(--c-sun)", "var(--c-mint)", "var(--c-peach)"];

type SidebarProps = {
  enterprise?: boolean;
  partner?: boolean;
  mobileOpen?: boolean;
  onClose?: () => void;
};

export default function Sidebar(props: SidebarProps) {
  return <Suspense fallback={null}><SidebarContent {...props} /></Suspense>;
}

function SidebarContent({ enterprise = false, partner = false, mobileOpen, onClose }: SidebarProps) {
  const { user, logout } = useAuth();
  const router = useRouter();
  const pathname = usePathname();
  const applicationTab = useSearchParams().get("tab") === "applications";
  const plan = planOf(user?.subscription_plan);
  const bonusInterviews = user?.bonus_interviews ?? 0;
  const userId = user?.id;
  // Start from the cached quota so a tab change shows it at once, no refetch.
  const [orgQuota, setOrgQuota] = useState<OrgQuota | null>(() =>
    cachedOrgQuota && cachedOrgQuota.userId === userId ? cachedOrgQuota.quota : null
  );

  useEffect(() => {
    if (!enterprise || userId == null) return;
    let active = true;
    const refresh = (force: boolean) =>
      loadOrgQuota(userId, force).then((quota) => {
        if (active && quota) setOrgQuota(quota);
      });
    refresh(false);
    const onQuotaChanged = () => refresh(true);
    window.addEventListener("enterprise-quota-changed", onQuotaChanged);
    return () => {
      active = false;
      window.removeEventListener("enterprise-quota-changed", onQuotaChanged);
    };
  }, [enterprise, userId]);

  useEffect(() => {
    const previous = document.body.style.overflow;
    if (mobileOpen) {
      document.body.style.overflow = "hidden";
    }
    return () => {
      document.body.style.overflow = previous;
    };
  }, [mobileOpen]);

  const NAV_ITEMS = partner
    ? [
        { href: "/partner", label: "Partner", icon: HandshakeIcon },
        { href: "/enterprise/dashboard", label: "Enterprise", icon: BuildingIcon },
        { href: "/dashboard", label: "Practice", icon: GridIcon },
      ]
    : enterprise
    ? [
        { href: "/enterprise/dashboard", label: "Dashboard", icon: GridIcon },
        { href: "/enterprise/interviews", label: "Interviews", icon: VideoIcon },
        { href: "/enterprise/openings", label: "Job openings", icon: BriefcaseIcon },
        { href: "/enterprise/candidate", label: "Invite candidates", icon: FiMail },
        { href: "/enterprise/talent", label: "Find candidates", icon: SearchIcon },
        { href: "/enterprise/questions", label: "Question bank", icon: QuestionsIcon },
      ]
    : [
        { href: "/dashboard", label: "Dashboard", icon: GridIcon },
        { href: "/jobs", label: "Live jobs", icon: BriefcaseIcon },
        { href: "/profile?tab=applications", label: "Applications", icon: FiCheckSquare },
        { href: "/companies", label: "Companies", icon: BuildingIcon },
        ...(hasSkills(user?.subscription_plan)
          ? [{ href: "/skills", label: "Skills", icon: SparkleIcon }]
          : []),
        { href: "/practice", label: "Practice", icon: QuestionsIcon },
        { href: "/progress", label: "Progress", icon: TrendIcon },
        // Partner is a separate (referral) portal, never part of the candidate nav.
        { href: "/profile", label: "Profile", icon: UserIcon },
      ];

  const handleLogout = () => {
    logout();
    router.replace("/login");
  };

  const initial = (user?.username || "?").charAt(0).toUpperCase();
  // Free platform: everyone is effectively on Max, so show what they actually
  // hold — Free, or the one paid add-on (ATS Unlimited).
  const platformFree = isPlatformFree(user);
  const tierLabel = platformFree ? (user?.ats_unlimited ? ATS_UNLIMITED_LABEL : "Free") : plan.label;
  const planLabel = partner ? "Partner" : enterprise ? "Enterprise" : tierLabel;
  const planLinkLabel = platformFree && !user?.ats_unlimited ? "unlimited ats" : "manage";
  const used = enterprise ? (orgQuota?.used ?? 0) : (user?.interviews_this_month ?? 0);
  const limit = enterprise ? (orgQuota?.total ?? null) : (user?.monthly_limit ?? plan.monthlyLimit);
  const bonus = enterprise || partner ? 0 : bonusInterviews;

  const isActive = (href: string) => {
    if (pathname === "/profile" && applicationTab) return href === "/profile?tab=applications";
    // Watching a live session belongs to the Interviews list it was opened from.
    if (enterprise && href === "/enterprise/interviews" && pathname?.startsWith("/enterprise/live/")) return true;
    return pathname === href || pathname?.startsWith(href + "/");
  };

  const navList = (onNavigate?: () => void) => (
    <nav data-tour="nav" className="sidebar-scroll flex flex-col gap-1 overflow-y-auto min-h-0 flex-1 -mx-1 px-1 pb-2 pr-2">
      {NAV_ITEMS.map(({ href, label, icon: Icon }, i) => {
        const active = isActive(href);
        const tone = NAV_TONES[i % NAV_TONES.length];
        return (
          <Link
            key={href}
            href={href}
            onClick={onNavigate}
            aria-current={active ? "page" : undefined}
            className={`sidebar-link w-full flex items-center gap-3 pl-2 pr-3.5 py-2 rounded-full text-[14.5px] font-bold shrink-0 border-2 ${
              active ? "" : "border-transparent"
            }`}
            style={{
              background: active ? tone : undefined,
              borderColor: active ? "var(--ink)" : undefined,
              boxShadow: active ? "3px 3px 0 var(--ink)" : undefined,
              color: "var(--ink)",
            }}
          >
            <span
              className="grid h-8 w-8 shrink-0 place-items-center rounded-full border-2"
              style={{ borderColor: "var(--ink)", background: active ? "var(--surface)" : tone }}
              aria-hidden
            >
              <Icon size={15} />
            </span>
            {label}
          </Link>
        );
      })}
    </nav>
  );

  const footer = (
    <div className="shrink-0 pt-4 mt-2 border-t-2 space-y-3" style={{ borderColor: "var(--ink)" }}>
      <PlanCard planLabel={planLabel} linkLabel={planLinkLabel} enterprise={enterprise} partner={partner} used={used} limit={limit} bonus={bonus} />

      <div className="relative flex items-center justify-between px-1">
        <div className="flex items-center gap-2.5 min-w-0">
          <span
            className="w-8 h-8 rounded-full flex items-center justify-center text-xs font-bold shrink-0 border-2"
            style={{ background: "var(--c-sky)", color: "var(--ink)", borderColor: "var(--ink)" }}
          >
            {initial}
          </span>
          <span className="text-[13px] truncate" style={{ color: "var(--ink-dim)" }}>
            {user?.username}
          </span>
        </div>
        <div className="flex items-center gap-1 shrink-0">
          {!partner && <TourHelpButton onStart={onClose} />}
          <button
            onClick={handleLogout}
            className="shrink-0 p-1 rounded-md hover:opacity-80"
            style={{ color: "var(--ink-faint)" }}
            title="Sign out"
            aria-label="Sign out"
          >
            <LogoutIcon size={18} />
          </button>
        </div>
      </div>
    </div>
  );

  return (
    <>
      {/* Desktop sidebar */}
      <aside
        className="hidden md:flex w-[248px] shrink-0 h-screen sticky top-0 flex-col px-4 py-6 border-r-2"
        style={{ background: "var(--color-paper)", borderColor: "var(--ink)" }}
      >
        <Link
          href="/"
          className="font-display flex items-center gap-2.5 text-[22px] font-bold tracking-tight px-1.5 mb-6 shrink-0"
          style={{ color: "var(--ink)" }}
        >
          <Image src={icon} alt="EvaluLabs" width={33} height={33} className="rounded-md" priority />
          EvaluLabs
        </Link>


        {navList()}
        {footer}
      </aside>

      {/* Mobile drawer */}
      <div
        className={`md:hidden fixed inset-0 z-50 flex transition-opacity duration-300 ease-out ${
          mobileOpen ? "pointer-events-auto opacity-100" : "pointer-events-none opacity-0"
        }`}
        aria-hidden={!mobileOpen}
      >
        <div className="absolute inset-0 bg-black/40 backdrop-blur-[1px]" onClick={onClose} />
        <div
          className={`relative w-[18rem] max-w-[85vw] h-[100dvh] max-h-[100dvh] overflow-hidden shadow-[8px_0_28px_rgba(28,26,22,0.12)] transition-transform duration-300 ease-out ${
            mobileOpen ? "translate-x-0" : "-translate-x-full"
          }`}
          style={{ background: 'var(--color-paper)' }}
        >
            <div className="flex flex-col h-full px-4 py-5 border-r-2" style={{ borderColor: 'var(--ink)' }}>
              <Link href="/" className="font-display flex items-center gap-2.5 text-[22px] font-bold tracking-tight px-1.5 mb-6 shrink-0" style={{ color: 'var(--ink)' }}>
                <Image src={icon} alt="EvaluLabs" width={24} height={24} className="rounded-md" priority />
                EvaluLabs
              </Link>

              {navList(onClose)}
              {footer}
            </div>
          </div>
        </div>
    </>
  );
}