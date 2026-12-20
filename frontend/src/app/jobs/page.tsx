"use client";
import { useCallback, useEffect, useState } from "react";
import ProtectedRoute from "@/components/ProtectedRoute";
import AppShell from "@/components/AppShell";
import CompanyLogo from "@/components/CompanyLogo";
import JobDescription from "@/components/JobDescription";
import ApplyKit from "@/components/ApplyKit";
import { GmailScript, RecruiterEmailButton } from "@/components/GmailDraft";
import { useAuth } from "@/context/AuthContext";
import PaginationControls from "@/components/PaginationControls";
import { Skeleton } from "@/components/Skeleton";
import { PageContainer, PageHeader, Card, EmptyState, Notice, ScoreBar, IconBriefcase, IconSearch } from "@/components/ui";
import Link from "next/link";
import { careers, ApiError } from "@/lib/api";
import { trackEvent } from "@/lib/posthog";
import { openingPath } from "@/lib/openings";
import type {
  AtsKeyword, AtsQuota, CandidateProfile, Job, JobFilters, ResumeCheckResult, TailoredResumeResult, WorkMode,
} from "@/lib/api";

const WORK_MODES: { id: WorkMode; label: string }[] = [
  { id: "remote", label: "Remote" },
  { id: "hybrid", label: "Hybrid" },
  { id: "onsite", label: "On-site" },
];
const EXP_TOP = 15; // slider's last stop means "15+ years"
const REGIONS: { id: NonNullable<JobFilters["region"]>; label: string }[] = [
  { id: "india", label: "India & remote-friendly" },
  { id: "", label: "Worldwide" },
];
const POSTED: { id: NonNullable<JobFilters["posted"]>; label: string }[] = [
  { id: "", label: "Any time" },
  { id: "1", label: "Past 24 hours" },
  { id: "3", label: "Past 3 days" },
  { id: "7", label: "Past week" },
  { id: "30", label: "Past month" },
];
const MODE_LABEL: Record<string, string> = { remote: "Remote", hybrid: "Hybrid", onsite: "On-site" };

function expLabel(min: number | null, max: number | null) {
  if (min === null) return "";
  if (max === null) return `${min}+ yrs`;
  return min === max ? `${min} yrs` : min === 0 && max <= 1 ? "Fresher" : `${min}–${max} yrs`;
}

function timeAgo(iso: string) {
  const h = Math.floor((Date.now() - new Date(iso).getTime()) / 3_600_000);
  if (h < 1) return "just now";
  return h < 24 ? `${h}h ago` : `${Math.floor(h / 24)}d ago`;
}

type ChipTone = "ok" | "miss" | "warn" | "soft";
const CHIP_CLASS: Record<ChipTone, string> = { ok: "tag-success", miss: "tag-danger", warn: "tag-warn", soft: "tag-outline" };

function Chip({ text, tone }: { text: string; tone: ChipTone }) {
  return <span className={`tag ${CHIP_CLASS[tone]}`}>{text}</span>;
}

// required = only "required"; not required = everything else (general mentions + nice-to-haves).
function keywordsWhere(result: ResumeCheckResult, status: AtsKeyword["status"], required?: boolean) {
  return result.keywords
    .filter((k) => k.status === status && (required === undefined || (k.importance === "required") === required))
    .map((k) => k.label);
}

function KeywordGroup({ title, tone, items }: { title: string; tone: ChipTone; items: string[] }) {
  if (!items.length) return null;
  return (
    <div>
      <p className="text-xs mb-1.5" style={{ color: "var(--ink-dim)" }}>{title}</p>
      <div className="flex flex-wrap gap-1.5">
        {items.map((k) => <Chip key={k} text={k} tone={tone} />)}
      </div>
    </div>
  );
}

function Badge({ children, strong = false }: { children: React.ReactNode; strong?: boolean }) {
  return <span className={`tag ${strong ? "tag-success" : ""}`}>{children}</span>;
}

function Toggle({ on, onClick, children }: { on: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button type="button" onClick={onClick} aria-pressed={on} className="chip">
      {children}
    </button>
  );
}

function FilterRow({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:gap-3">
      <span className="font-label sm:w-24 shrink-0">{label}</span>
      <div className="flex flex-wrap gap-1.5">{children}</div>
    </div>
  );
}

// Free-text multi-select: Enter or comma adds the typed text as a chip.
function TagInput({
  values, onChange, placeholder, className = "",
}: { values: string[]; onChange: (v: string[]) => void; placeholder: string; className?: string }) {
  const [text, setText] = useState("");
  const add = () => {
    const t = text.trim();
    setText("");
    if (t && !values.some((v) => v.toLowerCase() === t.toLowerCase())) onChange([...values, t]);
  };
  return (
    <label className={`ui-search flex flex-wrap items-center gap-1.5 rounded-[22px] px-4 py-1.5 min-h-11 ${className}`}>
      <span style={{ color: "var(--ink-faint)" }}><IconSearch /></span>
      {values.map((v) => (
        <span key={v} className="tag inline-flex items-center gap-1">
          {v}
          <button type="button" aria-label={`Remove ${v}`} onClick={() => onChange(values.filter((x) => x !== v))}>×</button>
        </span>
      ))}
      <input
        type="text"
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if ((e.key === "Enter" || e.key === ",") && text.trim()) { e.preventDefault(); add(); }
          else if (e.key === "Backspace" && !text && values.length) onChange(values.slice(0, -1));
        }}
        onBlur={add}
        placeholder={values.length ? "Add another…" : placeholder}
        className="flex-1 min-w-[8rem] h-8 bg-transparent text-sm border-0 outline-none"
        style={{ color: "var(--ink)" }}
      />
    </label>
  );
}

