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

      <section className="grid min-h-screen items-stretch gap-0 bg-[var(--color-paper)] pt-[70px] lg:grid-cols-[1fr_1.1fr] lg:pt-20">
        {/* The home page's night panel: text and stickers on top, a dashed
            orbit below. On desktop it stays pinned while a long form scrolls. */}
        <div className="auth-panel order-2 flex min-w-0 flex-col p-3 lg:sticky lg:top-20 lg:order-1 lg:h-[calc(100svh-80px)] lg:min-h-[560px] lg:self-start">
          <div
            className="relative flex h-full flex-col overflow-hidden rounded-[28px] border-2 pb-8 text-[var(--color-night-ink)]"
            style={{
              borderColor: "var(--ink)",
              background: "radial-gradient(circle at 1px 1px, var(--color-dots) 1px, transparent 0) 0 0 / 28px 28px, var(--color-night)",
            }}
          >
            <span aria-hidden className="pointer-events-none absolute -bottom-40 -right-24 h-[420px] w-[420px] rounded-full border-2 border-dashed" style={{ borderColor: "var(--color-orbit)" }} />
            <span aria-hidden className="pointer-events-none absolute bottom-24 right-[30%] h-5 w-5 rounded-full" style={{ background: "var(--c-coral)" }} />
            <div className="auth-panel-text relative shrink-0 px-[7%] pt-8 sm:px-[9%] sm:pt-10 lg:pt-12">
              <span className="inline-flex items-center gap-2 rounded-full border-2 px-3 py-1 text-xs font-bold" style={{ borderColor: "var(--color-night-dim)" }}>
                <span className="h-1.5 w-1.5 rounded-full el-pulse" style={{ background: "var(--c-lime)" }} aria-hidden />
                {eyebrow}
              </span>
              <h1 className="auth-title font-display mt-4 max-w-xl text-[32px] font-bold leading-[1.02] tracking-[-0.045em] sm:mt-5 sm:text-4xl lg:text-[54px]">{title}</h1>
              <p className="mt-3 max-w-lg text-[15px] leading-relaxed text-[var(--color-night-dim)] sm:mt-4 sm:text-[17px]">{subtitle}</p>
            </div>
            <div className="auth-panel-cards relative z-10 mx-[7%] mt-6 sm:mx-[9%] sm:mt-8">
              <div className="grid grid-cols-3 gap-2.5 sm:gap-3">
                {points.map((item, i) => (
                  <div
                    key={item.label}
                    className="rounded-[18px] border-2 px-3 py-3 text-[var(--ink)] sm:px-4 sm:py-4"
                    style={{ borderColor: "var(--ink)", background: ["var(--c-lime)", "var(--c-sky)", "var(--c-sun)"][i % 3], rotate: `${[-2, 1.5, -1][i % 3]}deg` }}
                  >
                    <div className="text-[11px] font-bold sm:text-[12px]">{item.label}</div>
                    <div className="mt-1 text-[13px] font-bold leading-snug sm:text-[15px]">{item.value}</div>
                  </div>
                ))}
              </div>
              {extra}
            </div>
          </div>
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
  "ui-input !h-auto !px-4 !py-3 !text-base sm:!text-[15px]";

export const authInputStyle = {} as const;

export const authLabelClass = "text-sm font-bold mb-2 block";
