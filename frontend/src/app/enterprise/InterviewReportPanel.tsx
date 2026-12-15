"use client";
// The full interview report, as a side panel over the Interviews table.
// Loaded with next/dynamic only when a recruiter opens a report, so the long
// sections (and QuestionBreakdown) aren't in the Interviews tab's first download.
import { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { OrgCandidateInvite } from "@/lib/api";
import QuestionBreakdown from "@/components/QuestionBreakdown";
import { DecisionBar, ScoreSummary, StatusBadge, formatDuration, type InviteDetailEntry } from "./InterviewReport";

const FOCUSABLE = 'a[href], button:not([disabled]), textarea, input, select, summary, [tabindex]:not([tabindex="-1"])';

function SectionTitle({ children }: { children: React.ReactNode }) {
  return (
    <h3 className="text-xs font-semibold uppercase tracking-wider mb-2" style={{ color: "var(--ink-faint)" }}>
      {children}
    </h3>
  );
}

export default function InterviewReportPanel({ invite, entry, onClose, onRetry, onInviteChanged }: {
  /** Row merged with its detail; undefined while a shared link's invite loads. */
  invite: OrgCandidateInvite | undefined;
  entry: InviteDetailEntry | undefined;
  onClose: () => void;
  onRetry: () => void;
  /** A Select / Reject made here; updates the table row underneath. */
  onInviteChanged: (row: OrgCandidateInvite) => void;
}) {
  const panelRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const titleId = useId();
  const [shown, setShown] = useState(false);
  const [copied, setCopied] = useState(false);

  // Slide in, move focus inside, lock the page's scroll; undo all of it on close
  // and hand focus back to whatever opened the panel (its "View full report").
  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    // Lock the page on <html>, not <body>: globals.css gives <html> its own
    // scrollbar, so it is the page's scroller. Hiding <body>'s overflow instead
    // turns <body> into a clipping box and the sticky sidebar loses its place.
    const root = document.documentElement;
    const previousOverflow = root.style.overflow;
    root.style.overflow = "hidden";
    const frame = requestAnimationFrame(() => setShown(true));
    closeRef.current?.focus();
    return () => {
      cancelAnimationFrame(frame);
      root.style.overflow = previousOverflow;
      opener?.focus?.();
    };
  }, []);

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") {
      e.stopPropagation();
      onClose();
      return;
    }
    if (e.key !== "Tab" || !panelRef.current) return;
    // Keep Tab inside the panel while it is open.
    const items = [...panelRef.current.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => el.offsetParent !== null);
    if (items.length === 0) return;
    const first = items[0];
    const last = items[items.length - 1];
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  };

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(window.location.href);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard blocked: the address bar still has the link.
    }
  };

  const insights = invite?.insights;
  const completed = invite?.session_status === "completed";

  return createPortal(
    <div className="fixed inset-0 z-50" onKeyDown={onKeyDown}>
      <div
        aria-hidden
        onClick={onClose}
        className="absolute inset-0 transition-opacity duration-200 motion-reduce:transition-none"
        style={{ background: "rgba(6, 10, 20, 0.45)", opacity: shown ? 1 : 0 }}
      />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="absolute inset-y-0 right-0 flex w-full flex-col overflow-hidden shadow-[0_20px_60px_rgba(15,23,42,0.35)] transition-transform duration-300 ease-out motion-reduce:transition-none sm:w-[min(720px,92vw)]"
        style={{ background: "var(--surface)", transform: shown ? "translateX(0)" : "translateX(100%)" }}
      >
        <header
          className="sticky top-0 z-10 flex items-start justify-between gap-3 px-5 py-4 sm:px-6"
          style={{ background: "var(--surface)", borderBottom: "1px solid var(--border)" }}
        >
          <div className="min-w-0">
            <h2 id={titleId} className="font-display text-lg font-bold break-all" style={{ color: "var(--ink)" }}>
              {invite?.candidate_email ?? "Interview report"}
            </h2>
            {invite && (
              <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-sm" style={{ color: "var(--ink-dim)" }}>
                <span>{invite.role_title} — {invite.round_title}</span>
                <StatusBadge status={invite.candidate_status} />
                {invite.duration_seconds != null && <span>Duration {formatDuration(invite.duration_seconds)}</span>}
              </div>
            )}
            {invite?.session_status === "completed" && (
              <div className="mt-3">
                <DecisionBar invite={invite} onChanged={onInviteChanged} />
              </div>
            )}
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              onClick={copyLink}
              className="rounded-full px-3 py-1.5 text-xs font-semibold"
              style={{ border: "1px solid var(--border-mid)", color: "var(--ink)" }}
            >
              {copied ? "Link copied" : "Copy link"}
            </button>
            <button
              ref={closeRef}
              type="button"
              onClick={onClose}
              aria-label="Close report"
              className="grid h-8 w-8 place-items-center rounded-full text-sm"
              style={{ color: "var(--ink-dim)", border: "1px solid var(--border)" }}
            >
              ✕
            </button>
          </div>
        </header>

        <div className="flex-1 overflow-y-auto overscroll-contain px-5 py-5 sm:px-6 space-y-6">
          {entry === "failed" ? (
            <p className="text-sm" style={{ color: "var(--ink-dim)" }}>
              Could not load this report.{" "}
              <button type="button" className="underline" onClick={onRetry}>Try again</button>
            </p>
          ) : !invite || (completed && typeof entry !== "object") ? (
            <p className="text-sm" style={{ color: "var(--ink-faint)" }}>Loading the report…</p>
          ) : !completed ? (
            <p className="text-sm" style={{ color: "var(--ink-dim)" }}>
              {invite.session_status === "scoring"
                ? invite.scoring_error
                  ? "The assessment failed. Retry it from the candidate's row."
                  : "The assessment is still being generated. The report appears here once it's ready."
                : "There is no report yet: the candidate hasn't finished this interview."}
            </p>
          ) : (
            <>
              {invite.end_reason && (
                <p className="text-sm" style={{ color: "var(--ink-dim)" }}>
                  <span className="font-semibold" style={{ color: "var(--ink)" }}>Reason for ending:</span> {invite.end_reason}
                </p>
              )}

              <ScoreSummary scores={invite.scores} />

              {invite.feedback && (
                <section>
                  <SectionTitle>AI suggestion</SectionTitle>
                  <p className="text-sm whitespace-pre-line" style={{ color: "var(--ink)" }}>{invite.feedback}</p>
                </section>
              )}

              {insights?.questions && insights.questions.length > 0 && (
                <section>
                  <SectionTitle>Question by question</SectionTitle>
                  <QuestionBreakdown questions={insights.questions} strict />
                </section>
              )}

              {insights?.evidence && insights.evidence.length > 0 && (
                <section>
                  <SectionTitle>Excerpts from candidate answers</SectionTitle>
                  <ul className="space-y-2">
                    {insights.evidence.map((quote, index) => (
                      <li
                        key={index}
                        className="rounded-lg px-3 py-2 text-sm whitespace-pre-wrap"
                        style={{ background: "var(--surface-2)", borderLeft: "3px solid var(--border-mid)", color: "var(--ink)" }}
                      >
                        {quote}
                      </li>
                    ))}
                  </ul>
                </section>
              )}

              {insights?.improvement_areas && insights.improvement_areas.length > 0 && (
                <section>
                  <SectionTitle>Improvement areas</SectionTitle>
                  <ul className="space-y-1.5">
                    {insights.improvement_areas.map((item, i) => (
                      <li key={i} className="text-sm" style={{ color: "var(--ink-dim)" }}>
                        <span className="font-medium" style={{ color: "var(--ink)" }}>{item.area}:</span> {item.suggestion}
                      </li>
                    ))}
                  </ul>
                </section>
              )}

              {insights?.topics && insights.topics.length > 0 && (
                <section>
                  <SectionTitle>Topics covered</SectionTitle>
                  <div className="flex flex-wrap gap-2">
                    {insights.topics.map((topic, i) => (
                      <span
                        key={i}
                        className="text-xs px-2.5 py-1 rounded-full"
                        style={{ background: "var(--surface-2)", border: "1px solid var(--border)", color: "var(--ink-dim)" }}
                        title={topic.note}
                      >
                        {topic.name} · {topic.score}/10
                      </span>
                    ))}
                  </div>
                </section>
              )}
            </>
          )}
        </div>
      </div>
    </div>,
    document.body
  );
}