// Dual-thumb years-of-experience slider. Drags update locally; the filter is committed once the thumb settles.
function ExperienceRange({ min, max, onCommit }: { min: number; max: number; onCommit: (min: number, max: number) => void }) {
  const [range, setRange] = useState<[number, number]>([min, max]);
  useEffect(() => setRange([min, max]), [min, max]);
  useEffect(() => {
    if (range[0] === min && range[1] === max) return;
    const t = setTimeout(() => onCommit(range[0], range[1]), 350);
    return () => clearTimeout(t);
  }, [range, min, max, onCommit]);

  const [lo, hi] = range;
  const pct = (v: number) => `${(v / EXP_TOP) * 100}%`;
  const text = lo === 0 && hi === EXP_TOP ? "Any experience" : `${lo} – ${hi >= EXP_TOP ? `${EXP_TOP}+` : hi} years`;
  return (
    <div className="w-full sm:max-w-sm">
      <div className="text-[13px] font-semibold mb-1.5 tabular-nums" style={{ color: "var(--ink)" }}>{text}</div>
      <div className="range-dual">
        <div className="range-track" />
        <div className="range-fill" style={{ left: pct(lo), right: `calc(100% - ${pct(hi)})` }} />
        <input type="range" min={0} max={EXP_TOP} step={1} value={lo} aria-label="Minimum years of experience"
          onChange={(e) => setRange([Math.min(Number(e.target.value), hi), hi])} />
        <input type="range" min={0} max={EXP_TOP} step={1} value={hi} aria-label="Maximum years of experience"
          onChange={(e) => setRange([lo, Math.max(Number(e.target.value), lo)])} />
      </div>
      {(lo > 0 || hi < EXP_TOP) && (
        <div className="mt-1.5 text-[11px] leading-snug" style={{ color: "var(--ink-faint)" }}>
          Showing only jobs that state their required experience.
        </div>
      )}
    </div>
  );
}

// kind "tailor" = Match this JD; default = ATS check.
type QuotaHandler = (q: AtsQuota, kind?: "tailor") => void;

