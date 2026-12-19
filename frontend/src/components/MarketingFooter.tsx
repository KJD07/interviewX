import Image from "next/image";
import Link from "next/link";
import { FaLinkedin } from "react-icons/fa6";
import icon from "@/app/icon.png";
import { OPERATOR_LEGAL_NAME } from "@/lib/legal";

const COLUMNS: { head: string; links: { href: string; label: string; external?: boolean }[] }[] = [
  {
    head: "Product",
    links: [
      { href: "/#product", label: "Features" },
      { href: "/pricing", label: "Pricing" },
      { href: "/companies", label: "Companies" },
      { href: "/skills", label: "Skills" },
      { href: "/enterprise", label: "Hiring management" },
      { href: "/partner", label: "Partnership Program" },
    ],
  },
  {
    head: "Blogs",
    links: [
      { href: "/blogs/what-is-an-ai-interview-platform", label: "What is an AI interview platform?" },
      { href: "/blogs/ai-technical-interview", label: "Technical interviews" },
      { href: "/blogs/ai-coding-interview", label: "Coding interviews" },
      { href: "/blogs/interview-proctoring", label: "Proctoring" },
    ],
  },
  {
    head: "Company",
    links: [
      { href: "/about", label: "About" },
      { href: "/contact", label: "Contact" },
      { href: "https://www.linkedin.com/company/evalulabs/", label: "LinkedIn", external: true },
    ],
  },
  {
    head: "Legal",
    links: [
      { href: "/terms", label: "Terms" },
      { href: "/privacy", label: "Privacy" },
      { href: "/refund", label: "Refund" },
      { href: "/cancellation", label: "Cancellation" },
    ],
  },
];

const linkClass =
  "inline-flex min-h-8 items-center gap-2 text-[15px] text-[var(--night-dim)] underline decoration-transparent decoration-2 underline-offset-4 transition-colors duration-150 hover:text-[var(--hero-text)] hover:decoration-[var(--lime)]";

export default function MarketingFooter() {
  return (
    <footer className="px-3 pt-8">
      {/* Rounded on top only, flush with the bottom of the page. */}
      <div className="relative overflow-hidden rounded-t-[28px] bg-[var(--night)] text-[var(--night-dim)] sm:rounded-t-[40px]">
        <div className="site-width grid grid-cols-1 gap-x-8 gap-y-10 pt-14 min-[440px]:grid-cols-2 sm:pt-16 lg:grid-cols-[1.3fr_repeat(4,minmax(0,1fr))]">
          <div className="min-[440px]:col-span-2 lg:col-span-1">
            <Link href="/" className="font-display inline-flex items-center gap-2.5 text-xl font-bold tracking-[-0.025em] text-[var(--hero-text)]">
              <Image src={icon} alt="" width={30} height={30} className="rounded-lg" />
              EvaluLabs
            </Link>
            <p className="mt-4 max-w-[260px] text-[15px] leading-relaxed">
              Practice with the questions people were actually asked.
            </p>
          </div>
          {COLUMNS.map((col) => (
            <nav key={col.head} aria-label={col.head}>
              <p className="mb-4 text-[15px] font-bold text-[var(--lime)]">{col.head}</p>
              <ul className="flex flex-col gap-1.5">
                {col.links.map((l) => (
                  <li key={l.href}>
                    {l.external ? (
                      <a href={l.href} target="_blank" rel="noopener noreferrer" className={linkClass}>
                        <FaLinkedin size={15} aria-hidden="true" /> {l.label}
                      </a>
                    ) : (
                      <Link href={l.href} className={linkClass}>
                        {l.label}
                      </Link>
                    )}
                  </li>
                ))}
              </ul>
            </nav>
          ))}
        </div>

        <div className="site-width mt-14 flex flex-col justify-between gap-2 border-t-2 border-[var(--night-2)] py-6 text-[14px] sm:flex-row">
          <span>© {new Date().getFullYear()} EvaluLabs</span>
          <span>Operated by {OPERATOR_LEGAL_NAME}</span>
        </div>

        <p
          aria-hidden="true"
          className="font-display pointer-events-none -mb-[0.2em] select-none whitespace-nowrap text-center text-[clamp(4.5rem,19vw,18rem)] font-bold leading-[0.9] tracking-[-0.06em] text-[var(--lime)]"
        >
          EvaluLabs
        </p>
      </div>
    </footer>
  );
}
