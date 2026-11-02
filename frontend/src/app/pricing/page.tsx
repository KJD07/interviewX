"use client";

import { useEffect, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { useRouter } from "next/navigation";
import Link from "next/link";
import type { ReactNode } from "react";
import { useAuth } from "@/context/AuthContext";
import MarketingNav from "@/components/MarketingNav";
import MarketingFooter from "@/components/MarketingFooter";
import { ScrollReveal } from "@/components/ScrollReveal";
import {
  PLANS,
  PAID_PLAN_IDS,
  ATS_FREE_DAILY_LIMIT,
  ATS_UNLIMITED_FEATURES,
  ATS_UNLIMITED_LABEL,
  ATS_UNLIMITED_YEARLY_RUPEES,
  FREE_PLATFORM_FEATURES,
  TAILOR_FREE_DAILY_LIMIT,
  isPlatformFree,
  type PlanId,
} from "@/lib/plans";
import { subscriptions, ApiError, partnerReferrals, type BillingPeriod } from "@/lib/api";
import { submitPayUCheckout } from "@/lib/payuCheckout";
import { useCurrency, formatPrice, applyPartnerDiscountRupees, type DisplayCurrency } from "@/lib/currency";
import { trackEvent } from "@/lib/posthog";

// One-line positioning note per tier — display copy only, so it lives here
// rather than in lib/plans.ts (which mirrors the backend plan table).
const PLAN_NOTES: Record<PlanId, string> = {
  free: "Try the format",
  pro: "Steady practice",
  premium: "Interview season",
  max: "Every day until offer",
};

const COHORT_FAQ = {
  q: "Cohort or team discounts?",
  a: (
    <>
      Yes —{" "}
      <Link href="/contact" className="underline underline-offset-4 hover:opacity-70">
        get in touch
      </Link>{" "}
      for bootcamps, universities, and career-services teams.
    </>
  ),
};

const FAQS: { q: string; a: ReactNode }[] = [
  {
    q: "Can I switch plans mid-cycle?",
    a: "Yes — upgrades apply immediately, downgrades take effect next billing period. No pro-rating headaches.",
  },
  {
    q: "What happens if I run out of interviews?",
    a: "You can top up with additional sessions or upgrade to the next tier — whichever's cheaper for your month.",
  },
  {
    q: "Do unused interviews roll over?",
    a: "No — sessions reset each cycle so pricing stays honest. Pick the tier that matches how many rooms you'll actually walk into.",
  },
  COHORT_FAQ,
];

const YEARLY_MONTHS_FREE = Math.round(12 - ATS_UNLIMITED_YEARLY_RUPEES / PLANS.pro.priceRupees);

// Shown instead of FAQS while the platform is free (only ATS Unlimited is sold).
const FREE_FAQS: { q: string; a: ReactNode }[] = [
  {
    q: "Is it really free?",
    a: "Yes. Every company, role and skill, AI insights, typed practice and live jobs are free for every candidate, with no card needed. Mock interviews are capped per month only to keep the AI interviewer fast for everyone.",
  },
  {
    q: `What does ${ATS_UNLIMITED_LABEL} add?`,
    a: `No daily limits on the two resume tools. Free accounts can run the ATS resume check on ${ATS_FREE_DAILY_LIMIT} jobs a day and Match this JD on ${TAILOR_FREE_DAILY_LIMIT} jobs a day. ${ATS_UNLIMITED_LABEL} lets you check and tailor your resume for every job you apply to.`,
  },
  {
    q: "What counts towards the daily limit?",
    a: "Each new job you check or match counts once. Re-running on a job you already used today — after editing your resume, say — is free. The count resets every day.",
  },
  {
    q: "Monthly or yearly?",
    a: `Same features either way. Yearly is ₹${ATS_UNLIMITED_YEARLY_RUPEES.toLocaleString("en-IN")} paid once for 365 days — ${YEARLY_MONTHS_FREE} months free compared with paying monthly. Buying again while you're active adds the time on top, so you never lose days.`,
  },
  COHORT_FAQ,
];

function Check({ dark = false }: { dark?: boolean }) {
  return (
    <span
      className="mt-[1px] grid h-4 w-4 place-items-center rounded-full text-[9px] font-bold"
      style={dark ? { background: "var(--lime)", color: "var(--ink)" } : { background: "var(--success-bg)", color: "#2F6B48" }}
      aria-hidden
    >
      ✓
    </span>
  );
}

function BillingToggle({ value, onChange }: { value: BillingPeriod; onChange: (b: BillingPeriod) => void }) {
  const options: { id: BillingPeriod; label: string }[] = [
    { id: "monthly", label: "Monthly" },
    { id: "yearly", label: "Yearly" },
  ];
  return (
    <div
      role="radiogroup"
      aria-label="Billing period"
      className="inline-flex items-center gap-1 rounded-full border border-[var(--border-mid)] bg-[var(--surface)] p-1"
    >
      {options.map((o) => {
        const active = value === o.id;
        return (
          <button
            key={o.id}
            role="radio"
            aria-checked={active}
            onClick={() => onChange(o.id)}
            className={`relative rounded-full px-4 py-2 text-[13px] font-semibold transition-colors ${
              active ? "text-[var(--page)]" : "text-[var(--ink-dim)] hover:text-[var(--ink)]"
            }`}
          >
            {active && (
              <motion.span
                layoutId="billing-pill"
                className="absolute inset-0 rounded-full bg-[var(--ink)]"
                transition={{ type: "spring", stiffness: 420, damping: 34 }}
              />
            )}
            <span className="relative flex items-center gap-2">
              {o.label}
              {o.id === "yearly" && (
                <span
                  className="rounded-[5px] px-1.5 py-0.5 font-mono text-[9px] font-bold uppercase tracking-[0.1em]"
                  style={{ background: "var(--lime)", color: "var(--ink)" }}
                >
                  {YEARLY_MONTHS_FREE} months free
                </span>
              )}
            </span>
          </button>
        );
      })}
    </div>
  );
}

function CouponEntry({
  code,
  setCode,
  message,
  onApply,
  onClear,
}: {
  code: string;
  setCode: (c: string) => void;
  message: string | null;
  onApply: () => void;
  onClear: () => void;
}) {
  const [open, setOpen] = useState(false);
  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="text-[13px] text-[var(--ink-dim)] underline underline-offset-4 hover:text-[var(--ink)]"
      >
        Have a partner or coupon code?
      </button>
    );
  }
  return (
    <div className="w-full max-w-[420px]">
      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          onApply();
        }}
      >
        <input
          value={code}
          onChange={(e) => setCode(e.target.value.toUpperCase())}
          placeholder="Coupon code"
          aria-label="Coupon code"
          className="ui-input min-w-0 flex-1 font-mono"
          autoFocus
        />
        <button type="submit" className="btn btn-secondary">
          Apply
        </button>
        {code && (
          <button type="button" onClick={onClear} className="btn btn-ghost" aria-label="Remove coupon">
            ✕
          </button>
        )}
      </form>
      {message && <p className="mt-2 text-xs text-[var(--ink-dim)]">{message}</p>}
    </div>
  );
}

