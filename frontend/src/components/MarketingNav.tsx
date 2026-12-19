"use client";

import { useEffect, useRef, useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { motion } from "framer-motion";
import { FiArrowRight, FiChevronDown, FiMenu, FiX } from "react-icons/fi";
import { useAuth } from "@/context/AuthContext";
import icon from "@/app/icon.png";

const LINKS = [
  { href: "/", label: "Home" },
  { href: "/pricing", label: "Pricing" },
  { href: "/about", label: "About" },
  { href: "/contact", label: "Contact" },
];

const ENTERPRISE_HREF = "/enterprise";
const PARTNER_HREF = "/partner";
const ENTERPRISE_DASHBOARD_HREF = "/enterprise/dashboard";

const HIRE_SECTIONS = [
  { href: "/enterprise#product", title: "Features", sub: "Manager and candidate" },
  { href: "/enterprise#how-it-works", title: "How it works", sub: "Four steps, one decision" },
  { href: "/enterprise#hiring-management", title: "Hiring management", sub: "Job posts to shortlist" },
  { href: "/enterprise#pricing", title: "Pricing", sub: "Per-seat and unlimited" },
  { href: "/enterprise#faq", title: "FAQ", sub: "Hiring questions, answered" },
];

const HIRE_ACTIONS = [
  {
    href: PARTNER_HREF,
    title: "Partnership Program",
    sub: "Refer orgs, earn 20% commission",
  },
  {
    href: ENTERPRISE_DASHBOARD_HREF,
    title: "Enterprise Dashboard",
    sub: "Manage your hiring workspace",
  },
];

export default function MarketingNav() {
  const pathname = usePathname();
  const router = useRouter();
  const { user, loading } = useAuth();
  const [scrolled, setScrolled] = useState(false);
  const [hireOpen, setHireOpen] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [mobileHireOpen, setMobileHireOpen] = useState(false);
  const [hash, setHash] = useState("");
  const hireRef = useRef<HTMLDivElement>(null);
  // Hover intent: a short delay before opening (so passing over the label or
  // reaching for it doesn't pop the menu) and before closing (so the gap to the
  // menu doesn't close it).
  const hoverTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const scheduleHire = (open: boolean) => {
    if (hoverTimer.current) clearTimeout(hoverTimer.current);
    hoverTimer.current = setTimeout(() => setHireOpen(open), open ? 200 : 150);
  };
  useEffect(() => () => {
    if (hoverTimer.current) clearTimeout(hoverTimer.current);
  }, []);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 12);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  useEffect(() => {
    setHireOpen(false);
    setMobileOpen(false);
    setMobileHireOpen(false);
    const syncHash = () => setHash(window.location.hash);
    syncHash();
    window.addEventListener("hashchange", syncHash);
    return () => window.removeEventListener("hashchange", syncHash);
  }, [pathname]);

  useEffect(() => {
    const onPointer = (event: MouseEvent) => {
      if (!hireRef.current?.contains(event.target as Node)) {
        setHireOpen(false);
      }
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setHireOpen(false);
        setMobileOpen(false);
      }
    };
    document.addEventListener("mousedown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, []);

  useEffect(() => {
    const previous = document.body.style.overflow;
    if (mobileOpen) document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = previous;
    };
  }, [mobileOpen]);

  const isEnterpriseSection =
    pathname === ENTERPRISE_HREF || Boolean(pathname?.startsWith(`${ENTERPRISE_HREF}/`));
  const afterAuth = isEnterpriseSection ? ENTERPRISE_DASHBOARD_HREF : "/dashboard";
  const hireActive = isEnterpriseSection;

  const isItemActive = (href: string) => {
    const [path, itemHash] = href.split("#");
    if (itemHash) return pathname === path && hash === `#${itemHash}`;
    return pathname === href || Boolean(pathname?.startsWith(`${href}/`));
  };

  const renderHireLink = (item: { href: string; title: string; sub: string }) => {
    const itemActive = isItemActive(item.href);
    return (
      <Link
        key={item.href}
        href={item.href}
        role="menuitem"
        className={`flex flex-col gap-0.5 rounded-2xl px-3.5 py-2.5 text-[var(--ink)] transition-colors duration-150 ${
          itemActive ? "bg-[var(--sky)]" : "hover:bg-[var(--sun)]/60"
        }`}
        onClick={() => {
          setHireOpen(false);
          if (item.href.includes("#")) {
            setHash(`#${item.href.split("#")[1]}`);
          } else {
            setHash("");
          }
        }}
      >
        <span className="text-[14px] font-bold">{item.title}</span>
        <span className="text-[12.5px] font-medium text-[var(--ink-dim)]">{item.sub}</span>
      </Link>
    );
  };

  const cta =
    "flex items-center gap-1.5 rounded-full border-2 border-[var(--ink)] bg-[var(--lime)] px-3.5 py-[7px] text-[13px] font-bold text-[var(--ink)] shadow-[3px_3px_0_var(--coral)] transition-transform duration-200 hover:-translate-x-0.5 hover:-translate-y-0.5 active:translate-x-[3px] active:translate-y-[3px] active:shadow-none disabled:opacity-60 motion-reduce:transition-none motion-reduce:hover:translate-x-0 motion-reduce:hover:translate-y-0 sm:px-5 sm:py-[9px] sm:text-sm";

  return (
    <motion.header
      initial={{ y: -24, opacity: 0 }}
      animate={{ y: 0, opacity: 1 }}
      transition={{ duration: 0.5, ease: [0.22, 1, 0.36, 1] }}
      className="pointer-events-none fixed inset-x-0 top-0 z-50"
    >
      <div className="site-width flex h-[70px] items-center lg:h-[80px]">
        <nav
          aria-label="Main"
          className={`pointer-events-auto flex h-[54px] w-full items-center justify-between gap-2 rounded-full border-2 border-[var(--ink)] bg-[var(--page)] pl-2.5 pr-2 transition-shadow duration-300 lg:h-[60px] lg:pl-3 ${
            scrolled ? "shadow-[5px_5px_0_var(--ink)]" : "shadow-[3px_3px_0_var(--ink)]"
          }`}
        >
          <Link href="/" className="font-display flex min-w-0 items-center gap-2 text-[17px] font-bold tracking-[-0.025em] text-[var(--ink)] sm:gap-2.5 sm:text-[20px]">
            <Image src={icon} alt="" width={34} height={34} className="rounded-[10px]" priority />
            <span className="truncate">EvaluLabs</span>
          </Link>

          <div className="mx-auto hidden items-center gap-1 text-[15px] lg:flex">
            {LINKS.map((link) => {
              const active = pathname === link.href;
              return (
                <Link
                  key={link.href}
                  href={link.href}
                  aria-current={active ? "page" : undefined}
                  className={`rounded-full px-3.5 py-2 font-semibold transition-colors duration-150 xl:px-4 ${
                    active ? "bg-[var(--ink)] text-[var(--lime)]" : "text-[var(--ink)] hover:bg-[var(--lime)]/60"
                  }`}
                >
                  {link.label}
                </Link>
              );
            })}

            <div
              ref={hireRef}
              className="relative"
              onMouseEnter={() => scheduleHire(true)}
              onMouseLeave={() => scheduleHire(false)}
              onFocus={() => setHireOpen(true)}
              onBlur={(event) => {
                if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setHireOpen(false);
              }}
            >
              <Link
                href={ENTERPRISE_HREF}
                onClick={() => {
                  if (hoverTimer.current) clearTimeout(hoverTimer.current);
                  setHireOpen(false);
                }}
                aria-haspopup="menu"
                aria-expanded={hireOpen}
                className={`inline-flex items-center gap-1.5 rounded-full px-3.5 py-2 font-semibold transition-colors duration-150 xl:px-4 ${
                  hireActive ? "bg-[var(--sky)] text-[var(--ink)]" : "text-[var(--ink)] hover:bg-[var(--sky)]/60"
                }`}
              >
                For employers
                <FiChevronDown
                  size={15}
                  aria-hidden
                  className={`transition-transform duration-150 ${hireOpen ? "rotate-180" : ""}`}
                />
              </Link>

              <div
                role="menu"
                className={`invisible absolute left-1/2 top-full z-50 w-[288px] -translate-x-1/2 pt-3 opacity-0 transition-[opacity,visibility,transform] duration-150 motion-reduce:transition-none ${
                  hireOpen ? "!visible translate-y-0 opacity-100" : "translate-y-1.5"
                }`}
              >
                <div className="rounded-[24px] border-2 border-[var(--ink)] bg-[var(--page)] p-2 shadow-[6px_6px_0_var(--ink)]">
                  <Link
                    href={ENTERPRISE_HREF}
                    role="menuitem"
                    onClick={() => {
                      setHireOpen(false);
                      setHash("");
                    }}
                    className="group/overview mb-1.5 flex items-center justify-between gap-3 rounded-2xl border-2 border-[var(--ink)] bg-[var(--lime)] px-3.5 py-3 text-[var(--ink)]"
                  >
                    <span className="flex flex-col gap-0.5">
                      <span className="text-[14px] font-bold">Hiring platform overview</span>
                      <span className="text-[12.5px] font-medium text-[var(--ink-dim)]">See how EvaluLabs screens candidates</span>
                    </span>
                    <FiArrowRight size={18} aria-hidden className="shrink-0 transition-transform group-hover/overview:translate-x-0.5" />
                  </Link>
                  {HIRE_SECTIONS.map(renderHireLink)}
                  <div className="mx-2 my-1.5 h-0.5 rounded-full bg-[var(--ink)]/10" />
                  {HIRE_ACTIONS.map(renderHireLink)}
                </div>
              </div>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1 sm:gap-2">
            <button
              type="button"
              className="order-last grid h-10 w-10 place-items-center rounded-full border-2 border-[var(--ink)] text-[var(--ink)] transition-colors hover:bg-[var(--lime)] lg:hidden"
              aria-label={mobileOpen ? "Close menu" : "Open menu"}
              aria-expanded={mobileOpen}
              onClick={() => setMobileOpen((open: boolean) => !open)}
            >
              {mobileOpen ? <FiX size={18} aria-hidden /> : <FiMenu size={18} aria-hidden />}
            </button>
            {!loading && !user && pathname !== "/login" && (
              <button
                onClick={() => router.push(`/login?next=${encodeURIComponent(afterAuth)}`)}
                className="hidden rounded-full px-3.5 py-2 text-[14.5px] font-semibold text-[var(--ink)] transition-colors hover:bg-[var(--lime)]/60 sm:block"
              >
                Sign in
              </button>
            )}
            {loading ? (
              <button disabled className={cta}>
                Loading…
              </button>
            ) : user ? (
              <button onClick={() => router.push(afterAuth)} className={cta}>
                Dashboard
              </button>
            ) : isEnterpriseSection ? (
              <button onClick={() => router.push("/contact")} className={cta}>
                Talk to sales
              </button>
            ) : (
              <button onClick={() => router.push("/register")} className={cta}>
                Get started
              </button>
            )}
          </div>
        </nav>
      </div>

      {mobileOpen && (
        <div className="site-width pointer-events-auto lg:hidden">
          <div className="max-h-[calc(100dvh-90px)] overflow-y-auto rounded-[24px] border-2 border-[var(--ink)] bg-[var(--page)] p-2.5 shadow-[6px_6px_0_var(--ink)]">
            <div className="flex flex-col gap-1">
              {!loading && !user && (
                <Link className="rounded-2xl px-3.5 py-3 text-[15px] font-semibold text-[var(--ink)] sm:hidden" href={`/login?next=${encodeURIComponent(afterAuth)}`}>
                  Sign in
                </Link>
              )}
              {LINKS.map((link) => (
                <Link
                  key={link.href}
                  href={link.href}
                  aria-current={pathname === link.href ? "page" : undefined}
                  className={`rounded-2xl px-3.5 py-3 text-[15px] font-semibold ${
                    pathname === link.href ? "bg-[var(--ink)] text-[var(--lime)]" : "text-[var(--ink)] hover:bg-[var(--lime)]/60"
                  }`}
                >
                  {link.label}
                </Link>
              ))}
              <button
                type="button"
                aria-expanded={mobileHireOpen}
                onClick={() => setMobileHireOpen((open: boolean) => !open)}
                className={`flex w-full items-center justify-between rounded-2xl px-3.5 py-3 text-left text-[15px] font-semibold text-[var(--ink)] ${
                  hireActive ? "bg-[var(--sky)]" : "hover:bg-[var(--sky)]/60"
                }`}
              >
                For employers
                <FiChevronDown size={16} aria-hidden className={`transition-transform ${mobileHireOpen ? "rotate-180" : ""}`} />
              </button>
              {mobileHireOpen && (
                <div className="ml-3 flex flex-col gap-1 border-l-2 border-[var(--ink)]/15 pl-3">
                  {[{ href: ENTERPRISE_HREF, title: "Hiring platform overview", sub: "See how EvaluLabs screens candidates" }, ...HIRE_SECTIONS, ...HIRE_ACTIONS].map((item) => {
                    const itemActive = isItemActive(item.href);
                    return (
                      <Link
                        key={item.href}
                        onClick={() => setMobileOpen(false)}
                        href={item.href}
                        className={`rounded-2xl px-3.5 py-2.5 ${
                          item.href === ENTERPRISE_HREF ? "bg-[var(--lime)]" : itemActive ? "bg-[var(--sky)]" : ""
                        }`}
                      >
                        <span className="block text-sm font-bold text-[var(--ink)]">{item.title}</span>
                        <span className="mt-0.5 block text-[12.5px] text-[var(--ink-dim)]">{item.sub}</span>
                      </Link>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </motion.header>
  );
}
