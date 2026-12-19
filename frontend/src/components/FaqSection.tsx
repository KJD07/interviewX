"use client";

import { useState, type ReactNode } from "react";
import Link from "next/link";
import { FiPlus } from "react-icons/fi";
import { HOME_FAQS } from "@/app/home-faqs";

/**
 * Answer-engine (AEO) surface: question-shaped headings with short,
 * self-contained answers that an assistant can quote without needing the rest
 * of the page, mirrored into FAQPage JSON-LD.
 *
 * Every answer is rendered unconditionally and collapsed with CSS, so it is
 * present in the server-rendered HTML for crawlers that don't run JavaScript
 * (the reason this used to be a native <details>). The open/close is animated
 * instead, which <details> cannot do: the browser un-hides its content in one
 * frame, so the panel snapped open and everything below it jumped.
 *
 * FAQPage JSON-LD is emitted by the server homepage, not from this client file.
 */

/** Open answers cycle through the playful accents, so a run of open questions reads as a set. */
const OPEN_TONES = ["var(--lime)", "var(--sky)", "var(--sun)", "var(--mint)", "var(--peach)", "var(--coral)"];

function FaqItem({ id, index, question, answer }: { id: string; index: number; question: string; answer: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <div
      className={`rounded-[22px] border-2 border-[var(--ink)] transition-[background-color,box-shadow,transform] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none ${
        open ? "-translate-x-0.5 -translate-y-0.5 shadow-[6px_6px_0_var(--ink)]" : "bg-[var(--surface)] hover:shadow-[3px_3px_0_var(--ink)]"
      }`}
      style={open ? { background: OPEN_TONES[index % OPEN_TONES.length] } : undefined}
    >
      <button
        type="button"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen((v) => !v)}
        className="flex w-full cursor-pointer items-center justify-between gap-5 rounded-[20px] px-5 py-[18px] text-left sm:px-6"
      >
        <h3 className="faq-q text-[16.5px] font-bold leading-snug tracking-[-0.01em] text-[var(--ink)]">{question}</h3>
        <span
          aria-hidden="true"
          className={`grid h-9 w-9 shrink-0 place-items-center rounded-full border-2 border-[var(--ink)] text-[var(--ink)] transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none ${
            open ? "rotate-45 bg-[var(--surface)]" : "bg-[var(--lime)]"
          }`}
        >
          <FiPlus size={18} />
        </span>
      </button>
      {/* Collapsed with grid-template-rows rather than max-height: the answer
          stays in the DOM at its natural height, so there is no guessed cap to
          clip long answers and no snap at the end of the transition. */}
      <div
        id={id}
        className="grid transition-[grid-template-rows] duration-[340ms] ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none"
        style={{ gridTemplateRows: open ? "1fr" : "0fr" }}
      >
        {/* Hidden from paint and screen readers once collapsed; visibility flips at the end of the close. */}
        <div
          className={`overflow-hidden transition-[visibility] duration-[340ms] motion-reduce:transition-none ${open ? "visible" : "invisible"}`}
        >
          <p className="max-w-[600px] px-5 pb-6 text-[15.5px] leading-relaxed text-[var(--ink)] sm:px-6">{answer}</p>
        </div>
      </div>
    </div>
  );
}

export function FaqAccordion({
  items,
  heading,
  idPrefix = "faq-a",
}: {
  items: { question: string; answer: ReactNode }[];
  heading: string;
  idPrefix?: string;
}) {
  return (
    <section
      id="faq"
      aria-labelledby={`${idPrefix}-h`}
      className="scroll-mt-24 mx-auto grid max-w-[1180px] grid-cols-1 gap-10 px-6 py-[88px] sm:px-8 lg:grid-cols-[0.8fr_1.2fr] lg:gap-[56px]"
    >
      <div className="lg:sticky lg:top-28 lg:self-start">
        <h2
          id={`${idPrefix}-h`}
          className="font-display text-[34px] font-bold leading-[1.02] tracking-[-0.035em] text-[var(--ink)] sm:text-[46px]"
        >
          {heading}
        </h2>
        <p className="mt-5 max-w-[340px] text-[15.5px] leading-relaxed text-[var(--ink-dim)]">
          Can&rsquo;t find yours?{" "}
          <Link
            href="/contact"
            className="font-bold text-[var(--ink)] underline decoration-[var(--lime)] decoration-4 underline-offset-4 hover:decoration-[var(--ink)]"
          >
            Ask us directly
          </Link>
          .
        </p>
      </div>

      <div className="flex flex-col gap-3">
        {items.map((faq, i) => (
          <FaqItem key={faq.question} id={`${idPrefix}-${i}`} index={i} question={faq.question} answer={faq.answer} />
        ))}
      </div>
    </section>
  );
}

/** Turns "evalulabs.com/<path>" in an answer into a link, keeping the text identical to the FAQ JSON-LD. */
function linkSitePaths(text: string): ReactNode {
  const parts = text.split(/(evalulabs\.com\/[a-z-]+)/);
  if (parts.length === 1) return text;
  return parts.map((part, i) =>
    i % 2 === 1 ? (
      <Link
        key={part}
        href={part.slice("evalulabs.com".length)}
        className="font-bold underline decoration-[var(--lime)] decoration-4 underline-offset-4 hover:decoration-[var(--ink)]"
      >
        {part}
      </Link>
    ) : (
      part
    ),
  );
}

const HOME_ITEMS = HOME_FAQS.map((f) => ({ ...f, answer: linkSitePaths(f.answer) }));

export default function FaqSection() {
  return <FaqAccordion items={HOME_ITEMS} heading="Questions we get a lot." />;
}
