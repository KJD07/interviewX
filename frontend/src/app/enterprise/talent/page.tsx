"use client";

import { useEffect, useState } from "react";
import ProtectedRoute from "@/components/ProtectedRoute";
import AppShell from "@/components/AppShell";
import EnterprisePricingCard from "@/components/EnterprisePricingCard";
import { organizations, ApiError } from "@/lib/api";
import type { TalentCandidate, TalentSearchResult, TalentSuggestion } from "@/lib/api";
import { trackEvent } from "@/lib/posthog";

const field = { borderColor: "var(--border-mid)", color: "var(--ink)", background: "var(--surface)" } as const;

function scoreTone(score: number) {
  if (score >= 75) return { bg: "var(--success-bg)", fg: "#2F6B48" };
  if (score >= 50) return { bg: "rgba(180,115,30,0.12)", fg: "var(--warn)" };
  return { bg: "var(--surface-2)", fg: "var(--ink-dim)" };
}

function Chip({ children, muted = false }: { children: React.ReactNode; muted?: boolean }) {
  return (
    <span
      className="rounded-xl px-2.5 py-0.5 text-xs"
      style={
        muted
          ? { border: "1px dashed var(--border-mid)", color: "var(--ink-faint)" }
          : { background: "var(--surface-2)", color: "var(--ink)" }
      }
    >
      {children}
    </span>
  );
}

function years(y: number | null) {
  if (y === null || y === undefined) return "";
  return y < 1 ? "Fresher" : `${y % 1 === 0 ? y : y.toFixed(1)} yrs exp`;
}