function FreePlatformTiers({
  user,
  loading,
  isCurrent,
  currency,
  billing,
  setBilling,
  discount,
  onBuy,
  onStart,
  coupon,
}: {
  user: boolean;
  loading: boolean;
  isCurrent: boolean;
  currency: DisplayCurrency;
  billing: BillingPeriod;
  setBilling: (b: BillingPeriod) => void;
  discount: number;
  onBuy: () => void;
  onStart: () => void;
  coupon: ReactNode;
}) {
  const yearly = billing === "yearly";
  const list = yearly ? ATS_UNLIMITED_YEARLY_RUPEES : PLANS.pro.priceRupees;
  const price = applyPartnerDiscountRupees(list, discount);
  const fullYear = PLANS.pro.priceRupees * 12;

  return (
    <>
      <div className="mb-6 flex flex-wrap items-center justify-between gap-4">
        <BillingToggle value={billing} onChange={setBilling} />
        {currency === "USD" && (
          <p className="text-xs text-[var(--ink-faint)]">
            Prices in USD for reference — checkout is billed in INR.
          </p>
        )}
      </div>

      <div className="grid grid-cols-1 gap-3 md:grid-cols-2 md:items-stretch">
        <ScrollReveal>
          <div className="card-hover flex h-full flex-col rounded-[20px] border border-[var(--border)] bg-[var(--surface)] p-7">
            <div className="mb-5 flex items-center justify-between gap-3">
              <span className="font-mono text-[10px] uppercase tracking-[0.16em] text-[var(--ink-faint)]">Free</span>
              <span className="text-xs text-[var(--ink-faint)]">Everything you need to job hunt</span>
            </div>
            <div className="flex items-baseline gap-2">
              <span className="font-display text-[52px] font-bold leading-none tracking-[-0.04em] text-[var(--ink)]">
                {formatPrice(0, currency)}
              </span>
              <span className="text-sm text-[var(--ink-faint)]">/ forever</span>
            </div>
            <div className="mb-6 mt-2 h-[18px] text-xs text-[var(--ink-faint)]">No card needed.</div>
            <div className="mb-6 h-px bg-[var(--border)]" />
            <ul className="mb-8 flex-1 space-y-3">
              {FREE_PLATFORM_FEATURES.map((f) => (
                <li key={f} className="grid grid-cols-[16px_1fr] gap-2.5 text-sm leading-[1.4] text-[var(--ink-dim)]">
                  <Check />
                  {f}
                </li>
              ))}
            </ul>
            <button
              onClick={onStart}
              className="mt-auto w-full rounded-full border border-[var(--border-mid)] py-3.5 text-sm font-semibold text-[var(--ink)] transition-colors hover:border-[var(--ink)] hover:bg-[var(--ink)] hover:text-[var(--page)]"
            >
              {user ? "Go to dashboard" : "Start free"}
            </button>
          </div>
        </ScrollReveal>

        <ScrollReveal delay={0.08}>
          <div
            className="card-hover relative flex h-full flex-col overflow-hidden rounded-[20px] p-7 shadow-[0_26px_54px_-26px_rgba(12,12,11,0.55)]"
            style={{ background: "var(--hero-bg)", color: "var(--hero-text)" }}
          >
            <div
              className="el-float pointer-events-none absolute -bottom-[90px] -right-[70px] h-[220px] w-[220px] rounded-full opacity-[0.14]"
              style={{ background: "var(--lime)" }}
            />
            <div className="relative mb-5 flex items-center justify-between gap-3">
              <span className="font-mono text-[10px] uppercase tracking-[0.16em] text-[var(--lime)]">
                {ATS_UNLIMITED_LABEL}
              </span>
              <span className="rounded-[5px] bg-[var(--lime)] px-2 py-1 font-mono text-[9px] font-bold uppercase tracking-[0.12em] text-[var(--ink)]">
                Applying everywhere
              </span>
            </div>
            <div className="relative flex items-baseline gap-2">
              <AnimatePresence mode="wait" initial={false}>
                <motion.span
                  key={`${billing}-${price}`}
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -8 }}
                  transition={{ duration: 0.2 }}
                  className="font-display text-[52px] font-bold leading-none tracking-[-0.04em]"
                >
                  {formatPrice(price, currency)}
                </motion.span>
              </AnimatePresence>
              <span className="text-sm text-[#A3A29A]">/ {yearly ? "year" : "month"}</span>
              {discount > 0 && (
                <span className="text-sm text-[#7E7D74] line-through">{formatPrice(list, currency)}</span>
              )}
            </div>
            <div className="relative mb-6 mt-2 h-[18px] text-xs text-[#A3A29A]">
              {yearly ? (
                <>
                  {formatPrice(Math.round(price / 12), currency)}/month, billed once ·{" "}
                  <span className="line-through">{formatPrice(fullYear, currency)}</span>{" "}
                  <span className="text-[var(--lime)]">{YEARLY_MONTHS_FREE} months free</span>
                </>
              ) : (
                <>
                  Or {formatPrice(ATS_UNLIMITED_YEARLY_RUPEES, currency)}/year —{" "}
                  <button type="button" onClick={() => setBilling("yearly")} className="text-[var(--lime)] underline underline-offset-2">
                    {YEARLY_MONTHS_FREE} months free
                  </button>
                </>
              )}
            </div>
            <div className="relative mb-6 h-px bg-white/10" />
            <ul className="relative mb-8 flex-1 space-y-3">
              {ATS_UNLIMITED_FEATURES.map((f) => (
                <li key={f} className="grid grid-cols-[16px_1fr] gap-2.5 text-sm leading-[1.4] text-[#D6D4CC]">
                  <Check dark />
                  {f}
                </li>
              ))}
            </ul>
            <button
              onClick={onBuy}
              disabled={loading || isCurrent}
              className="relative mt-auto w-full rounded-full bg-[var(--lime)] py-3.5 text-sm font-bold text-[var(--ink)] transition-[filter] hover:brightness-95 disabled:opacity-60"
            >
              {isCurrent
                ? "Active on your account"
                : loading
                ? "Redirecting to PayU…"
                : `Get ${ATS_UNLIMITED_LABEL} ${yearly ? "yearly" : "monthly"} →`}
            </button>
          </div>
        </ScrollReveal>
      </div>

      <div className="mt-5 flex flex-wrap items-start justify-between gap-4">
        {coupon}
        <p className="text-xs text-[var(--ink-faint)]">Secure checkout by PayU · UPI, cards &amp; netbanking</p>
      </div>
    </>
  );
}

