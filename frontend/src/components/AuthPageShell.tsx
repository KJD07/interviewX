"use client";

import { motion } from "framer-motion";
import MarketingNav from "@/components/MarketingNav";
import MarketingFooter from "@/components/MarketingFooter";

type Point = { label: string; value: string };

export default function AuthPageShell({
  eyebrow,
  title,
  subtitle,
  points,
  extra,
  children,
}: {
  eyebrow: string;
  title: React.ReactNode;
  subtitle: React.ReactNode;
  points: Point[];
  extra?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <div className="relative min-h-screen overflow-x-clip bg-[var(--page)]">
      <MarketingNav />

      <section className="grid min-h-screen items-stretch bg-white pt-[70px] lg:grid-cols-[1fr_1.1fr] lg:pt-20">
        {/* One screen tall: text and cards on top, the landscape fills the
            rest. On desktop it stays pinned while a long form scrolls. */}
        <div className="auth-panel order-2 flex min-h-[calc(100svh-70px)] min-w-0 flex-col bg-[#f3f7ed] lg:sticky lg:top-20 lg:order-1 lg:h-[calc(100svh-80px)] lg:min-h-[560px] lg:self-start lg:overflow-hidden">
          <div className="auth-panel-text shrink-0 px-[7%] pt-8 sm:px-[9%] sm:pt-10 lg:pt-12">
            <span className="font-label">{eyebrow}</span>
            <h1 className="font-display mt-4 max-w-xl text-[32px] font-bold leading-[1.04] sm:mt-5 sm:text-4xl lg:text-[54px]">{title}</h1>
            <p className="mt-3 max-w-lg text-[15px] leading-relaxed text-[var(--ink-dim)] sm:mt-4 sm:text-[17px]">{subtitle}</p>
          </div>
          {/* Highlights and links on frosted glass (like the site header),
              partly over the landscape so they're in view next to the form. */}
          <div className="auth-panel-cards relative z-10 mx-[7%] mt-5 -mb-12 sm:mx-[9%] sm:mt-6 sm:-mb-16">
            <div className="grid grid-cols-3 rounded-[20px] border border-white/70 bg-white/55 shadow-[0_10px_34px_rgba(23,42,32,0.10)] backdrop-blur-xl">
              {points.map((item, i) => (
                <div key={item.label} className={`px-3 py-3 sm:px-5 sm:py-4 ${i > 0 ? "border-l border-white/80" : ""}`}>
                  <div className="font-label !text-[10px] sm:!text-[11px]">{item.label}</div>
                  <div className="mt-1 text-[13px] font-bold leading-snug sm:text-[15px]">{item.value}</div>
                </div>
              ))}
            </div>
            {extra}
          </div>
          <div aria-hidden className="auth-landscape min-h-56 flex-1 lg:min-h-[140px]" />
        </div>
        <motion.div
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          className="order-1 mx-auto w-full min-w-0 max-w-[510px] self-center px-5 py-10 sm:px-10 lg:order-2"
        >
          {children}
        </motion.div>
      </section>

      <div className="mt-16">
        <MarketingFooter />
      </div>
    </div>
  );
}

export const authInputClass =
  "w-full rounded-[12px] bg-[var(--surface)] px-4 py-3 text-base text-[var(--ink)] placeholder:text-[var(--ink-faint)] sm:text-[15px]";

export const authInputStyle = {
  border: "1px solid var(--border-mid)",
} as const;

export const authLabelClass = "text-sm font-bold mb-2 block";
