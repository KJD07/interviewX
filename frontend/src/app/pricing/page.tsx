"use client";

import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { FiCheck, FiFileText, FiMinus, FiTarget, FiX } from "react-icons/fi";
import { useAuth } from "@/context/AuthContext";
import MarketingNav from "@/components/MarketingNav";
import MarketingFooter from "@/components/MarketingFooter";
import { FaqAccordion } from "@/components/FaqSection";
import { DepthStage, Layer, TiltCard, useReveals, useRise } from "@/components/landing/kit";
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
import "@/app/landing.css";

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
      Yes.{" "}
      <Link href="/contact" className="font-bold underline decoration-[var(--coral)] decoration-[3px] underline-offset-4">
        Get in touch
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
    a: `Unlimited ATS checks, unlimited tailored resumes and Gmail drafts for jobs with a published hiring address. Free accounts can run the ATS resume check on ${ATS_FREE_DAILY_LIMIT} jobs a day and Match this JD on ${TAILOR_FREE_DAILY_LIMIT} jobs a day. ${ATS_UNLIMITED_LABEL} lets you check and tailor your resume for every job you apply to.`,
  },
  {
    q: "How do recruiter emails work?",
    a: "Turn on Has recruiter email in Live jobs to find eligible postings. Connect Gmail to save a draft with your resume attached, then review and send it in Gmail. You can prepare up to 20 drafts per day. If you skip the Gmail connection, you can open a prefilled email and attach the resume yourself.",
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

function Checks({ items }: { items: readonly string[] }) {
  return (
    <ul className="hm-checks">
      {items.map((f) => (
        <li key={f}>
          <span className="hm-check" aria-hidden="true">
            <FiCheck size={13} />
          </span>
          {f}
        </li>
      ))}
    </ul>
  );
}

function BillingToggle({ value, onChange }: { value: BillingPeriod; onChange: (b: BillingPeriod) => void }) {
  const options: { id: BillingPeriod; label: string }[] = [
    { id: "monthly", label: "Monthly" },
    { id: "yearly", label: "Yearly" },
  ];
  return (
    <fieldset className="hm-seg">
      <legend className="visually-hidden">Billing period</legend>
      {options.map((o) => (
        <span key={o.id}>
          <input
            type="radio"
            name="hm-billing"
            id={`hm-billing-${o.id}`}
            value={o.id}
            checked={value === o.id}
            onChange={() => onChange(o.id)}
          />
          <label htmlFor={`hm-billing-${o.id}`}>
            {o.label}
            {o.id === "yearly" && <span className="hm-seg-badge">{YEARLY_MONTHS_FREE} months free</span>}
          </label>
        </span>
      ))}
    </fieldset>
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
      <button type="button" onClick={() => setOpen(true)} className="hm-linkbtn">
        Have a partner or coupon code?
      </button>
    );
  }
  return (
    <div>
      <form
        className="hm-coupon"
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
          className="hm-input"
          autoFocus
        />
        <button type="submit" className="hm-btn hm-btn-s hm-btn-paper">
          Apply
        </button>
        {code && (
          <button type="button" onClick={onClear} className="hm-icon-btn" aria-label="Remove coupon">
            <FiX size={18} aria-hidden="true" />
          </button>
        )}
      </form>
      {message && (
        <p className="hm-coupon-msg" role="status">
          {message}
        </p>
      )}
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
      <div className="hm-toolbar">
        <BillingToggle value={billing} onChange={setBilling} />
        {currency === "USD" && <p className="hm-board-note">Prices in USD for reference. Checkout is billed in INR.</p>}
      </div>

      <div className="hm-plans">
        <div data-reveal="" style={{ "--i": 0 } as CSSProperties}>
          <TiltCard className="hm-plan" max={4}>
            <div className="hm-plan-head">
              <span className="hm-plan-name">Free</span>
              <span className="hm-plan-note">Jobs, tracker, practice, interviews</span>
            </div>
            <div className="hm-plan-price">
              <span className="hm-plan-n num">{formatPrice(0, currency)}</span>
              <span>forever</span>
            </div>
            <p className="hm-plan-sub">No card needed.</p>
            <Checks items={FREE_PLATFORM_FEATURES} />
            <button type="button" onClick={onStart} className="hm-btn hm-btn-paper">
              {user ? "Go to dashboard" : "Start free"}
            </button>
          </TiltCard>
        </div>

        <div data-reveal="" style={{ "--i": 1 } as CSSProperties}>
          <TiltCard className="hm-plan hm-plan-night" max={4}>
            <span className="hm-plan-badge">Applying everywhere</span>
            <div className="hm-plan-head">
              <span className="hm-plan-name">{ATS_UNLIMITED_LABEL}</span>
              <span className="hm-plan-note">Unlimited resume tools</span>
            </div>
            <div className="hm-plan-price">
              <AnimatePresence mode="wait" initial={false}>
                <motion.span
                  key={`${billing}-${price}`}
                  initial={{ opacity: 0, y: 12, rotateX: -60 }}
                  animate={{ opacity: 1, y: 0, rotateX: 0 }}
                  exit={{ opacity: 0, y: -12, rotateX: 60 }}
                  transition={{ duration: 0.25 }}
                  className="hm-plan-n num"
                >
                  {formatPrice(price, currency)}
                </motion.span>
              </AnimatePresence>
              <span>a {yearly ? "year" : "month"}</span>
              {discount > 0 && <span className="hm-plan-was">{formatPrice(list, currency)}</span>}
            </div>
            <p className="hm-plan-sub">
              {yearly ? (
                <>
                  {formatPrice(Math.round(price / 12), currency)} a month, billed once.{" "}
                  <span className="hm-plan-was">{formatPrice(fullYear, currency)}</span>{" "}
                  <strong>{YEARLY_MONTHS_FREE} months free</strong>
                </>
              ) : (
                <>
                  Or {formatPrice(ATS_UNLIMITED_YEARLY_RUPEES, currency)} a year,{" "}
                  <button type="button" onClick={() => setBilling("yearly")} className="hm-linkbtn">
                    {YEARLY_MONTHS_FREE} months free
                  </button>
                </>
              )}
            </p>
            <Checks items={ATS_UNLIMITED_FEATURES} />
            <button type="button" onClick={onBuy} disabled={loading || isCurrent} aria-busy={loading} className="hm-btn">
              {isCurrent
                ? "Active on your account"
                : loading
                ? "Redirecting to PayU…"
                : `Get ${ATS_UNLIMITED_LABEL} ${yearly ? "yearly" : "monthly"}`}
            </button>
          </TiltCard>
        </div>
      </div>

      <div className="hm-fine">
        {coupon}
        <p>Secure checkout by PayU: UPI, cards and netbanking.</p>
      </div>
    </>
  );
}

