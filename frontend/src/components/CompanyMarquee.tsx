// Scrolling strip of company names on the landing page.
//
// These are companies EvaluLabs has mock interviews for (seed_companies) and
// companies whose public career boards feed the live jobs page
// (careers/data/job_boards.json). None of them is a customer or partner, so the
// row labels must stay factual ("Practice interviews for", "Live jobs from")
// rather than "Trusted by". Names are plain text, not logos, to avoid implying
// an endorsement.

export const INTERVIEW_COMPANIES = [
  "Google",
  "Microsoft",
  "Amazon",
  "Flipkart",
  "Meta",
  "Apple",
  "NVIDIA",
  "OpenAI",
  "Anthropic",
  "Stripe",
  "Airbnb",
  "Spotify",
  "Canva",
  "TCS",
  "Infosys",
];

export const JOB_COMPANIES = [
  "Swiggy",
  "Razorpay",
  "CRED",
  "Meesho",
  "Groww",
  "Paytm",
  "Freshworks",
  "BrowserStack",
  "Notion",
  "Figma",
  "Databricks",
  "Cloudflare",
  "Coinbase",
  "Vercel",
  "Duolingo",
  "Perplexity",
];

function Row({
  label,
  names,
  reverse = false,
}: {
  label: string;
  names: string[];
  reverse?: boolean;
}) {
  return (
    <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:gap-6">
      <div className="shrink-0 font-mono text-[10px] uppercase tracking-[0.14em] text-[var(--lime)] whitespace-nowrap sm:w-[200px]">
        {label}
      </div>
      <div className="marquee-mask relative min-w-0 flex-1 overflow-hidden">
        {/* Screen readers get the list once; the animated, duplicated track is decorative. */}
        <ul className="sr-only">
          {names.map((name) => (
            <li key={name}>{name}</li>
          ))}
        </ul>
        <div className={`marquee-track ${reverse ? "marquee-reverse" : ""}`} aria-hidden="true">
          {[0, 1].map((copy) => (
            <div key={copy} className="marquee-group">
              {names.map((name) => (
                <span key={name} className="flex items-center gap-2.5 whitespace-nowrap">
                  <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-[rgba(242,240,234,0.1)] font-display text-[13px] font-semibold text-[var(--hero-text)]">
                    {name.charAt(0)}
                  </span>
                  <span className="font-display text-[16px] font-semibold tracking-[-0.01em] text-[var(--hero-text)]">
                    {name}
                  </span>
                </span>
              ))}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

export default function CompanyMarquee() {
  return (
    <section
      aria-label="Companies on EvaluLabs"
      className="mx-auto max-w-[1180px] px-6 pt-[56px] sm:px-8"
    >
      <div
        className="flex flex-col gap-5 rounded-[24px] px-6 py-6 sm:px-8"
        style={{ background: "var(--hero-bg)", color: "var(--hero-text)" }}
      >
        <Row label="Practice interviews for" names={INTERVIEW_COMPANIES} />
        <Row label="Live jobs from" names={JOB_COMPANIES} reverse />
      </div>
    </section>
  );
}