const COMPARE_ROWS: { label: string; free: ReactNode; paid: ReactNode }[] = [
  { label: "ATS resume check", free: `${ATS_FREE_DAILY_LIMIT} jobs / day`, paid: "Unlimited" },
  { label: "Match this JD (tailored resume PDF)", free: `${TAILOR_FREE_DAILY_LIMIT} jobs / day`, paid: "Unlimited" },
  { label: "Re-run on a job already used today", free: "✓", paid: "✓" },
  { label: "AI mock interviews", free: `${PLANS.max.monthlyLimit} / month`, paid: `${PLANS.max.monthlyLimit} / month` },
  { label: "Live jobs, ranked for your profile", free: "✓", paid: "✓" },
  { label: "Application tracker & apply kit", free: "✓", paid: "✓" },
  { label: "Typed role practice", free: "✓", paid: "✓" },
  { label: "AI insights & topic scoring", free: "✓", paid: "✓" },
];

function FreeCompare() {
  return (
    <div className="mt-[88px]">
      <div className="mb-[26px]">
        <div className="font-label mb-3">Compare</div>
        <h2 className="font-display text-[30px] font-bold leading-[1.04] tracking-[-0.032em] text-[var(--ink)] sm:text-[38px]">
          The same portal. <em className="font-accent">No</em> daily caps.
        </h2>
      </div>
      <div className="overflow-hidden rounded-[18px] border border-[var(--border)] bg-[var(--surface)]">
        <div className="grid grid-cols-[1.4fr_1fr_1fr] gap-4 border-b border-[var(--border)] bg-[var(--surface-alt)] px-[22px] py-3.5 font-mono text-[10px] uppercase tracking-[0.14em] text-[var(--ink-faint)]">
          <div>Feature</div>
          <div>Free</div>
          <div>{ATS_UNLIMITED_LABEL}</div>
        </div>
        {COMPARE_ROWS.map((row, i) => (
          <div
            key={row.label}
            className={`grid grid-cols-[1.4fr_1fr_1fr] gap-4 px-[22px] py-[15px] text-sm transition-colors hover:bg-[var(--surface-alt)] ${
              i < COMPARE_ROWS.length - 1 ? "border-b border-[var(--border)]" : ""
            }`}
          >
            <div className="text-[var(--ink)]">{row.label}</div>
            <div className="text-[var(--ink-dim)]">{row.free}</div>
            <div className={row.paid === "Unlimited" ? "font-semibold text-[var(--olive)]" : "text-[var(--ink-dim)]"}>
              {row.paid}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

// Paid tiers, shown only when PLATFORM_FREE is off.
function LegacyTiers({
  user,
  currentPlan,
  loadingPlan,
  couponDiscount,
  currency,
  handleUpgrade,
  onStart,
}: {
  user: boolean;
  currentPlan: PlanId;
  loadingPlan: PlanId | null;
  couponDiscount: number;
  currency: DisplayCurrency;
  handleUpgrade: (plan: PlanId) => void;
  onStart: () => void;
}) {
  const discountedPrice = (rupees: number) => applyPartnerDiscountRupees(rupees, couponDiscount);
  return (
    <>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4 lg:items-stretch">
        <ScrollReveal>
          <div className="card-hover flex h-full flex-col rounded-[20px] border border-[var(--border)] bg-[var(--surface)] p-6">
            <div className="mb-4 flex items-baseline justify-between gap-3">
              <span className="font-mono text-[10px] uppercase tracking-[0.16em] text-[var(--ink-faint)]">
                {PLANS.free.label}
              </span>
              <span className="text-xs text-[var(--ink-faint)]">{PLAN_NOTES.free}</span>
            </div>
            <div className="font-display text-[42px] font-bold leading-none tracking-[-0.04em] text-[var(--ink)]">
              {formatPrice(0, currency)}
            </div>
            <div className="mb-[22px] mt-1 text-xs text-[var(--ink-faint)]">/ month</div>
            <ul className="mb-[26px] flex-1 space-y-2.5">
              {PLANS.free.features.map((f) => (
                <li key={f} className="grid grid-cols-[16px_1fr] gap-2 text-sm leading-[1.4] text-[var(--ink-dim)]">
                  <span className="text-[var(--olive)]">✓</span>
                  {f}
                </li>
              ))}
            </ul>
            <button
              onClick={onStart}
              disabled={loadingPlan !== null}
              className="mt-auto w-full rounded-full border border-[var(--border-mid)] py-3.5 text-sm font-semibold text-[var(--ink)] transition-colors hover:border-[var(--ink)] hover:bg-[var(--ink)] hover:text-[var(--page)] disabled:opacity-50"
            >
              {user ? "Go to dashboard" : "Start free"}
            </button>
          </div>
        </ScrollReveal>

        {PAID_PLAN_IDS.map((planId, i) => {
          const plan = PLANS[planId];
          const isBestValue = planId === "premium";
          const isCurrent = user && currentPlan === planId;
          return (
            <ScrollReveal key={planId} delay={(i + 1) * 0.08}>
              <div
                className={`card-hover relative flex h-full flex-col rounded-[20px] p-6 ${
                  isBestValue
                    ? "bg-[var(--ink)] text-[var(--page)] shadow-[0_26px_54px_-26px_rgba(12,12,11,0.55)]"
                    : "border border-[var(--border)] bg-[var(--surface)]"
                }`}
              >
                <div className="mb-4 flex items-center justify-between gap-3">
                  <span
                    className={`font-mono text-[10px] uppercase tracking-[0.16em] ${
                      isBestValue ? "text-[var(--lime)]" : "text-[var(--ink-faint)]"
                    }`}
                  >
                    {plan.label}
                  </span>
                  {isBestValue ? (
                    <span className="rounded-[5px] bg-[var(--lime)] px-2 py-1 font-mono text-[9px] font-bold uppercase tracking-[0.12em] text-[var(--ink)]">
                      Best value
                    </span>
                  ) : (
                    <span className="text-xs text-[var(--ink-faint)]">{PLAN_NOTES[planId]}</span>
                  )}
                </div>
                <div className="font-display text-[42px] font-bold leading-none tracking-[-0.04em]">
                  {formatPrice(discountedPrice(plan.priceRupees), currency)}
                </div>
                {couponDiscount > 0 && (
                  <div className="text-xs text-[var(--ink-faint)] line-through">
                    {formatPrice(plan.priceRupees, currency)}
                  </div>
                )}
                <div className="mb-[22px] mt-1 text-xs text-[var(--ink-faint)]">/ month</div>
                <ul className="mb-[26px] flex-1 space-y-2.5">
                  {plan.features.map((f) => (
                    <li
                      key={f}
                      className={`grid grid-cols-[16px_1fr] gap-2 text-sm leading-[1.4] ${
                        isBestValue ? "text-[#D6D4CC]" : "text-[var(--ink-dim)]"
                      }`}
                    >
                      <span className={isBestValue ? "text-[var(--lime)]" : "text-[var(--olive)]"}>✓</span>
                      {f}
                    </li>
                  ))}
                </ul>
                <button
                  onClick={() => handleUpgrade(planId)}
                  disabled={loadingPlan !== null || isCurrent}
                  className={`mt-auto w-full rounded-full py-3.5 text-sm font-semibold transition-colors disabled:opacity-50 ${
                    isBestValue
                      ? "bg-[var(--lime)] font-bold text-[var(--ink)] hover:brightness-95"
                      : "border border-[var(--border-mid)] text-[var(--ink)] hover:border-[var(--ink)] hover:bg-[var(--ink)] hover:text-[var(--page)]"
                  }`}
                >
                  {isCurrent
                    ? "Current plan"
                    : loadingPlan === planId
                    ? "Redirecting to PayU…"
                    : `Choose ${plan.label}`}
                </button>
              </div>
            </ScrollReveal>
          );
        })}
      </div>

      <div className="mt-[88px]">
        <div className="mb-[26px] flex flex-wrap items-end justify-between gap-6">
          <div>
            <div className="font-label mb-3">Compare</div>
            <h2 className="font-display text-[30px] font-bold leading-[1.04] tracking-[-0.032em] text-[var(--ink)] sm:text-[38px]">
              Everything in every plan.
            </h2>
          </div>
          {user && (
            <span className="text-[13px] text-[var(--ink-faint)]">
              Currently on <strong className="text-[var(--ink)]">{PLANS[currentPlan].label}</strong>
            </span>
          )}
        </div>
        <div className="overflow-x-auto rounded-[18px] border border-[var(--border)] bg-[var(--surface)]">
          <div className="min-w-[640px]">
            <div className="grid grid-cols-5 gap-4 border-b border-[var(--border)] bg-[var(--surface-alt)] px-[22px] py-3.5 font-mono text-[10px] uppercase tracking-[0.14em] text-[var(--ink-faint)]">
              <div className="col-span-1">Feature</div>
              <div>Free</div>
              <div>Pro</div>
              <div>Premium</div>
              <div>Max</div>
            </div>
            <div className="grid grid-cols-5 gap-4 border-b border-[var(--border)] px-[22px] py-[15px] text-sm transition-colors hover:bg-[var(--surface-alt)]">
              <div className="col-span-1">Mock interviews / month</div>
              <div>{PLANS.free.monthlyLimit}</div>
              {PAID_PLAN_IDS.map((id) => (
                <div key={id}>{PLANS[id].monthlyLimit ?? "Unlimited"}</div>
              ))}
            </div>
            <div className="grid grid-cols-5 gap-4 border-b border-[var(--border)] px-[22px] py-[15px] text-sm transition-colors hover:bg-[var(--surface-alt)]">
              <div className="col-span-1">Companies, roles &amp; rounds</div>
              <div className="text-[var(--ink-dim)]">Limited</div>
              {PAID_PLAN_IDS.map((id) => (
                <div key={id}>All</div>
              ))}
            </div>
            <div className="grid grid-cols-5 gap-4 border-b border-[var(--border)] px-[22px] py-[15px] text-sm transition-colors hover:bg-[var(--surface-alt)]">
              <div className="col-span-1">Full dashboard &amp; history</div>
              <div className="text-[var(--ink-faint)]">{PLANS.free.hasInsights ? "✓" : "—"}</div>
              {PAID_PLAN_IDS.map((id) => (
                <div key={id}>{PLANS[id].hasInsights ? "✓" : "—"}</div>
              ))}
            </div>
            <div className="grid grid-cols-5 gap-4 border-b border-[var(--border)] px-[22px] py-[15px] text-sm transition-colors hover:bg-[var(--surface-alt)]">
              <div className="col-span-1">AI insights &amp; topic scoring</div>
              <div className="text-[var(--ink-faint)]">{PLANS.free.hasInsights ? "✓" : "—"}</div>
              {PAID_PLAN_IDS.map((id) => (
                <div key={id}>{PLANS[id].hasInsights ? "✓" : "—"}</div>
              ))}
            </div>
            <div className="grid grid-cols-5 gap-4 px-[22px] py-[15px] text-sm transition-colors hover:bg-[var(--surface-alt)]">
              <div className="col-span-1">Priority support</div>
              <div className="text-[var(--ink-faint)]">
                {PLANS.free.features.includes("Priority support") ? "✓" : "—"}
              </div>
              {PAID_PLAN_IDS.map((id) => (
                <div key={id} className={PLANS[id].features.includes("Priority support") ? undefined : "text-[var(--ink-faint)]"}>
                  {PLANS[id].features.includes("Priority support") ? "✓" : "—"}
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </>
  );
}

function FaqItem({ q, a, defaultOpen = false }: { q: string; a: ReactNode; defaultOpen?: boolean }) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <div className="border-b border-[var(--border-mid)]">
      <button
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-center justify-between gap-5 px-0.5 py-[19px] text-left text-base font-semibold text-[var(--ink)] transition-colors hover:text-[var(--olive)]"
      >
        {q}
        <motion.span
          animate={{ rotate: open ? 45 : 0 }}
          transition={{ duration: 0.25, ease: [0.22, 1, 0.36, 1] }}
          className="flex-shrink-0 font-mono text-base leading-none text-[var(--ink-faint)]"
        >
          +
        </motion.span>
      </button>
      <AnimatePresence initial={false}>
        {open && (
          <motion.div
            initial={{ height: 0 }}
            animate={{ height: "auto" }}
            exit={{ height: 0 }}
            transition={{ duration: 0.34, ease: [0.22, 1, 0.36, 1] }}
            className="overflow-hidden"
          >
            {/* Fade/slide lives on the inner element, not the clipping one:
                animating height and opacity together made the answer read as
                half-present for the whole open, which is what felt janky. */}
            <motion.p
              initial={{ opacity: 0, y: -6 }}
              animate={{ opacity: 1, y: 0, transition: { duration: 0.26, ease: [0.22, 1, 0.36, 1], delay: 0.06 } }}
              exit={{ opacity: 0, y: -6, transition: { duration: 0.14, ease: "easeIn" } }}
              className="mt-3 text-sm leading-relaxed text-[var(--ink-dim)]"
            >
              {a}
            </motion.p>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

const FREE_STATS = [
  { label: "Price for candidates", value: "₹0 — no card needed" },
  { label: "ATS resume check", value: `${ATS_FREE_DAILY_LIMIT} jobs free / day` },
  { label: "Match this JD", value: `${TAILOR_FREE_DAILY_LIMIT} jobs free / day` },
  { label: ATS_UNLIMITED_LABEL, value: `₹${PLANS.pro.priceRupees}/mo · ₹${ATS_UNLIMITED_YEARLY_RUPEES.toLocaleString("en-IN")}/yr` },
];

export default function Pricing() {
  const { user } = useAuth();
  const router = useRouter();
  const [loadingPlan, setLoadingPlan] = useState<PlanId | null>(null);
  const [error, setError] = useState("");
  const [billing, setBilling] = useState<BillingPeriod>("monthly");
  // Coupons are only ever applied when the visitor types one in — nothing is
  // pre-filled from the URL or a stored partner referral.
  const [couponCode, setCouponCode] = useState("");
  const [couponDiscount, setCouponDiscount] = useState(0);
  const [couponMessage, setCouponMessage] = useState<string | null>(null);
  const currency = useCurrency();

  const currentPlan = (user?.subscription_plan as PlanId) || "free";
  const platformFree = isPlatformFree(user);
  const start = () => router.push(user ? "/dashboard" : "/register");

  useEffect(() => {
    trackEvent("pricing_viewed");
  }, []);

  const clearCoupon = () => {
    setCouponCode("");
    setCouponDiscount(0);
    setCouponMessage(null);
  };

  const validateCoupon = async () => {
    const code = couponCode.trim();
    if (!code) {
      clearCoupon();
      return;
    }
    try {
      const res = await partnerReferrals.capture(code);
      setCouponDiscount(res.discount_percent ?? 0);
      setCouponMessage(
        res.discount_percent
          ? `${res.discount_percent}% off applied — you'll see it at checkout.`
          : "Valid partner code — applied at checkout.",
      );
    } catch {
      setCouponDiscount(0);
      setCouponMessage("Invalid or inactive coupon code.");
    }
  };

  const handleUpgrade = async (plan: PlanId) => {
    if (!user) {
      router.push("/register");
      return;
    }

    setLoadingPlan(plan);
    setError("");

    try {
      const order = await subscriptions.createOrder(
        plan as "pro" | "premium" | "max",
        couponCode.trim() || undefined,
        plan === "pro" && platformFree ? billing : "monthly",
      );
      trackEvent("checkout_started", { plan, billing });
      submitPayUCheckout(order);
    } catch (err) {
      if (err instanceof ApiError) setError(err.detail);
      else setError("Something went wrong. Please try again.");
      setLoadingPlan(null);
    }
  };

  const coupon = (
    <CouponEntry
      code={couponCode}
      setCode={setCouponCode}
      message={couponMessage}
      onApply={() => void validateCoupon()}
      onClear={clearCoupon}
    />
  );

  return (
    <div className="relative min-h-screen bg-[var(--page)]">
      <MarketingNav />

      <section className="mx-auto max-w-[1180px] px-6 pt-32 sm:px-8 sm:pt-36">
        <motion.span
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.5 }}
          className="mb-6 inline-flex items-center gap-2.5 rounded-full border border-[var(--border-mid)] bg-[var(--surface)] py-[7px] pl-[11px] pr-3.5"
        >
          <span className="el-pulse h-[7px] w-[7px] rounded-full bg-[var(--success)]" />
          <span className="font-mono text-[11px] tracking-[0.06em] text-[var(--ink-dim)]">
            {platformFree ? "PRICING · FREE FOR CANDIDATES · ONE PAID ADD-ON" : "PRICING"}
          </span>
        </motion.span>
        <motion.h1
          initial={{ opacity: 0, y: 18 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.6, delay: 0.1 }}
          className="font-display max-w-[820px] text-[42px] font-bold leading-[0.95] tracking-[-0.035em] text-[var(--ink)] sm:text-[58px] lg:text-[68px]"
        >
          {platformFree ? (
            <>
              Free to job hunt. <em className="font-accent">Unlimited</em> when you apply everywhere.
            </>
          ) : (
            <>
              Simple, <em className="font-accent">transparent</em> pricing.
            </>
          )}
        </motion.h1>
        <motion.p
          initial={{ opacity: 0, y: 18 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.6, delay: 0.2 }}
          className="mt-[22px] max-w-[520px] text-[17px] leading-[1.55] text-[var(--ink-dim)]"
        >
          {platformFree ? (
            <>
              Live jobs, the tracker, practice and AI mock interviews are free for every candidate.
              {" "}{ATS_UNLIMITED_LABEL} removes the daily limit on ATS checks and Match this JD.
            </>
          ) : (
            <>
              Start free with {PLANS.free.monthlyLimit} interviews a month. Upgrade any time for more
              sessions, full history and topic-level insight.
            </>
          )}
        </motion.p>

        {platformFree && (
          <div className="mt-[56px] grid grid-cols-1 border-y border-[var(--border-mid)] sm:grid-cols-2 lg:grid-cols-4">
            {FREE_STATS.map((item, i) => (
              <div
                key={item.label}
                className={`px-6 py-[22px] lg:first:pl-0 lg:last:pr-0 ${
                  i > 0 ? "border-t border-[var(--border-mid)] sm:border-t-0 lg:border-l" : ""
                } ${i > 1 ? "sm:border-t lg:border-t-0" : ""} ${i % 2 === 1 ? "sm:border-l" : ""}`}
              >
                <div className="font-mono text-[10px] uppercase tracking-[0.14em] text-[var(--ink-faint)]">
                  {item.label}
                </div>
                <div className="font-display mt-2 text-[19px] font-semibold tracking-[-0.02em] text-[var(--ink)]">
                  {item.value}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      <section className="mx-auto max-w-[1180px] px-6 pb-16 pt-12 sm:px-8">
        {error && (
          <p className="mb-6 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-4 py-3 text-sm" style={{ color: "var(--danger)" }}>
            {error}
          </p>
        )}

        {platformFree ? (
          <>
            <FreePlatformTiers
              user={!!user}
              loading={loadingPlan !== null}
              isCurrent={!!user?.ats_unlimited}
              currency={currency}
              billing={billing}
              setBilling={setBilling}
              discount={couponDiscount}
              onBuy={() => handleUpgrade("pro")}
              onStart={start}
              coupon={coupon}
            />
            <FreeCompare />
          </>
        ) : (
          <>
            <div className="mb-6 flex flex-wrap items-center justify-between gap-4">
              {coupon}
              {currency === "USD" && (
                <p className="text-xs text-[var(--ink-faint)]">
                  Prices in USD for reference — checkout is billed in INR.
                </p>
              )}
            </div>
            <LegacyTiers
              user={!!user}
              currentPlan={currentPlan}
              loadingPlan={loadingPlan}
              couponDiscount={couponDiscount}
              currency={currency}
              handleUpgrade={handleUpgrade}
              onStart={start}
            />
          </>
        )}

        <ScrollReveal>
          <div className="mt-[88px] grid grid-cols-1 items-center gap-6 rounded-[20px] border border-[var(--border)] bg-[var(--surface)] p-7 sm:p-9 lg:grid-cols-[1.3fr_auto]">
            <div className="max-w-[640px]">
              <div className="font-label mb-3">For hiring teams</div>
              <h2 className="font-display text-[26px] font-bold leading-[1.05] tracking-[-0.03em] text-[var(--ink)] sm:text-[30px]">
                Hiring teams use Enterprise
              </h2>
              <p className="mt-3 text-[15px] leading-relaxed text-[var(--ink-dim)]">
                The plans on this page are for candidates. Organizations that want to invite
                candidates, upload a question bank, and review scored reports use{" "}
                <Link href="/enterprise" className="underline underline-offset-4 hover:opacity-70">
                  EvaluLabs Enterprise
                </Link>
                , with seat and unlimited prices listed there. Invites can include{" "}
                <Link href="/blogs/interview-proctoring" className="underline underline-offset-4 hover:opacity-70">
                  camera proctoring
                </Link>
                , and coding rounds work the same way as in{" "}
                <Link href="/blogs/ai-coding-interview" className="underline underline-offset-4 hover:opacity-70">
                  practice
                </Link>
                .
              </p>
            </div>
            <Link
              href="/enterprise"
              className="justify-self-start rounded-full border border-[var(--border-mid)] px-[26px] py-[15px] text-[15px] font-semibold text-[var(--ink)] hover:border-[var(--ink)] lg:justify-self-end"
            >
              See Enterprise →
            </Link>
          </div>
        </ScrollReveal>

        <div className="mt-20 grid grid-cols-1 gap-10 lg:grid-cols-[0.8fr_1.2fr] lg:gap-[52px]">
          <div>
            <div className="font-label mb-3.5">FAQ</div>
            <h2 className="font-display text-[30px] font-bold leading-[1.04] tracking-[-0.032em] text-[var(--ink)] sm:text-[36px]">
              Fair questions, short answers.
            </h2>
          </div>
          <div>
            {(platformFree ? FREE_FAQS : FAQS).map((faq, i) => (
              <FaqItem key={faq.q} q={faq.q} a={faq.a} defaultOpen={i === 0} />
            ))}
          </div>
        </div>
      </section>

      <section className="mx-auto max-w-[1180px] px-6 pb-4 sm:px-8">
        <ScrollReveal>
          <div
            className="relative overflow-hidden rounded-[28px] px-8 py-14 sm:px-[54px] sm:py-[62px]"
            style={{ background: "var(--hero-bg)", color: "var(--hero-text)" }}
          >
            <div
              className="el-float pointer-events-none absolute -bottom-[100px] -right-[70px] h-[300px] w-[300px] rounded-full"
              style={{ background: "var(--lime)" }}
            />
            <div className="relative max-w-[620px]">
              <div className="mb-[18px] font-mono text-[10px] uppercase tracking-[0.16em] text-[var(--lime)]">
                Get prepared. Get hired.
              </div>
              <h2 className="font-display text-[36px] font-bold leading-none tracking-[-0.035em] sm:text-[52px]">
                Start free. Upgrade only if you need to.
              </h2>
              <p className="mt-[18px] max-w-[440px] text-base leading-relaxed text-[#A3A29A]">
                Upload your resume and see jobs ranked for you in minutes. No card needed.
              </p>
              <button
                onClick={start}
                className="mt-[30px] rounded-full px-[30px] py-4 text-[15px] font-bold text-[var(--ink)] hover:brightness-95"
                style={{ background: "var(--lime)" }}
              >
                {user ? "Go to dashboard →" : "Get started free →"}
              </button>
            </div>
          </div>
        </ScrollReveal>
      </section>

      <MarketingFooter />
    </div>
  );
}