const COMPARE_ROWS: { label: string; free: string; paid: string }[] = [
  { label: "ATS resume check", free: `${ATS_FREE_DAILY_LIMIT} jobs a day`, paid: "Unlimited" },
  { label: "Match this JD (tailored resume PDF)", free: `${TAILOR_FREE_DAILY_LIMIT} jobs a day`, paid: "Unlimited" },
  { label: "Re-run on a job already used today", free: "yes", paid: "yes" },
  { label: "AI mock interviews", free: `${PLANS.max.monthlyLimit} a month`, paid: `${PLANS.max.monthlyLimit} a month` },
  { label: "Live jobs, ranked for your profile", free: "yes", paid: "yes" },
  { label: "Draft application emails to published hiring addresses", free: "no", paid: "yes" },
  { label: "Application tracker & apply kit", free: "yes", paid: "yes" },
  { label: "Typed role practice", free: "yes", paid: "yes" },
  { label: "AI insights & topic scoring", free: "yes", paid: "yes" },
];

function Cell({ v }: { v: ReactNode }) {
  if (v === "yes")
    return (
      <span className="hm-yes">
        <FiCheck size={14} aria-hidden="true" />
        <span className="visually-hidden">Included</span>
      </span>
    );
  if (v === "no")
    return (
      <span className="hm-no">
        <FiMinus size={16} aria-hidden="true" />
        <span className="visually-hidden">Not included</span>
      </span>
    );
  if (v === "Unlimited") return <span className="hm-pill">Unlimited</span>;
  return <>{v}</>;
}

