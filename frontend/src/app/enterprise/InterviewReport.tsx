"use client";
// Shared by the Interviews table (EnterprisePage) and the full-report side
// panel (InterviewReportPanel, loaded on demand). Keep this file small: it is
// in the Interviews tab's first download, the panel is not.
import { useCallback, useEffect, useState } from "react";
import { organizations } from "@/lib/api";
import type { InviteDecision, OrgCandidateInvite, QuestionResult } from "@/lib/api";
import { ScoreBar } from "@/components/ui";
import { verdict } from "@/lib/questionVerdict";

export function formatDate(iso: string) {
  return new Date(iso).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
}

export const STATUS_STYLE: Record<OrgCandidateInvite["candidate_status"], { label: string; bg: string; color: string }> = {
  pending: { label: "Pending", bg: "#fff0cf", color: "#83500c" },
  live: { label: "Live", bg: "#e9edff", color: "#414b9a" },
  finished: { label: "Finished", bg: "var(--success-bg)", color: "#2F6B48" },
  expired: { label: "Expired", bg: "rgba(179,64,42,0.12)", color: "var(--danger)" },
};

export function StatusBadge({ status }: { status: OrgCandidateInvite["candidate_status"] }) {
  const s = STATUS_STYLE[status];
  return (
    <span className="inline-flex w-fit justify-self-start items-center justify-center whitespace-nowrap text-xs font-medium px-2.5 py-1.5 rounded-full" style={{ background: s.bg, color: s.color }}>
      {s.label}
    </span>
  );
}

// 2535 -> "42m 15s"; 3900 -> "1h 05m"; 40 -> "40s".
export function formatDuration(totalSeconds: number) {
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  if (hours > 0) return `${hours}h ${String(minutes).padStart(2, "0")}m`;
  if (minutes > 0) return `${minutes}m ${String(seconds).padStart(2, "0")}s`;
  return `${seconds}s`;
}

export function formatScores(scores: Record<string, number> | null) {
  if (!scores || scores.overall === undefined) return null;
  return `${scores.overall}/10`;
}

const SCORE_LABELS: Record<string, string> = {
  overall: "Overall",
  communication: "Communication",
  technical: "Technical",
  problem_solving: "Problem solving",
};

