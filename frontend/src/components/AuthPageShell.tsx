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
        <div className="order-2 flex min-w-0 flex-col lg:order-1">
          <div className="flex-1 bg-[#f3f7ed] px-[9%] pt-10 lg:pt-16">
            <span className="font-label">{eyebrow}</span>
            <h1 className="font-display mt-5 max-w-xl text-4xl font-bold leading-[1.04] lg:text-[54px]">{title}</h1>
            <p className="mt-4 max-w-lg text-[17px] leading-relaxed text-[var(--ink-dim)]">{subtitle}</p>
          </div>
          <div aria-hidden className="auth-landscape h-56 lg:h-[40vh]" />
        </div>
        <motion.div
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          className="order-1 mx-auto w-full min-w-0 max-w-[510px] self-center px-5 py-10 sm:px-10 lg:order-2"
        >
          {children}
        </motion.div>
      </section>

      <div className="mx-auto max-w-4xl px-5 pt-10">
        <div className="ui-card grid gap-5 p-6 sm:grid-cols-3">
          {points.map((item) => (
            <div key={item.label}>
              <div className="font-label">{item.label}</div>
              <div className="mt-1 text-base font-bold">{item.value}</div>
            </div>
          ))}
        </div>
        {extra}
      </div>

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
