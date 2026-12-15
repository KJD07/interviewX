import type { QuestionResult } from "@/lib/api";

/** How one graded question reads to a recruiter or candidate. Shared by the
 * full QuestionBreakdown and the one-line tally in the recruiter's table, so
 * both always agree (and the table needn't load QuestionBreakdown). */
export function verdict(result: QuestionResult): { label: string; color: string } {
  if (result.status === "not_reached") return { label: "Not reached", color: "var(--ink-faint)" };
  if (result.status === "skipped") return { label: "Not answered", color: "var(--danger)" };
  const score = result.score ?? 0;
  if (score >= 7) return { label: "Strong", color: "var(--success)" };
  if (score >= 5) return { label: "Acceptable", color: "var(--warn)" };
  return { label: "Weak", color: "var(--danger)" };
}

/** Colour for a 0–10 score: green from 7, amber from 5, red below. */
export function scoreTone(score: number) {
  if (score >= 7) return "var(--success)";
  if (score >= 5) return "var(--warn)";
  return "var(--danger)";
}

/** Average score per topic tag over the questions that were asked, weakest first. */
export function topicSummary(questions: QuestionResult[]) {
  const groups = new Map<string, { name: string; scores: number[] }>();
  for (const q of questions) {
    if (q.status === "not_reached" || q.score === null) continue;
    for (const tag of q.tags ?? []) {
      const key = tag.toLowerCase();
      const group = groups.get(key) ?? { name: tag, scores: [] };
      group.scores.push(q.score);
      groups.set(key, group);
    }
  }
  return [...groups.values()]
    .map((g) => ({ name: g.name, average: Math.round((g.scores.reduce((a, b) => a + b, 0) / g.scores.length) * 10) / 10 }))
    .sort((a, b) => a.average - b.average);
}

/** Average over the questions the candidate actually answered, or null if none. */
export function answeredScore(questions: QuestionResult[]) {
  const scores = questions.filter((q) => q.status === "answered" && q.score !== null).map((q) => q.score as number);
  if (scores.length === 0) return null;
  return { average: Math.round((scores.reduce((a, b) => a + b, 0) / scores.length) * 10) / 10, answered: scores.length };
}
