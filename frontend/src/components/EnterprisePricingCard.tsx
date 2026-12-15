"use client";

import Link from "next/link";
import { FiCheck } from "react-icons/fi";
import { useCurrency, formatPrice } from "@/lib/currency";

export const ENTERPRISE_PRICE_PER_SEAT_RUPEES = 199;
export const ENTERPRISE_UNLIMITED_MONTHLY_RUPEES = 19999;

const ENTERPRISE_SEAT_FEATURES = [
  "Bulk candidate invites with expiring links",
  "Custom question bank upload (.csv, .xlsx, .json)",
  "Org-wide candidate quota & progress tracking",
  "Priority support",
];

const ENTERPRISE_UNLIMITED_FEATURES = [
  "Unlimited seats",
  ...ENTERPRISE_SEAT_FEATURES,
];

const card =
  "relative flex min-w-0 flex-col rounded-[24px] border-2 border-[var(--ink)] p-6 text-[var(--ink)] shadow-[8px_8px_0_var(--ink)] sm:p-8";
const button =
  "inline-flex min-h-12 w-full items-center justify-center rounded-full border-2 border-[var(--ink)] px-5 text-[15px] font-bold transition-transform duration-200 hover:-translate-x-0.5 hover:-translate-y-0.5 active:translate-x-[3px] active:translate-y-[3px] active:shadow-none motion-reduce:transition-none motion-reduce:hover:translate-x-0 motion-reduce:hover:translate-y-0";

function Features({ items }: { items: string[] }) {
  return (
    <ul className="mb-8 flex-1 space-y-3">
      {items.map((f) => (
        <li key={f} className="flex min-w-0 items-start gap-3 text-[15px] leading-snug">
          <span className="mt-px grid h-5 w-5 shrink-0 place-items-center rounded-full border-2 border-[var(--ink)] bg-[var(--surface)]">
            <FiCheck size={12} aria-hidden="true" />
          </span>
          <span className="min-w-0 break-words">{f}</span>
        </li>
      ))}
    </ul>
  );
}

export default function EnterprisePricingCard({ className = "" }: { className?: string }) {
  const currency = useCurrency();
  return (
    <div className={`grid min-w-0 grid-cols-1 gap-6 text-left lg:grid-cols-2 lg:gap-8 ${className}`}>
      <div className={`${card} bg-[var(--surface)]`}>
        <p className="mb-3 text-[15px] font-bold">Per seat</p>
        <div className="mb-6 flex flex-wrap items-baseline gap-x-2 gap-y-1">
          <span className="font-display text-[40px] font-bold leading-none tracking-[-0.04em] sm:text-[52px]">
            {formatPrice(ENTERPRISE_PRICE_PER_SEAT_RUPEES, currency)}
          </span>
          <span className="text-[15px] text-[var(--ink-dim)]">per seat a month</span>
        </div>
        <Features items={ENTERPRISE_SEAT_FEATURES} />
        <Link href="/contact" className={`${button} bg-[var(--lime)] shadow-[4px_4px_0_var(--coral)]`}>
          Talk to sales
        </Link>
      </div>

      <div className={`${card} bg-[var(--lime)]`}>
        <span className="absolute -top-4 right-6 rotate-3 rounded-full border-2 border-[var(--ink)] bg-[var(--coral)] px-3.5 py-1 text-[13px] font-bold">
          Best for teams
        </span>
        <p className="mb-3 text-[15px] font-bold">Unlimited</p>
        <div className="mb-6 flex flex-wrap items-baseline gap-x-2 gap-y-1">
          <span className="font-display text-[40px] font-bold leading-none tracking-[-0.04em] sm:text-[52px]">
            {formatPrice(ENTERPRISE_UNLIMITED_MONTHLY_RUPEES, currency)}
          </span>
          <span className="text-[15px] text-[var(--ink-dim)]">a month</span>
        </div>
        <Features items={ENTERPRISE_UNLIMITED_FEATURES} />
        <Link href="/contact" className={`${button} bg-[var(--ink)] text-[var(--lime)] shadow-[4px_4px_0_var(--surface)]`}>
          Talk to sales
        </Link>
      </div>
    </div>
  );
}