function CandidateCard({ c, rank }: { c: TalentCandidate | TalentSuggestion; rank?: number }) {
  const score = "score" in c ? c.score : null;
  const tone = scoreTone(score ?? 0);
  const skills = "matched_skills" in c ? c.matched_skills : c.skills;
  const missingSkills = "missing_skills" in c ? c.missing_skills : [];
  const meta = [c.location, years(c.experience_years)].filter(Boolean).join(" · ");
  const links = [
    c.contact.linkedin_url && { href: c.contact.linkedin_url, label: "LinkedIn" },
    c.contact.github_url && { href: c.contact.github_url, label: "GitHub" },
    c.contact.portfolio_url && { href: c.contact.portfolio_url, label: "Portfolio" },
  ].filter(Boolean) as { href: string; label: string }[];

  return (
    <li className="rounded-[16px] p-4 sm:p-5" style={{ border: "1px solid var(--border-mid)", background: "var(--surface)" }}>
      <div className="flex items-start gap-4">
        {score !== null && (
          <div
            className="flex h-14 w-14 shrink-0 flex-col items-center justify-center rounded-[12px]"
            style={{ background: tone.bg, color: tone.fg }}
            title="Fit against your job description (0–100)"
          >
            <span className="font-display text-xl font-bold leading-none tabular-nums">{score}</span>
            <span className="mt-0.5 font-mono text-[9px] uppercase tracking-[0.1em]">fit</span>
          </div>
        )}
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-baseline gap-x-2">
            {rank !== undefined && <span className="font-mono text-[11px]" style={{ color: "var(--ink-faint)" }}>#{rank}</span>}
            <h3 className="font-display text-lg font-semibold tracking-[-0.02em]" style={{ color: "var(--ink)" }}>{c.name}</h3>
          </div>
          {(c.headline || c.current_role) && (
            <p className="text-sm" style={{ color: "var(--ink-dim)" }}>{c.headline || c.current_role}</p>
          )}
          {meta && <p className="mt-0.5 text-xs" style={{ color: "var(--ink-faint)" }}>{meta}</p>}
          {c.education && <p className="mt-0.5 text-xs" style={{ color: "var(--ink-faint)" }}>{c.education}</p>}

          {skills.length > 0 && (
            <div className="mt-3 flex flex-wrap gap-1.5">
              {skills.map((s) => <Chip key={s}>{s}</Chip>)}
            </div>
          )}
          {missingSkills.length > 0 && (
            <div className="mt-2 flex flex-wrap items-center gap-1.5">
              <span className="text-xs" style={{ color: "var(--ink-faint)" }}>Missing:</span>
              {missingSkills.map((s) => <Chip key={s} muted>{s}</Chip>)}
            </div>
          )}

          <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-sm">
            {c.contact.email && (
              <a href={`mailto:${c.contact.email}`} className="font-semibold underline underline-offset-2" style={{ color: "var(--ink)" }}>
                {c.contact.email}
              </a>
            )}
            {c.contact.phone && (
              <a href={`tel:${c.contact.phone.replace(/\s+/g, "")}`} style={{ color: "var(--ink-dim)" }}>{c.contact.phone}</a>
            )}
            {links.map((l) => (
              <a key={l.label} href={l.href} target="_blank" rel="noopener noreferrer" className="underline underline-offset-2" style={{ color: "var(--ink-dim)" }}>
                {l.label}
              </a>
            ))}
          </div>
        </div>
      </div>
    </li>
  );
}

function TalentSearch() {
  const [title, setTitle] = useState("");
  const [jd, setJd] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notMember, setNotMember] = useState(false);
  const [result, setResult] = useState<TalentSearchResult | null>(null);
  const [suggestions, setSuggestions] = useState<TalentSuggestion[] | null>(null);
  const [suggestionsError, setSuggestionsError] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    organizations.talentSuggestions(controller.signal).then(({ results }) => {
      setSuggestions(results);
    }).catch((err) => {
      if (controller.signal.aborted) return;
      if (err instanceof ApiError && err.status === 404) setNotMember(true);
      else setSuggestionsError(err instanceof ApiError ? err.detail : "Could not load suggested profiles.");
    });
    return () => controller.abort();
  }, []);

  const search = async () => {
    setBusy(true);
    setError("");
    try {
      const r = await organizations.talentSearch(jd, title);
      setResult(r);
      trackEvent("enterprise_talent_search", { results: r.results.length, pool: r.pool_size });
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) setNotMember(true);
      else setError(err instanceof ApiError ? err.detail : "Search failed. Please try again.");
    } finally {
      setBusy(false);
    }
  };

  if (notMember) {
    return (
      <div className="text-center">
        <p className="text-sm font-medium" style={{ color: "var(--ink)" }}>You&apos;re not a member of any organization yet.</p>
        <p className="mt-1 text-sm" style={{ color: "var(--ink-dim)" }}>Contact EvaluLabs to set up your company&apos;s account.</p>
        <EnterprisePricingCard className="mt-6" />
      </div>
    );
  }

  return (
    <>
      <div className="mb-7">
        <div className="font-label mb-2.5">Talent search</div>
        <h1 className="font-display text-[30px] sm:text-[36px] font-bold leading-none tracking-[-0.035em]" style={{ color: "var(--ink)" }}>
          Find candidates
        </h1>
        <p className="mt-3 max-w-[620px] text-sm" style={{ color: "var(--ink-dim)" }}>
          Paste your job description. We rank EvaluLabs candidates who have chosen to be visible to recruiters by how
          well their resume fits it: required skills, years of experience, job title and education.
        </p>
      </div>

      <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,0.95fr)_minmax(0,1.05fr)]">
        <div className="rounded-[16px] p-4 sm:p-[22px]" style={{ border: "1px solid var(--border-mid)", background: "var(--surface)" }} data-tour="ent-talent">
          <label className="block text-xs font-semibold mb-1.5" style={{ color: "var(--ink)" }} htmlFor="talent-title">
            Job title <span style={{ color: "var(--ink-faint)", fontWeight: 400 }}>(optional)</span>
          </label>
          <input
            id="talent-title"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="e.g. Backend Engineer"
            maxLength={200}
            className="w-full rounded-lg border px-3 py-2 text-sm sm:max-w-md"
            style={field}
          />
          <label className="mt-4 block text-xs font-semibold mb-1.5" style={{ color: "var(--ink)" }} htmlFor="talent-jd">
            Job description
          </label>
          <textarea
            id="talent-jd"
            value={jd}
            onChange={(e) => setJd(e.target.value)}
            rows={10}
            maxLength={20000}
            placeholder="Paste the full JD, including responsibilities and requirements…"
            className="w-full rounded-lg border px-3 py-2 text-sm leading-relaxed"
            style={field}
          />
          <div className="mt-3 flex flex-wrap items-center gap-3">
            <button
              onClick={search}
              disabled={busy || jd.trim().length < 50}
              className="rounded-xl px-5 py-2 text-sm font-semibold transition-opacity disabled:opacity-40"
              style={{ background: "var(--accent)", color: "var(--accent-ink)" }}
            >
              {busy ? "Finding candidates…" : "Find top candidates"}
            </button>
            {jd.trim().length > 0 && jd.trim().length < 50 && (
              <span className="text-xs" style={{ color: "var(--ink-faint)" }}>Paste a little more of the JD.</span>
            )}
          </div>
          {error && <p className="mt-3 text-sm" style={{ color: "var(--danger)" }}>{error}</p>}
        </div>

        {!result && (
          <section className="min-w-0" aria-live="polite">
            <h2 className="font-display text-xl font-bold tracking-[-0.025em]" style={{ color: "var(--ink)" }}>
              Suggested profiles
            </h2>
            {suggestionsError ? (
              <p className="mt-2 text-sm" style={{ color: "var(--danger)" }}>{suggestionsError}</p>
            ) : suggestions === null ? (
              <p className="mt-2 text-sm" style={{ color: "var(--ink-dim)" }}>Loading suggested profiles…</p>
            ) : suggestions.length === 0 ? (
              <p className="mt-2 text-sm" style={{ color: "var(--ink-dim)" }}>No suggested profiles yet.</p>
            ) : (
              <>
                <p className="mb-3 mt-1 text-sm" style={{ color: "var(--ink-dim)" }}>
                  Candidates with detailed profiles who are visible to recruiters.
                </p>
                <ul className="grid gap-3 md:grid-cols-2 xl:grid-cols-1">
                  {suggestions.map((candidate) => <CandidateCard key={candidate.id} c={candidate} />)}
                </ul>
              </>
            )}
          </section>
        )}

        {result && (
          <section className="min-w-0" aria-live="polite">
            <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
              <h2 className="font-display text-xl font-bold tracking-[-0.025em]" style={{ color: "var(--ink)" }}>
                {result.results.length > 0 ? `Top ${result.results.length} candidates` : "No matching candidates yet"}
              </h2>
              <span className="text-xs" style={{ color: "var(--ink-faint)" }}>
                {result.matched_count} of {result.pool_size} visible candidates match at least one skill
              </span>
            </div>
            {result.required_skills.length > 0 && (
              <div className="mb-4 flex flex-wrap items-center gap-1.5">
                <span className="text-xs" style={{ color: "var(--ink-faint)" }}>Skills we matched on:</span>
                {result.required_skills.map((s) => <Chip key={s}>{s}</Chip>)}
              </div>
            )}
            {result.results.length === 0 ? (
              <p className="text-sm" style={{ color: "var(--ink-dim)" }}>
                None of the candidates open to recruiters list these skills yet. Try a broader JD, or check back as more
                candidates join.
              </p>
            ) : (
              <ol className="flex flex-col gap-3">
                {result.results.map((c, i) => <CandidateCard key={c.id} c={c} rank={i + 1} />)}
              </ol>
            )}
          </section>
        )}
      </div>
    </>
  );
}

export default function EnterpriseTalentPage() {
  return (
    <ProtectedRoute>
      <AppShell enterprise>
        <div className="min-h-screen" style={{ background: "var(--page)" }}>
          <main className="mx-auto max-w-[1320px] px-4 pb-16 pt-8 sm:px-10 fade-up">
            <TalentSearch />
          </main>
        </div>
      </AppShell>
    </ProtectedRoute>
  );
}