function CheckPanel({ job, profile, onQuota }: { job: Job; profile: CandidateProfile | null; onQuota: QuotaHandler }) {
  const hasProfileResume = !!profile?.has_resume;
  // null = follow the profile, which may still be loading when a shared job
  // link opens this panel; only an explicit click pins the choice.
  const [choice, setUseOther] = useState<boolean | null>(null);
  const useOther = choice ?? !hasProfileResume;
  const [resume, setResume] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [limitHit, setLimitHit] = useState(false);
  const [result, setResult] = useState<ResumeCheckResult | null>(null);

  const run = async () => {
    setBusy(true);
    setError("");
    setLimitHit(false);
    try {
      const r = await careers.checkResume(job.id, useOther ? { file, text: resume } : {});
      setResult(r);
      onQuota(r.ats_quota);
      trackEvent("ats_check_completed", { job_id: job.id, own_resume: useOther });
    } catch (e) {
      setError(e instanceof ApiError ? e.detail : "Something went wrong.");
      setLimitHit(e instanceof ApiError && e.code === "ats_daily_limit");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="rounded-[18px] p-4 sm:p-5 space-y-3.5" style={{ background: "var(--t-sky)", border: "2px solid var(--ink)" }}>
      <div className="font-label">ATS resume check</div>
      {hasProfileResume && !useOther ? (
        <p className="text-[13px]" style={{ color: "var(--ink-dim)" }}>
          Using your profile resume <strong style={{ color: "var(--ink)" }}>{profile?.resume_filename}</strong> ·{" "}
          <button className="underline" onClick={() => setUseOther(true)}>use a different one</button>
        </p>
      ) : (
        <>
          <div>
            <label className="text-xs block mb-1.5" style={{ color: "var(--ink-dim)" }}>
              Upload resume (PDF, DOCX or text, max 5 MB) — or paste it below
              {hasProfileResume && (
                <> · <button className="underline" onClick={() => setUseOther(false)}>use my profile resume</button></>
              )}
            </label>
            <input
              type="file"
              accept=".pdf,.docx,.txt,.md,.rtf"
              onChange={(e) => setFile(e.target.files?.[0] ?? null)}
              className="text-sm w-full file:mr-3 file:h-8 file:px-3.5 file:rounded-full file:border file:border-solid file:border-[color:var(--border-mid)] file:bg-[var(--surface)] file:text-[color:var(--ink)] file:text-[13px] file:font-semibold file:cursor-pointer"
              style={{ color: "var(--ink)" }}
            />
          </div>
          <textarea
            disabled={!!file}
            value={resume}
            onChange={(e) => setResume(e.target.value)}
            rows={5}
            placeholder="Paste your resume text here…"
            className="ui-input"
          />
        </>
      )}
      <button
        onClick={run}
        disabled={busy || (useOther && !file && resume.trim().length < 100)}
        className="btn btn-primary btn-sm w-full sm:w-auto"
      >
        {busy ? "Checking…" : "Check ATS score"}
      </button>
      {error && (
        <p className="text-sm" style={{ color: "var(--danger)" }}>
          {error}
          {limitHit && (
            <>
              {" "}
              <Link href="/pricing" className="underline font-medium">See ATS Unlimited →</Link>
            </>
          )}
        </p>
      )}
      {result && (
        <div className="space-y-3 pt-1">
          <div className="ui-card p-4">
            <div className="flex items-baseline justify-between gap-3 mb-2.5">
              <span className="ui-figure text-[48px] tabular-nums" style={{ color: "var(--ink)" }}>
                {result.ats_score}
                <span className="font-display not-italic text-[16px] font-bold" style={{ color: "var(--color-ink-2)" }}>/100</span>
              </span>
              <span className="text-[11.5px] font-bold" style={{ color: "var(--ink-faint)" }}>ATS score</span>
            </div>
            <ScoreBar value={result.ats_score} outOf={100} />
            {result.ai_fit !== undefined && (
              <p className="text-xs mt-2.5" style={{ color: "var(--ink-dim)" }}>
                AI fit assessment: <strong style={{ color: "var(--ink)" }}>{result.ai_fit}/100</strong>
              </p>
            )}
          </div>
          {result.breakdown.length > 0 && (
            <div className="space-y-2">
              {result.breakdown.map((p) => (
                <div key={p.key}>
                  <div className="flex items-baseline justify-between text-xs mb-1" style={{ color: "var(--ink-dim)" }}>
                    <span>
                      {p.label} <span style={{ color: "var(--ink-faint)" }}>· {p.weight}%</span>
                    </span>
                    <span className="tabular-nums font-semibold" style={{ color: "var(--ink)" }}>{p.score}</span>
                  </div>
                  <ScoreBar value={p.score} outOf={100} height={4} />
                </div>
              ))}
              {result.experience.required_years !== null && (
                <p className="text-xs" style={{ color: "var(--ink-faint)" }}>
                  Asks for {result.experience.required_years}+ years · we count{" "}
                  {result.experience.resume_years === null ? "no dated roles" : `~${result.experience.resume_years} years`} on your resume
                </p>
              )}
            </div>
          )}
          <KeywordGroup title="Missing — required" tone="miss" items={keywordsWhere(result, "missing", true)} />
          <KeywordGroup title="Missing — nice to have" tone="soft" items={keywordsWhere(result, "missing", false)} />
          <KeywordGroup
            title="Implied — write these out, ATS filters match exact words"
            tone="warn"
            items={keywordsWhere(result, "implied")}
          />
          <KeywordGroup title="Matched" tone="ok" items={keywordsWhere(result, "matched")} />
          {result.suggestions.length > 0 && (
            <div>
              <p className="text-xs mb-1.5" style={{ color: "var(--ink-dim)" }}>How to improve</p>
              <ul className="space-y-1.5 text-[13px] list-disc pl-4" style={{ color: "var(--ink)" }}>
                {result.suggestions.map((t) => <li key={t}>{t}</li>)}
              </ul>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

// "Match this JD": a tailored copy of the profile's LaTeX resume for this posting (rule-based, free).
function TailorPanel({ job, profile, onQuota }: { job: Job; profile: CandidateProfile | null; onQuota: QuotaHandler }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [limitHit, setLimitHit] = useState(false);
  const [result, setResult] = useState<TailoredResumeResult | null>(null);
  const [confirmed, setConfirmed] = useState<string[]>([]);
  const [addSummary, setAddSummary] = useState(false);
  const [ranWithSummary, setRanWithSummary] = useState(false);
  const [downloading, setDownloading] = useState<"" | "pdf" | "tex">("");

  if (!profile?.has_latex_resume) {
    return (
      <div className="rounded-[18px] p-4 sm:p-5 space-y-2" style={{ background: "var(--t-sky)", border: "2px solid var(--ink)" }}>
        <div className="font-label">Match this JD</div>
        <p className="text-[13px]" style={{ color: "var(--ink-dim)" }}>
          Get a copy of your resume tailored to this posting, ready to download as a PDF. Add your resume&apos;s LaTeX source
          on your <Link href="/profile" className="underline font-medium" style={{ color: "var(--ink)" }}>profile</Link> to use it.
        </p>
      </div>
    );
  }

  const run = async (skills: string[], summary: boolean) => {
    setBusy(true);
    setError("");
    try {
      setLimitHit(false);
      const r = await careers.tailorResume(job.id, skills, summary);
      setResult(r);
      onQuota(r.tailor_quota, "tailor");
      setRanWithSummary(summary);
      setConfirmed(skills.filter((s) => r.confirmable.some((c) => c.skill === s)));
      trackEvent("resume_tailored", { job_id: job.id, before: r.before.ats_score, after: r.after.ats_score, confirmed: skills.length });
    } catch (e) {
      setError(e instanceof ApiError ? e.detail : "Something went wrong.");
      setLimitHit(e instanceof ApiError && e.code === "tailor_daily_limit");
    } finally {
      setBusy(false);
    }
  };

  const download = async (format: "pdf" | "tex") => {
    if (!result) return;
    setDownloading(format);
    setError("");
    try {
      await careers.downloadTailored(result.id, format);
      trackEvent("tailored_resume_downloaded", { job_id: job.id, format });
    } catch (e) {
      setError(e instanceof ApiError ? e.detail : "Download failed.");
    } finally {
      setDownloading("");
    }
  };

  const toggle = (skill: string) =>
    setConfirmed((c) => (c.includes(skill) ? c.filter((s) => s !== skill) : [...c, skill]));
  const gain = result ? result.after.ats_score - result.before.ats_score : 0;
  // Ticked skills already applied in this result vs ones waiting for a re-run.
  const applied = new Set(result?.added_skills.map((a) => a.skill) ?? []);
  const pending = confirmed.some((s) => !applied.has(s)) || (!!result && addSummary !== ranWithSummary);

  return (
    <div className="rounded-[18px] p-4 sm:p-5 space-y-3.5" style={{ background: "var(--t-sky)", border: "2px solid var(--ink)" }}>
      <div className="font-label">Match this JD</div>
      <p className="text-[13px]" style={{ color: "var(--ink-dim)" }}>
        Tailors a copy of <strong style={{ color: "var(--ink)" }}>{profile.resume_latex_filename || "your LaTeX resume"}</strong> to
        this posting: uses its wording and adds skills you&apos;ve already shown, keeping your layout as it is. It never
        changes your titles, dates or experience, and your original stays as it is.
      </p>
      <button onClick={() => run(confirmed, addSummary)} disabled={busy} className="btn btn-primary btn-sm w-full sm:w-auto">
        {busy ? "Tailoring…" : result ? (pending ? "Update" : "Run again") : "Match this JD"}
      </button>
      {error && (
        <p className="text-sm" style={{ color: "var(--danger)" }}>
          {error}
          {limitHit && (
            <>
              {" "}
              <Link href="/pricing" className="underline font-medium">See ATS Unlimited →</Link>
            </>
          )}
        </p>
      )}
      {result && (
        <div className="space-y-3 pt-1">
          <div className="ui-card p-4">
            <div className="flex items-baseline justify-between gap-3 mb-2.5">
              <span className="font-display text-[28px] font-bold leading-none tracking-[-0.03em] tabular-nums" style={{ color: "var(--ink)" }}>
                <span style={{ color: "var(--ink-faint)" }}>{result.before.ats_score}</span>
                <span className="text-[18px] mx-1.5" style={{ color: "var(--ink-faint)" }}>→</span>
                {result.after.ats_score}
                <span className="text-[14px] font-medium" style={{ color: "var(--ink-faint)" }}>/100</span>
              </span>
              <span className="text-[11.5px] font-bold" style={{ color: gain > 0 ? "var(--success)" : "var(--ink-faint)" }}>
                {gain > 0 ? `+${gain} ATS` : "ATS score"}
              </span>
            </div>
            <ScoreBar value={result.after.ats_score} outOf={100} />
            {result.layout && (
              <p className="text-xs mt-2.5" style={{ color: result.layout.unreadable.length || result.layout.pages_after > result.layout.pages_before ? "var(--warn)" : "var(--success)" }}>
                Layout check: {result.layout.pages_before} → {result.layout.pages_after} page{result.layout.pages_after === 1 ? "" : "s"} ·{" "}
                {result.layout.unreadable.length
                  ? `${result.layout.unreadable.length} word${result.layout.unreadable.length === 1 ? "" : "s"} not readable as text`
                  : `all ${result.layout.words_checked} words read back from the PDF`}
                {!result.layout.unreadable.length && result.layout.pages_after <= result.layout.pages_before && " ✓"}
              </p>
            )}
          </div>
          <div className="flex flex-wrap gap-2">
            <button className="btn btn-primary btn-sm" disabled={!!downloading || pending} onClick={() => download("pdf")}>
              {downloading === "pdf" ? "Building PDF…" : "Download PDF"}
            </button>
            <button className="btn btn-secondary btn-sm" disabled={!!downloading || pending} onClick={() => download("tex")}>
              Download .tex
            </button>
          </div>
          {pending && (
            <p className="text-xs" style={{ color: "var(--warn)" }}>Click &ldquo;Update&rdquo; to apply your choices before downloading.</p>
          )}
          {result.changes.length > 0 ? (
            <div>
              <p className="text-xs mb-1.5" style={{ color: "var(--ink-dim)" }}>What changed</p>
              <ul className="space-y-1.5 text-[13px] list-disc pl-4" style={{ color: "var(--ink)" }}>
                {result.changes.map((t) => <li key={t}>{t}</li>)}
              </ul>
            </div>
          ) : (
            <p className="text-[13px]" style={{ color: "var(--ink-dim)" }}>
              Your resume already uses this posting&apos;s wording for every skill you&apos;ve shown — nothing to change honestly.
            </p>
          )}
          {(result.suggested_summary || ranWithSummary) && (
            <label className="flex items-start gap-2 text-[13px] cursor-pointer" style={{ color: "var(--ink)" }}>
              <input type="checkbox" className="mt-0.5" checked={addSummary} onChange={(e) => setAddSummary(e.target.checked)} />
              <span>
                Add a Summary section naming the role
                <span className="block text-xs" style={{ color: "var(--ink-dim)" }}>
                  Your resume has no summary, so the job title isn&apos;t on it. This adds one new section at the top (it changes
                  your layout){result.suggested_summary && <>: &ldquo;{result.suggested_summary}&rdquo;</>}
                </span>
              </span>
            </label>
          )}
          {result.confirmable.length > 0 && (
            <div>
              <p className="text-xs mb-1.5" style={{ color: "var(--ink-dim)" }}>
                The posting also asks for these. Tick only the ones you have genuinely used — they&apos;ll be added to your skills.
              </p>
              <div className="flex flex-wrap gap-1.5">
                {result.confirmable.map((c) => {
                  const on = confirmed.includes(c.skill);
                  return (
                    <button
                      key={c.skill}
                      onClick={() => toggle(c.skill)}
                      className={`tag ${on ? "tag-success" : c.importance === "required" ? "tag-danger" : "tag-outline"}`}
                      aria-pressed={on}
                    >
                      {on ? "✓ " : "+ "}{c.label}
                    </button>
                  );
                })}
              </div>
            </div>
          )}
          {result.unchanged_reasons.filter((r) => !r.startsWith("Some posting skills")).length > 0 && (
            <div>
              <p className="text-xs mb-1.5" style={{ color: "var(--ink-dim)" }}>Left as is — only you can change these</p>
              <ul className="space-y-1.5 text-[13px] list-disc pl-4" style={{ color: "var(--ink-dim)" }}>
                {result.unchanged_reasons.filter((r) => !r.startsWith("Some posting skills")).map((t) => <li key={t}>{t}</li>)}
              </ul>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function JobDetails({
  job, profile, onQuota, onContact,
}: {
  job: Job;
  profile: CandidateProfile | null;
  onQuota: QuotaHandler;
  onContact: (kind: Job["recruiter_email_kind"]) => void;
}) {
  const [description, setDescription] = useState<string | null>(job.description ?? null);

  useEffect(() => {
    if (description !== null) return;
    let active = true;
    careers.job(job.id).then((j) => {
      if (active) {
        onContact(j.recruiter_email_kind);
        setDescription(j.description ?? "");
      }
    }).catch(() => { if (active) setDescription(""); });
    return () => { active = false; };
  }, [job.id, description, onContact]);

  return (
    <div className="mt-5 pt-5 border-t grid grid-cols-1 lg:grid-cols-[1.5fr_1fr] gap-5 lg:items-start" style={{ borderColor: "var(--border)" }}>
      <div className="min-w-0">
        <div className="font-label mb-2.5">About the role</div>
        {description === null ? (
          <div className="space-y-2">
            <Skeleton className="h-3 w-full rounded" />
            <Skeleton className="h-3 w-11/12 rounded" />
            <Skeleton className="h-3 w-4/5 rounded" />
          </div>
        ) : description ? (
          <JobDescription text={description} />
        ) : (
          <p className="text-sm" style={{ color: "var(--ink-faint)" }}>
            Full description is on the company&apos;s site.
          </p>
        )}
      </div>
      <div className="lg:sticky lg:top-6 space-y-4">
        <CheckPanel job={job} profile={profile} onQuota={onQuota} />
        <TailorPanel job={job} profile={profile} onQuota={onQuota} />
      </div>
    </div>
  );
}

function JobCard({
  job,
  open,
  onToggle,
  onChange,
  profile,
  onQuota,
  onSeeAll,
  tourAnchor = false,
}: {
  job: Job;
  open: boolean;
  onToggle: () => void;
  onChange: (j: Job) => void;
  profile: CandidateProfile | null;
  onQuota: QuotaHandler;
  onSeeAll?: (job: Job) => void; // opens every posting of this role (shown when more are stacked behind the card)
  tourAnchor?: boolean; // first card in the list: product-tour highlights its actions
}) {
  const [copied, setCopied] = useState(false);
  const [kitOpen, setKitOpen] = useState(false);
  const [detailKind, setDetailKind] = useState<Job["recruiter_email_kind"]>();
  const contactKind = detailKind === undefined ? job.recruiter_email_kind : detailKind;
  const { user } = useAuth();
  const closeKit = useCallback(() => setKitOpen(false), []);

  const toggleSave = async () => {
    onChange({ ...job, saved: !job.saved });
    try {
      if (job.saved) await careers.unsaveJob(job.id);
      else {
        await careers.saveJob(job.id);
        trackEvent("job_saved", { job_id: job.id });
      }
    } catch {
      onChange(job);
    }
  };

  const apply = () => {
    if (!job.application_status) {
      onChange({ ...job, application_status: "applied" });
      careers.markApplied(job.id).catch(() => onChange(job));
    }
  };

  const share = async () => {
    const link = `${window.location.origin}/jobs?job=${job.id}`;
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      window.prompt("Copy this link", link);
    }
  };

  return (
    <li className="ui-card p-4 sm:p-6" style={open ? { boxShadow: "7px 7px 0 var(--c-lime), 7px 7px 0 2px var(--ink)" } : undefined}>
      <div className="flex flex-col xl:flex-row xl:items-start justify-between gap-4">
        <div className="flex gap-3.5 min-w-0">
          <CompanyLogo company={job.company} url={job.url} size={44} />
          <div className="min-w-0">
            <button
              onClick={onToggle}
              aria-expanded={open}
              className="text-left font-display text-[20px] font-bold leading-snug tracking-[-0.025em] hover:underline decoration-[3px] underline-offset-4 decoration-[var(--c-lime)]"
              style={{ color: "var(--ink)" }}
            >
              {job.title}
            </button>
            <p className="text-[13px] mt-0.5" style={{ color: "var(--ink-dim)" }}>
              <span className="font-medium" style={{ color: "var(--ink)" }}>{job.company}</span>
              {job.location && ` · ${job.location}`} · {timeAgo(job.posted_at)}
            </p>
            <div className="flex flex-wrap gap-1.5 mt-2.5">
              {job.match !== null && <Badge strong={job.match >= 60}>{job.match}% match</Badge>}
              {job.work_mode && <Badge>{MODE_LABEL[job.work_mode]}</Badge>}
              {job.exp_min !== null && <Badge>{expLabel(job.exp_min, job.exp_max)}</Badge>}
              {job.application_status && <Badge strong>Applied ✓</Badge>}
              {job.opening_id != null && (
                <span data-tour="jobs-portal-apply" title="Posted on EvaluLabs: apply here with your profile">
                  <Badge strong>Apply on EvaluLabs</Badge>
                </span>
              )}
              {job.skills.slice(0, 5).map((s) => (
                <span key={s} className="tag tag-outline">{s}</span>
              ))}
            </div>
          </div>
        </div>
        <div className="flex gap-2 flex-wrap xl:justify-end xl:max-w-[48%]" data-tour={tourAnchor ? "jobs-card-actions" : undefined}>
          <button
            onClick={toggleSave}
            className="btn btn-secondary btn-sm"
            title={job.saved ? "Remove from saved jobs" : "Save this job"}
            aria-pressed={!!job.saved}
          >
            {job.saved ? "★ Saved" : "☆ Save"}
          </button>
          <button onClick={share} className="btn btn-secondary btn-sm">
            {copied ? "Link copied" : "Share"}
          </button>
          <button onClick={onToggle} className="btn btn-secondary btn-sm" aria-expanded={open}>
            {open ? "Hide details" : "Details & ATS"}
          </button>
          {job.opening_id != null ? (
            // The organization posted it here: apply on EvaluLabs with the candidate's profile.
            <Link href={`${openingPath({ id: job.opening_id, title: job.title, organization: job.company })}/apply`} className="btn btn-primary btn-sm">
              {job.application_status ? "View application" : "Apply"}
            </Link>
          ) : (
            <button onClick={() => setKitOpen(true)} className="btn btn-primary btn-sm">
              {job.application_status ? "Open posting ↗" : "Apply ↗"}
            </button>
          )}
        </div>
      </div>
      {contactKind && (
        <div className="mt-3">
          <RecruiterEmailButton job={job} kind={contactKind} profile={profile} canEmail={!!user?.ats_unlimited} />
        </div>
      )}
      {kitOpen && <ApplyKit job={job} profile={profile} onOpenForm={apply} onClose={closeKit} />}
      {open && <JobDetails job={job} profile={profile} onQuota={onQuota} onContact={setDetailKind} />}
      {onSeeAll && job.stack_more > 0 && (
        <button
          onClick={() => onSeeAll(job)}
          className="mt-4 pt-3 border-t-2 border-dashed w-full text-left text-[13px] font-bold hover:underline"
          style={{ borderColor: "var(--border-mid)", color: "var(--ink)" }}
        >
          +{job.stack_more} more {job.stack_more === 1 ? "opening" : "openings"} for this role (other locations) →
        </button>
      )}
    </li>
  );
}

function JobCardSkeleton() {
  return (
    <li className="ui-card p-4 sm:p-5 flex gap-3.5">
      <Skeleton className="w-11 h-11 !rounded-[12px] shrink-0" />
      <div className="flex-1">
        <Skeleton className="h-4 w-2/3 sm:w-80 rounded mb-2" />
        <Skeleton className="h-3 w-1/2 sm:w-56 rounded mb-3" />
        <div className="flex gap-1.5">
          <Skeleton className="h-6 w-20 rounded-full" />
          <Skeleton className="h-6 w-16 rounded-full" />
          <Skeleton className="h-6 w-24 rounded-full" />
        </div>
      </div>
    </li>
  );
}

export default function JobsPage() {
  const [jobs, setJobs] = useState<Job[]>([]);
  const [shared, setShared] = useState<Job | null>(null);
  const [count, setCount] = useState(0);
  const [filters, setFilters] = useState<JobFilters>({ page: 1, sort: "match", region: "india", best_match: true });
  const [quota, setQuota] = useState<AtsQuota | null>(null);
  const [tailorQuota, setTailorQuota] = useState<AtsQuota | null>(null);
  const onQuota: QuotaHandler = useCallback((q, kind) => (kind === "tailor" ? setTailorQuota(q) : setQuota(q)), []);
  const [meta, setMeta] = useState<{ refreshed: string | null; refreshing: boolean; jobs: number; companies: number; hasProfile: boolean; sort: string; relaxed: boolean }>(
    { refreshed: null, refreshing: false, jobs: 0, companies: 0, hasProfile: true, sort: "match", relaxed: false }
  );
  const [profile, setProfile] = useState<CandidateProfile | null>(null);
  const [open, setOpen] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const r = await careers.jobs(filters);
      setJobs(r.results);
      setCount(r.count);
      setQuota(r.ats_quota);
      setTailorQuota(r.tailor_quota ?? null);
      const india = filters.region === "india";
      setMeta({
        refreshed: r.last_refreshed_at, refreshing: r.refreshing,
        jobs: india ? r.stats.india_jobs : r.stats.jobs,
        companies: india ? r.stats.india_companies : r.stats.companies,
        hasProfile: r.has_profile, sort: r.sort, relaxed: !!r.search_relaxed,
      });
    } catch (e) {
      setError(e instanceof ApiError ? e.detail : "Could not load jobs.");
    } finally {
      setLoading(false);
    }
  }, [filters]);

  useEffect(() => { load(); }, [load]);

  useEffect(() => {
    careers.profile().then(setProfile).catch(() => setProfile(null));
    // Shared links: /jobs?job=<id> pins that job, opened, above the list.
    const id = Number(new URLSearchParams(window.location.search).get("job"));
    if (id) {
      careers.job(id).then((j) => { setShared(j); setOpen(j.id); }).catch(() => {});
    }
  }, []);

  // A first-ever sweep (empty DB) runs in the background — poll until it lands.
  useEffect(() => {
    if (!meta.refreshing || count > 0) return;
    const t = setTimeout(load, 15_000);
    return () => clearTimeout(t);
  }, [meta.refreshing, count, load]);

  const set = (patch: Partial<JobFilters>) => setFilters((f) => ({ ...f, ...patch, page: patch.page ?? 1 }));
  const toggleIn = <T,>(list: T[] | undefined, v: T) => (list?.includes(v) ? list.filter((x) => x !== v) : [...(list ?? []), v]);
  const replace = (j: Job) => {
    setJobs((js) => js.map((x) => (x.id === j.id ? j : x)));
    setShared((s) => (s && s.id === j.id ? j : s));
  };

  const page = filters.page ?? 1;
  const pages = Math.max(1, Math.ceil(count / 20));
  const listed = shared ? jobs.filter((j) => j.id !== shared.id) : jobs;
  const expMin = filters.exp_min ?? 0;
  const expMax = filters.exp_max ?? EXP_TOP;
  const anyFilter = !!(
    filters.q?.length || filters.location?.length || filters.company || filters.exact_title || filters.work_mode?.length ||
    expMin > 0 || expMax < EXP_TOP || filters.posted || filters.has_email
  );
  const clearFilters = () => setFilters({ page: 1, sort: filters.sort, region: filters.region, best_match: filters.best_match });
  const setExperience = useCallback(
    (lo: number, hi: number) => set({ exp_min: lo > 0 ? lo : undefined, exp_max: hi < EXP_TOP ? hi : undefined }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  );

  return (
    <ProtectedRoute>
      <GmailScript />
      <AppShell>
        <div className="min-h-screen">
          <PageContainer>
            <PageHeader
              eyebrow="Careers"
              title="Live jobs"
              actionsTour="jobs-quota"
              subtitle={
                <>
                  {meta.jobs > 0 && `${meta.jobs.toLocaleString()} open roles from ${meta.companies.toLocaleString()} companies · `}
                  Pulled straight from company career pages every 5 hours
                  {meta.refreshing ? " · refreshing now…" : meta.refreshed ? ` · updated ${timeAgo(meta.refreshed)}` : ""}.
                </>
              }
              actions={
                <>
                  {quota && (
                    quota.limit === null ? (
                      <span className="tag tag-success">Unlimited ATS checks</span>
                    ) : (
                      <Link href="/pricing" className="tag hover:underline" title="ATS Unlimited (₹199/mo or ₹1,990/yr) removes the cap">
                        {Math.max(0, quota.limit - quota.used)} of {quota.limit} ATS checks
                        {tailorQuota && tailorQuota.limit !== null &&
                          ` · ${Math.max(0, tailorQuota.limit - tailorQuota.used)} of ${tailorQuota.limit} JD matches`}{" "}
                        left today
                      </Link>
                    )
                  )}
                  <Link href="/profile?tab=applications" className="btn btn-secondary">
                    My jobs →
                  </Link>
                </>
              }
            />

            {((quota && quota.limit !== null && quota.used >= quota.limit) ||
              (tailorQuota && tailorQuota.limit !== null && tailorQuota.used >= tailorQuota.limit)) && (
              <Notice
                tone="warn"
                title={
                  quota && quota.limit !== null && quota.used >= quota.limit
                    ? `You've used today's ${quota.limit} free ATS checks`
                    : `You've used today's ${tailorQuota?.limit} free JD matches`
                }
                className="mb-4"
                action={<Link href="/pricing" className="btn btn-primary btn-sm">ATS Unlimited · ₹199/mo</Link>}
              >
                You can still re-run jobs you&apos;ve already used today. New jobs reset tomorrow, or remove the cap with
                ATS Unlimited (₹199/month or ₹1,990/year).
              </Notice>
            )}

            {!meta.hasProfile && (
              <div
                className="mb-6 rounded-[22px] border-2 p-5 sm:p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
                style={{
                  borderColor: "var(--ink)",
                  background: "radial-gradient(circle at 1px 1px, var(--color-dots) 1px, transparent 0) 0 0 / 24px 24px, var(--color-night)",
                  color: "var(--color-night-ink)",
                  boxShadow: "6px 6px 0 var(--c-lime)",
                }}
              >
                <div>
                  <p className="font-display text-[22px] font-bold tracking-[-0.03em]">Get jobs <span style={{ color: "var(--c-lime)" }}>ranked for you</span></p>
                  <p className="text-sm mt-1" style={{ color: "var(--color-night-dim)" }}>
                    Upload your resume once and we&apos;ll rank every job by how well it matches you.
                  </p>
                </div>
                <Link href="/profile" className="btn btn-lime btn-sm shrink-0">
                  Set up profile →
                </Link>
              </div>
            )}

            <Card className="mb-5" tour="jobs-search">
              <div className="flex flex-col sm:flex-row gap-2.5">
                <TagInput values={filters.q ?? []} onChange={(v) => set({ q: v })} placeholder="Job title keywords, skills or companies (e.g. sde java) — press Enter to add" className="w-full sm:flex-1" />
                <TagInput values={filters.location ?? []} onChange={(v) => set({ location: v })} placeholder="Locations (e.g. Bengaluru)" className="w-full sm:w-80" />
              </div>

              <div className="mt-5 pt-5 border-t-2 border-dashed space-y-3.5" style={{ borderColor: "var(--border-mid)" }}>
                <FilterRow label="Region">
                  {REGIONS.map((r) => (
                    <Toggle key={r.id || "all"} on={(filters.region ?? "") === r.id} onClick={() => set({ region: r.id })}>
                      {r.label}
                    </Toggle>
                  ))}
                </FilterRow>
                <FilterRow label="Work mode">
                  {WORK_MODES.map((m) => (
                    <Toggle key={m.id} on={!!filters.work_mode?.includes(m.id)} onClick={() => set({ work_mode: toggleIn(filters.work_mode, m.id) })}>
                      {m.label}
                    </Toggle>
                  ))}
                </FilterRow>
                <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:gap-3">
                  <span className="font-label sm:w-24 shrink-0">Experience</span>
                  <ExperienceRange min={expMin} max={expMax} onCommit={setExperience} />
                </div>
                <div className="flex flex-wrap items-center gap-3 pt-1">
                  <label className="flex min-w-0 max-w-full items-center gap-2">
                    <span className="font-label sm:w-24">Posted</span>
                    <select
                      value={filters.posted ?? ""}
                      onChange={(e) => set({ posted: e.target.value as JobFilters["posted"] })}
                      className="ui-input !h-8 !w-auto min-w-0 max-w-full !rounded-full !px-3 !text-[13px]"
                    >
                      {POSTED.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
                    </select>
                  </label>
                  <Toggle on={!!filters.best_match && meta.hasProfile} onClick={() => meta.hasProfile && set({ best_match: !filters.best_match, sort: filters.best_match ? "recent" : "match" })}>
                    Best match{meta.hasProfile ? "" : " (needs profile)"}
                  </Toggle>
                  <Toggle on={!!filters.has_email} onClick={() => set({ has_email: !filters.has_email })}>
                    Has recruiter email
                  </Toggle>
                  <label className="flex min-w-0 max-w-full items-center gap-2">
                    <span className="font-label">Sort</span>
                    <select
                      value={meta.sort}
                      onChange={(e) => set({ sort: e.target.value as JobFilters["sort"] })}
                      className="ui-input !h-8 !w-auto min-w-0 max-w-full !rounded-full !px-3 !text-[13px]"
                    >
                      <option value="recent">Most recent</option>
                      <option value="match" disabled={!meta.hasProfile}>Highest match %{meta.hasProfile ? "" : " (needs profile)"}</option>
                    </select>
                  </label>
                  {(filters.company || filters.exact_title) && (
                    <button className="chip" onClick={() => set({ company: undefined, exact_title: undefined })} aria-label="Remove role filter">
                      {[filters.company, filters.exact_title].filter(Boolean).join(" · ")} ×
                    </button>
                  )}
                  {anyFilter && (
                    <button
                      className="btn btn-ghost btn-sm"
                      onClick={clearFilters}
                    >
                      Clear filters
                    </button>
                  )}
                </div>
              </div>
            </Card>

            <div className="flex items-baseline justify-between gap-3 mb-3">
              <h2 className="font-display text-[24px] font-bold tracking-[-0.035em]" style={{ color: "var(--ink)" }}>
                {filters.best_match && meta.hasProfile ? "Best matches" : "Latest openings"}
              </h2>
              {!loading && (
                <span className="rounded-full border-2 px-3 py-0.5 text-[12px] font-bold tabular-nums" style={{ borderColor: "var(--ink)", background: "var(--c-sun)", color: "var(--ink)" }}>
                  {count.toLocaleString()} {filters.best_match && meta.hasProfile ? "matching jobs" : "jobs"}
                </span>
              )}
            </div>

            {error && <Notice tone="error" className="mb-4">{error}</Notice>}
            {!loading && !error && meta.relaxed && jobs.length > 0 && (
              <Notice className="mb-4">No posting matched every word of your search, so these are the closest matches.</Notice>
            )}
            {!loading && !error && jobs.length === 0 && !shared && (
              <EmptyState
                icon={<IconBriefcase />}
                title={meta.refreshing && !anyFilter ? "Fetching jobs…" : "No jobs match these filters"}
                body={
                  meta.refreshing && !anyFilter
                    ? "Pulling openings from 1000+ company career pages — this first load takes a couple of minutes."
                    : "Try a broader search, another region, or clear the filters."
                }
                action={
                  anyFilter ? (
                    <button
                      className="btn btn-secondary"
                      onClick={clearFilters}
                    >
                      Clear filters
                    </button>
                  ) : undefined
                }
              />
            )}

            <ul className={`space-y-3 transition-opacity ${loading && jobs.length ? "opacity-60" : ""}`} aria-busy={loading}>
              {loading && !jobs.length && [1, 2, 3, 4].map((n) => <JobCardSkeleton key={n} />)}
              {shared && (
                <JobCard job={shared} open={open === shared.id} onToggle={() => setOpen(open === shared.id ? null : shared.id)}
                  onChange={replace} profile={profile} onQuota={onQuota} />
              )}
              {listed.map((j, i) => (
                <JobCard key={j.id} job={j} tourAnchor={i === 0 && !shared} open={open === j.id} onToggle={() => setOpen(open === j.id ? null : j.id)}
                  onChange={replace} profile={profile} onQuota={onQuota}
                  onSeeAll={(job) => set({ company: job.company, exact_title: job.title })} />
              ))}
            </ul>

            <PaginationControls page={page} totalPages={pages} onChange={(p) => set({ page: p })} />
          </PageContainer>
        </div>
      </AppShell>
    </ProtectedRoute>
  );
}