/** Overall ring plus the dimension bars. Renders nothing without scores. */
export function ScoreSummary({ scores, provisional = false }: {
  scores: Record<string, number> | null;
  /** The score is an automatic estimate (AI grading failed), not the AI's. */
  provisional?: boolean;
}) {
  const entries = scores ? Object.entries(scores).filter(([key]) => key in SCORE_LABELS) : [];
  if (entries.length === 0) return null;
  return (
    <div>
      <p className="text-xs font-bold mb-2" style={{ color: "var(--ink-faint)" }}>
        {provisional ? "Provisional scores (partly or fully estimated)" : "AI assessment scores"}
      </p>
      <div className="ui-card grid items-center gap-6 p-5 sm:grid-cols-[auto_1fr]">
        {scores?.overall !== undefined && (
          <div className="mx-auto grid h-28 w-28 place-items-center rounded-full"
            style={{ background: `conic-gradient(var(--success) ${Math.min(100, Math.max(0, scores.overall * 10))}%, var(--surface-2) 0)` }}>
            <div className="grid h-24 w-24 place-content-center rounded-full bg-white text-center">
              <strong className="text-2xl tabular-nums">{scores.overall}<small className="text-xs"> / 10</small></strong>
              <span className="text-xs">Overall</span>
            </div>
          </div>
        )}
        <div className="space-y-4">
          {entries.filter(([key]) => key !== "overall").map(([key, value]) => (
            <div key={key}>
              <div className="mb-1.5 flex justify-between gap-2 text-sm">
                <span>{SCORE_LABELS[key]}</span>
                <strong className="tabular-nums">{value}/10</strong>
              </div>
              <ScoreBar value={value} height={8} />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

const TALLY_ORDER = ["Strong", "Acceptable", "Weak", "Not answered", "Not reached"];

/** "10 questions · 6 strong · 3 acceptable · 1 not answered", or null without questions. */
export function questionTally(questions: QuestionResult[] | undefined) {
  if (!questions || questions.length === 0) return null;
  const counts = new Map<string, number>();
  for (const question of questions) {
    const { label } = verdict(question);
    counts.set(label, (counts.get(label) ?? 0) + 1);
  }
  const parts = TALLY_ORDER.filter((label) => counts.get(label)).map((label) => `${counts.get(label)} ${label.toLowerCase()}`);
  return [`${questions.length} question${questions.length === 1 ? "" : "s"}`, ...parts].join(" · ");
}

/** A finished invite's full detail (feedback + insights), or where fetching it is. */
export type InviteDetailEntry = OrgCandidateInvite | "loading" | "failed";

/**
 * One cache of full invite details (organizations.invites.detail) for the
 * whole Interviews table: the expanded row and the report panel read the same
 * entry, so opening the panel after the row costs no second request.
 *
 * `wanted` are the ids on screen (expanded row, open report). An id is fetched
 * when its row is completed (or not in the list at all: a shared link to an
 * invite on another page) and it isn't cached, or its cached copy was taken
 * before the row finished scoring.
 */
export function useInviteDetails(wanted: (number | null)[], invites: OrgCandidateInvite[]) {
  const [details, setDetails] = useState<Record<number, InviteDetailEntry>>({});

  const toLoad = wanted
    .filter((id): id is number => id != null)
    .filter((id, index, all) => all.indexOf(id) === index)
    .filter((id) => {
      const row = invites.find((invite) => invite.id === id);
      if (row && row.session_status !== "completed") return false;
      const entry = details[id];
      if (entry === undefined) return true;
      return typeof entry === "object" && row !== undefined && entry.session_status !== row.session_status;
    })
    .join(",");

  useEffect(() => {
    if (!toLoad) return;
    for (const id of toLoad.split(",").map(Number)) {
      setDetails((current) => ({ ...current, [id]: "loading" }));
      organizations.invites
        .detail(id)
        .then((full) => setDetails((current) => ({ ...current, [id]: full })))
        .catch(() => setDetails((current) => ({ ...current, [id]: "failed" })));
    }
  }, [toLoad]);

  const retry = (id: number) =>
    setDetails((current) => {
      const next = { ...current };
      delete next[id];
      return next;
    });

  /** Keep a cached copy in step with its row, whose page may have changed. A
   *  newly finished grade drops the copy, so the new report is fetched. */
  const patch = useCallback((row: Partial<OrgCandidateInvite> & { id: number }) =>
    setDetails((current) => {
      const entry = current[row.id];
      if (typeof entry !== "object") return current;
      if (row.session_status === "completed" && entry.session_status !== "completed") {
        const next = { ...current };
        delete next[row.id];
        return next;
      }
      return { ...current, [row.id]: { ...entry, ...row, feedback: entry.feedback, insights: entry.insights } };
    }), []);

  return { get: (id: number): InviteDetailEntry | undefined => details[id], retry, patch };
}

/**
 * The row's own fields (kept current by polling) over the fetched detail,
 * which alone carries feedback and insights. Either may be missing: no detail
 * yet, or a shared link to an invite that isn't in the loaded list.
 */
export function mergeInvite(row: OrgCandidateInvite | undefined, entry: InviteDetailEntry | undefined) {
  const detail = typeof entry === "object" ? entry : undefined;
  if (row && detail) return { ...detail, ...row, feedback: detail.feedback, insights: detail.insights };
  return row ?? detail;
}

export const DECISION_STYLE: Record<Exclude<InviteDecision, "">, { label: string; bg: string; color: string }> = {
  selected: { label: "Selected", bg: "var(--success-bg)", color: "#2F6B48" },
  rejected: { label: "Rejected", bg: "rgba(179,64,42,0.12)", color: "var(--danger)" },
};

export function DecisionBadge({ decision }: { decision?: InviteDecision }) {
  if (!decision) return <span className="text-xs" style={{ color: "var(--ink-faint)" }}>—</span>;
  const s = DECISION_STYLE[decision];
  return (
    <span className="inline-flex w-fit items-center whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-semibold" style={{ background: s.bg, color: s.color }}>
      {s.label}
    </span>
  );
}

/**
 * Select / Reject for a finished interview. Clicking the active choice clears
 * it. Shows the change at once and puts it back if saving fails; the saved
 * row from the server replaces it in the table (onChanged with saved = true).
 */
export function DecisionBar({ invite, onChanged, tour }: {
  invite: OrgCandidateInvite;
  onChanged: (row: OrgCandidateInvite, saved?: boolean) => void;
  tour?: string;
}) {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const current = invite.decision ?? "";

  const choose = async (choice: Exclude<InviteDecision, "">) => {
    const next: InviteDecision = current === choice ? "" : choice;
    const before = invite;
    setSaving(true);
    setError("");
    onChanged({ ...invite, decision: next });
    try {
      onChanged(await organizations.invites.setDecision(invite.id, next), true);
    } catch {
      onChanged(before);
      setError("Couldn't save the decision. Try again.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div data-tour={tour} className="flex flex-wrap items-center gap-2">
      <span className="text-xs font-bold" style={{ color: "var(--ink-faint)" }}>Decision</span>
      {(Object.keys(DECISION_STYLE) as Exclude<InviteDecision, "">[]).map((choice) => {
        const active = current === choice;
        const style = DECISION_STYLE[choice];
        return (
          <button
            key={choice}
            type="button"
            disabled={saving}
            aria-pressed={active}
            onClick={() => choose(choice)}
            title={active ? `Clear "${style.label}"` : undefined}
            className="rounded-full px-3.5 py-1.5 text-sm font-semibold transition-colors disabled:opacity-60"
            style={active
              ? { background: style.bg, color: style.color, border: `1px solid ${style.color}` }
              : { background: "var(--surface)", color: "var(--ink-dim)", border: "1px solid var(--border-mid)" }}
          >
            {active ? "✓ " : ""}{choice === "selected" ? "Select" : "Reject"}
          </button>
        );
      })}
      {error && <span className="text-xs" role="alert" style={{ color: "var(--danger)" }}>{error}</span>}
    </div>
  );
}

/** Grade the interview again: one whose scoring failed, or one with a provisional score. */
export function RetryAssessmentButton({ invite, onQueued, label = "Retry assessment", className = "" }: {
  invite: OrgCandidateInvite;
  onQueued: (id: number) => void;
  label?: string;
  className?: string;
}) {
  const [state, setState] = useState<"idle" | "sending" | "failed">("idle");
  const retry = async (e: React.MouseEvent) => {
    e.stopPropagation();
    setState("sending");
    try {
      await organizations.retryAssessment(invite.id);
      setState("idle");
      onQueued(invite.id);
    } catch {
      setState("failed");
    }
  };
  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <button
        type="button"
        onClick={retry}
        onKeyDown={(e) => e.stopPropagation()}
        disabled={state === "sending"}
        className={`rounded-full px-3.5 py-1.5 text-sm font-semibold disabled:opacity-50 ${className}`}
        style={{ background: "var(--surface)", color: "var(--ink)", border: "2px solid var(--ink)" }}
      >
        {state === "sending" ? "Retrying…" : label}
      </button>
      {state === "failed" && (
        <span className="text-xs" role="alert" style={{ color: "var(--danger)" }}>
          Could not restart the assessment. Refresh and try again.
        </span>
      )}
    </span>
  );
}

/**
 * Why there is no AI score yet, or why the score shown is provisional, with
 * Retry. Renders nothing for an ordinary graded or in-progress interview.
 */
export function AssessmentNotice({ invite, onQueued }: {
  invite: OrgCandidateInvite;
  onQueued: (id: number) => void;
}) {
  const failed = invite.session_status === "scoring" && !!invite.scoring_error;
  if (!failed && !invite.scoring_provisional) return null;
  const partial = invite.insights?.provisional?.reason === "partial";
  return (
    <div
      role="status"
      className="space-y-2 rounded-lg px-4 py-3 text-sm"
      style={{ background: failed ? "rgba(179,64,42,0.08)" : "#fff7e3", border: `2px solid ${failed ? "var(--danger)" : "#b8862f"}` }}
    >
      <p className="font-semibold" style={{ color: "var(--ink)" }}>
        {failed ? "Scoring failed" : "Provisional score"}
      </p>
      <p style={{ color: "var(--ink-dim)" }}>
        {failed
          ? "The AI assessment could not be generated. The candidate's answers are saved: open the transcript to read them."
          : partial
            ? `AI grading failed for ${invite.insights?.provisional?.auto_questions ?? "some"} question(s), so those are scored automatically from the key points the answers mention. The rest is the AI assessment.`
            : "AI grading could not be completed, so this score is an automatic estimate from the key points the answers mention. Retry for the full AI assessment."}
      </p>
      <RetryAssessmentButton invite={invite} onQueued={onQueued} label={failed ? "Retry assessment" : "Retry AI assessment"} />
    </div>
  );
}