function FreeCompare() {
  return (
    <section className="hm-section" aria-labelledby="hm-compare-h">
      <div className="container">
        <div className="hm-head-split" data-reveal="">
          <h2 id="hm-compare-h">Compare Free and ATS Unlimited</h2>
          <p className="lead">{ATS_UNLIMITED_LABEL} includes unlimited resume checks and tailoring, plus application email drafts for jobs with a published hiring address.</p>
        </div>
        <div className="hm-table-wrap" data-reveal="">
          <table className="hm-table">
            <thead>
              <tr>
                <th scope="col">Feature</th>
                <th scope="col">Free</th>
                <th scope="col">{ATS_UNLIMITED_LABEL}</th>
              </tr>
            </thead>
            <tbody>
              {COMPARE_ROWS.map((row) => (
                <tr key={row.label}>
                  <th scope="row">{row.label}</th>
                  <td><Cell v={row.free} /></td>
                  <td><Cell v={row.paid} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </section>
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
  const yesNo = (b: boolean) => (b ? "yes" : "no");
  const priority = (id: PlanId) => yesNo(PLANS[id].features.includes("Priority support"));
  const rows: { label: string; cells: ReactNode[] }[] = [
    { label: "Mock interviews a month", cells: [PLANS.free.monthlyLimit, ...PAID_PLAN_IDS.map((id) => PLANS[id].monthlyLimit ?? "Unlimited")] },
    { label: "Companies, roles & rounds", cells: ["Limited", ...PAID_PLAN_IDS.map(() => "All")] },
    { label: "Full dashboard & history", cells: [yesNo(PLANS.free.hasInsights), ...PAID_PLAN_IDS.map((id) => yesNo(PLANS[id].hasInsights))] },
    { label: "AI insights & topic scoring", cells: [yesNo(PLANS.free.hasInsights), ...PAID_PLAN_IDS.map((id) => yesNo(PLANS[id].hasInsights))] },
    { label: "Priority support", cells: [priority("free"), ...PAID_PLAN_IDS.map(priority)] },
    { label: "Draft application emails to published hiring addresses", cells: ["no", ...PAID_PLAN_IDS.map(() => "yes")] },
  ];

  return (
    <>
      <div className="hm-plans" data-count="4">
        <div data-reveal="">
          <TiltCard className="hm-plan" max={4}>
            <div className="hm-plan-head">
              <span className="hm-plan-name">{PLANS.free.label}</span>
              <span className="hm-plan-note">{PLAN_NOTES.free}</span>
            </div>
            <div className="hm-plan-price">
              <span className="hm-plan-n num">{formatPrice(0, currency)}</span>
              <span>a month</span>
            </div>
            <Checks items={PLANS.free.features} />
            <button type="button" onClick={onStart} disabled={loadingPlan !== null} className="hm-btn hm-btn-paper">
              {user ? "Go to dashboard" : "Start free"}
            </button>
          </TiltCard>
        </div>

        {PAID_PLAN_IDS.map((planId, i) => {
          const plan = PLANS[planId];
          const isBestValue = planId === "premium";
          const isCurrent = user && currentPlan === planId;
          return (
            <div key={planId} data-reveal="" style={{ "--i": i + 1 } as CSSProperties}>
              <TiltCard className={`hm-plan ${isBestValue ? "hm-plan-night" : ""}`} max={4}>
                {isBestValue && <span className="hm-plan-badge">Best value</span>}
                <div className="hm-plan-head">
                  <span className="hm-plan-name">{plan.label}</span>
                  {!isBestValue && <span className="hm-plan-note">{PLAN_NOTES[planId]}</span>}
                </div>
                <div className="hm-plan-price">
                  <span className="hm-plan-n num">{formatPrice(discountedPrice(plan.priceRupees), currency)}</span>
                  <span>a month</span>
                  {couponDiscount > 0 && <span className="hm-plan-was">{formatPrice(plan.priceRupees, currency)}</span>}
                </div>
                <Checks items={plan.features} />
                <button
                  type="button"
                  onClick={() => handleUpgrade(planId)}
                  disabled={loadingPlan !== null || isCurrent}
                  aria-busy={loadingPlan === planId}
                  className={`hm-btn ${isBestValue ? "" : "hm-btn-paper"}`}
                >
                  {isCurrent ? "Current plan" : loadingPlan === planId ? "Redirecting to PayU…" : `Choose ${plan.label}`}
                </button>
              </TiltCard>
            </div>
          );
        })}
      </div>

      <section className="hm-section" aria-labelledby="hm-compare-h">
        <div className="hm-head-split" data-reveal="">
          <h2 id="hm-compare-h">Everything in every plan</h2>
          {user && (
            <p className="lead">
              Currently on <strong>{PLANS[currentPlan].label}</strong>
            </p>
          )}
        </div>
        <div className="hm-table-wrap" data-reveal="">
          <table className="hm-table hm-table-wide">
            <thead>
              <tr>
                <th scope="col">Feature</th>
                <th scope="col">Free</th>
                {PAID_PLAN_IDS.map((id) => (
                  <th key={id} scope="col">{PLANS[id].label}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.label}>
                  <th scope="row">{row.label}</th>
                  {row.cells.map((c, i) => (
                    <td key={i}><Cell v={c} /></td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </>
  );
}

function HeroScene({ target, currency }: { target: React.RefObject<HTMLElement | null>; currency: DisplayCurrency }) {
  return (
    <DepthStage target={target} alt="The Free and ATS Unlimited plans side by side">
      <Layer z={-160} delay={0.35} className="hm-l-tracker">
        <div className="hm-card hm-card-sky">
          <p className="hm-card-k">ATS checks today</p>
          <p className="hm-card-v">3 of {ATS_FREE_DAILY_LIMIT} free checks used</p>
          <span className="hm-bar" aria-hidden="true">
            <i style={{ "--v": 3 / ATS_FREE_DAILY_LIMIT } as CSSProperties} />
          </span>
        </div>
      </Layer>
      <Layer z={0} delay={0.1} className="hm-l-board">
        <div className="hm-board">
          <div className="hm-board-head">
            <p className="hm-board-title">Free</p>
            <p className="hm-board-sort">No card needed</p>
          </div>
          <p className="hm-board-big num">{formatPrice(0, currency)}</p>
          <Checks items={FREE_PLATFORM_FEATURES.slice(0, 4)} />
        </div>
      </Layer>
      <Layer z={130} delay={0.55} className="hm-l-ats">
        <div className="hm-card hm-card-coral hm-ats-card">
          <FiFileText size={28} aria-hidden="true" />
          <div>
            <p className="hm-card-k">{ATS_UNLIMITED_LABEL}</p>
            <p className="hm-card-v">{formatPrice(PLANS.pro.priceRupees, currency)} a month</p>
          </div>
        </div>
      </Layer>
      <Layer z={190} delay={0.75} className="hm-l-voice">
        <div className="hm-card hm-card-sun hm-voice-card">
          <FiTarget size={20} aria-hidden="true" />
          <span>Match this JD, {TAILOR_FREE_DAILY_LIMIT} a day</span>
        </div>
      </Layer>
      <Layer z={240} delay={0.95} className="hm-l-offer">
        <div className="hm-sticker">
          <FiCheck size={18} aria-hidden="true" /> {YEARLY_MONTHS_FREE} months free yearly
        </div>
      </Layer>
    </DepthStage>
  );
}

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
  const root = useRef<HTMLDivElement>(null);
  const hero = useRef<HTMLElement>(null);
  const rise = useRise();
  useReveals(root);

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

  const faqs = (platformFree ? FREE_FAQS : FAQS).map((f) => ({ question: f.q, answer: f.a }));

  return (
    <div className="hm" ref={root}>
      <MarketingNav />

      <main id="main">
        <section className="hm-hero hm-hero-short" ref={hero} aria-labelledby="hm-hero-h">
          <div className="hm-hero-panel">
            <div className="container hm-hero-grid">
              <div className="hm-hero-text">
                <h1 id="hm-hero-h">
                  {platformFree ? (
                    <>
                      <motion.span className="hm-line" {...rise(0)}>Start free.</motion.span>
                      <motion.span className="hm-line hm-line-2" {...rise(0.12)}>Apply at your pace.</motion.span>
                    </>
                  ) : (
                    <>
                      <motion.span className="hm-line" {...rise(0)}>Simple pricing,</motion.span>
                      <motion.span className="hm-line hm-line-2" {...rise(0.12)}>out in the open.</motion.span>
                    </>
                  )}
                </h1>
                <motion.p className="lead" {...rise(0.24)}>
                  {platformFree ? (
                    <>
                      Live jobs, the tracker, practice and AI mock interviews are free for every candidate.{" "}
                      {ATS_UNLIMITED_LABEL} removes the daily limit on ATS checks and Match this JD.
                    </>
                  ) : (
                    <>
                      Start free with {PLANS.free.monthlyLimit} interviews a month. Upgrade any time for more sessions,
                      full history and topic-level insight.
                    </>
                  )}
                </motion.p>
                <motion.div className="hm-actions" {...rise(0.36)}>
                  <button type="button" onClick={start} className="hm-btn">
                    {user ? "Go to dashboard" : "Start free"}
                  </button>
                  <a href="#plans" className="hm-btn hm-btn-quiet">See the plans</a>
                </motion.div>
              </div>
              {platformFree && <HeroScene target={hero} currency={currency} />}
            </div>
          </div>
        </section>

        <section id="plans" className="hm-section hm-tint-lime" aria-labelledby="hm-plans-h">
          <div className="container">
            <h2 id="hm-plans-h" className="hm-band-h" data-reveal="">
              {platformFree ? "Free, or free plus no caps" : "Pick how often you practise"}
            </h2>
            {error && (
              <p className="hm-error" role="alert">
                {error}
              </p>
            )}
            {platformFree ? (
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
            ) : (
              <>
                <div className="hm-toolbar">
                  {coupon}
                  {currency === "USD" && <p className="hm-board-note">Prices in USD for reference. Checkout is billed in INR.</p>}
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
          </div>
        </section>

        {platformFree && <FreeCompare />}

        <section className="hm-section" aria-labelledby="hm-ent-h">
          <div className="container" data-reveal="">
            <TiltCard className="hm-callout" max={3}>
              <div>
                <h2 id="hm-ent-h">Hiring teams use Enterprise</h2>
                <p>
                  The plans on this page are for candidates. Organizations that want to invite candidates, upload a
                  question bank, and review scored reports use <Link href="/enterprise">EvaluLabs Enterprise</Link>, with
                  seat and unlimited prices listed there. Invites can include{" "}
                  <Link href="/blogs/interview-proctoring">camera proctoring</Link>, and coding rounds work the same way
                  as in <Link href="/blogs/ai-coding-interview">practice</Link>.
                </p>
              </div>
              <Link href="/enterprise" className="hm-btn hm-btn-ink">See Enterprise</Link>
            </TiltCard>
          </div>
        </section>

        <div className="hm-faq">
          <FaqAccordion items={faqs} heading="Fair questions, short answers." idPrefix="price-faq" />
        </div>

        <section className="hm-close" aria-labelledby="hm-close-h">
          <div className="container hm-close-grid">
            <div className="hm-close-text" data-reveal="">
              <h2 id="hm-close-h">Start free. Upgrade only if you need to.</h2>
              <p className="lead">Upload your resume and see jobs ranked for you in minutes. No card needed.</p>
              <button type="button" onClick={start} className="hm-btn hm-btn-ink">
                {user ? "Go to dashboard" : "Get started free"}
              </button>
            </div>
            {platformFree && (
              <div className="hm-fan" aria-hidden="true">
                {[
                  { mark: "F", title: "Free", meta: "Jobs, tracker, practice, interviews", fit: formatPrice(0, currency) },
                  { mark: "A", title: ATS_UNLIMITED_LABEL, meta: "No daily caps", fit: `${formatPrice(PLANS.pro.priceRupees, currency)} a month` },
                  { mark: "Y", title: "Yearly", meta: `${YEARLY_MONTHS_FREE} months free`, fit: `${formatPrice(ATS_UNLIMITED_YEARLY_RUPEES, currency)} a year` },
                ].map((c, i) => (
                  <div key={c.title} className="hm-fan-card" style={{ "--i": i } as CSSProperties}>
                    <span className="hm-job-mark">{c.mark}</span>
                    <span className="hm-job-title">{c.title}</span>
                    <span className="hm-job-meta">{c.meta}</span>
                    <span className="hm-job-fit">{c.fit}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>
      </main>

      <MarketingFooter />
    </div>
  );
}
