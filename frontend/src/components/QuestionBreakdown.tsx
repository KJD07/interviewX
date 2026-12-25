import MessageText from "@/components/MessageText";
import type { QuestionResult } from "@/lib/api";
import { answeredScore, scoreTone, topicSummary, verdict } from "@/lib/questionVerdict";

/**
 * Per-question grades behind the overall score. `strict` is a recruiter
 * assessment, where questions never reached also count as 0.
 */
export default function QuestionBreakdown({
  questions,
  strict = false,
}: {
  questions: QuestionResult[];
  strict?: boolean;
}) {
  const answered = questions.filter((q) => q.status === "answered").length;
  const reached = questions.filter((q) => q.status !== "not_reached").length;
  const counted = strict ? questions.length : reached;
  // Recruiters also see how well the candidate did on what they did answer,
  // since the strict overall drops whenever questions go unanswered.
  const onAnswered = answeredScore(questions);
  const answeredAverage =
    strict && onAnswered && onAnswered.answered < questions.length ? onAnswered.average : null;
  const topics = topicSummary(questions);
  return (
    <div>
      {topics.length > 0 && (
        <div className="mb-3">
          <p className="text-xs font-semibold mb-1.5" style={{ color: "var(--ink)" }}>
            By topic <span className="font-normal" style={{ color: "var(--ink-faint)" }}>· weakest first</span>
          </p>
          <div className="flex flex-wrap gap-1.5">
            {topics.map((t) => (
              <span
                key={t.name}
                className="text-xs px-2 py-1 rounded-md tabular-nums"
                style={{ background: "var(--surface)", border: "2px solid var(--ink)", color: "var(--ink-dim)" }}
              >
                {t.name} <span className="font-semibold" style={{ color: scoreTone(t.average) }}>{t.average}</span>
              </span>
            ))}
          </div>
        </div>
      )}
      {answeredAverage !== null && (
        <p className="text-sm mb-1.5" style={{ color: "var(--ink)" }}>
          Score on answered questions:{" "}
          <span className="font-semibold tabular-nums">{answeredAverage}/10</span>
        </p>
      )}
      <p className="text-xs mb-3" style={{ color: "var(--ink-dim)" }}>
        {answered} of {questions.length} questions answered. The overall score is the average of{" "}
        {strict ? "all" : "the"} {counted} {strict ? "questions" : `question${counted === 1 ? "" : "s"} reached`}, with
        unanswered questions counted as 0.
        {answeredAverage !== null && " The score on answered questions leaves the unanswered ones out."}
      </p>
      <ol className="space-y-2.5">
        {questions.map((q) => {
          const { label, color } = verdict(q);
          return (
            <li
              key={q.index}
              className="rounded-lg px-4 py-3"
              style={{ background: "var(--surface)", border: "2px solid var(--ink)" }}
            >
              <div className="flex items-start justify-between gap-3">
                <div className="text-sm font-medium min-w-0" style={{ color: "var(--ink)" }}>
                  <span style={{ color: "var(--ink-faint)" }}>Q{q.index + 1}. </span>
                  <MessageText text={q.question} />
                </div>
                <span className="shrink-0 text-xs font-semibold tabular-nums" style={{ color }}>
                  {label}
                  {q.score !== null && ` · ${q.score}/10`}
                  {q.auto && (
                    <span
                      className="ml-1.5 rounded px-1.5 py-0.5 text-[10px] font-semibold"
                      style={{ background: "#fff0cf", color: "#83500c" }}
                      title="AI grading failed for this question, so its score is estimated from the key points the answer mentions."
                    >
                      Auto-scored
                    </span>
                  )}
                </span>
              </div>
              {q.tags && q.tags.length > 0 && (
                <div className="flex flex-wrap gap-1 mt-1.5">
                  {q.tags.map((tag) => (
                    <span
                      key={tag}
                      className="text-[10px] px-1.5 py-0.5 rounded"
                      style={{ background: "var(--color-paper-2)", color: "var(--ink-dim)", border: "2px solid var(--ink)" }}
                    >
                      {tag}
                    </span>
                  ))}
                </div>
              )}
              {q.key_points && q.key_points.length > 0 ? (
                <ul className="mt-2 space-y-0.5">
                  {q.key_points.map((kp) => (
                    <li key={kp.point} className="flex gap-1.5 text-xs" style={{ color: "var(--ink-dim)" }}>
                      <span
                        aria-label={kp.covered ? "Covered" : "Not covered"}
                        className="shrink-0 font-semibold"
                        style={{ color: kp.covered ? "var(--success)" : "var(--danger)" }}
                      >
                        {kp.covered ? "✓" : "✗"}
                      </span>
                      <span>{kp.point}</span>
                    </li>
                  ))}
                </ul>
              ) : (
                q.covered && (
                  <p className="text-xs mt-1.5" style={{ color: "var(--ink-dim)" }}>
                    <span className="font-semibold" style={{ color: "var(--success)" }}>Got right: </span>
                    {q.covered}
                  </p>
                )
              )}
              {/* With a checklist, the unticked points already say what was missing. */}
              {q.key_points && q.key_points.length > 0 ? (
                q.wrong && (
                  <p className="text-xs mt-1" style={{ color: "var(--ink-dim)" }}>
                    <span className="font-semibold" style={{ color: "var(--danger)" }}>Incorrect: </span>
                    {q.wrong}
                  </p>
                )
              ) : (
                q.missed && (
                  <p className="text-xs mt-1" style={{ color: "var(--ink-dim)" }}>
                    <span className="font-semibold" style={{ color: "var(--danger)" }}>Missing: </span>
                    {q.missed}
                  </p>
                )
              )}
            </li>
          );
        })}
      </ol>
    </div>
  );
}
