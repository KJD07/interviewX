"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import ProtectedRoute from "@/components/ProtectedRoute";
import AppShell from "@/components/AppShell";
import { Card, PageContainer, PageHeader } from "@/components/ui";
import { ApiError, jobOpenings, type ApplicantProfile, type OpeningApplyInfo, type OpeningQuestion } from "@/lib/api";
import { openingFacts, openingIdParam, openingPath } from "@/lib/openings";
import { trackEvent } from "@/lib/posthog";

type Answers = Record<string, string>;

const PROFILE_FIELDS: { key: keyof ApplicantProfile; label: string; type?: string; placeholder?: string }[] = [
  { key: "full_name", label: "Full name" },
  { key: "headline", label: "Headline", placeholder: "e.g. Backend engineer, payments" },
  { key: "phone", label: "Phone", type: "tel" },
  { key: "location", label: "Location" },
  { key: "total_experience_years", label: "Years of experience", type: "number" },
  { key: "linkedin_url", label: "LinkedIn", type: "url" },
  { key: "github_url", label: "GitHub", type: "url" },
  { key: "portfolio_url", label: "Portfolio", type: "url" },
];

function QuestionInput({ q, value, onChange }: { q: OpeningQuestion; value: string; onChange: (v: string) => void }) {
  const id = `q-${q.id}`;
  const label = (
    <label htmlFor={q.type === "yes_no" || q.type === "choice" ? undefined : id} className="mb-1.5 block text-sm font-semibold" style={{ color: "var(--ink)" }}>
      {q.label}{q.required && <span style={{ color: "var(--danger)" }}> *</span>}
    </label>
  );
  if (q.type === "yes_no" || q.type === "choice") {
    const options = q.type === "yes_no" ? [["yes", "Yes"], ["no", "No"]] : (q.options ?? []).map((o) => [o, o]);
    return (
      <fieldset>
        <legend className="mb-1.5 text-sm font-semibold" style={{ color: "var(--ink)" }}>
          {q.label}{q.required && <span style={{ color: "var(--danger)" }}> *</span>}
        </legend>
        <div className="flex flex-wrap gap-2">
          {options.map(([optionValue, optionLabel]) => (
            <label key={optionValue} className="flex cursor-pointer items-center gap-2 rounded-full px-3.5 py-1.5 text-sm"
              style={{ border: `1px solid ${value === optionValue ? "var(--ink)" : "var(--border-mid)"}`, background: "var(--surface)" }}>
              <input type="radio" name={id} value={optionValue} checked={value === optionValue} onChange={() => onChange(optionValue)} />
              {optionLabel}
            </label>
          ))}
        </div>
      </fieldset>
    );
  }
  return (
    <div>
      {label}
      {q.type === "long" ? (
        <textarea id={id} className="ui-input" rows={4} maxLength={4000} value={value} onChange={(e) => onChange(e.target.value)} />
      ) : (
        <input id={id} className="ui-input" type={q.type === "number" ? "number" : "text"} maxLength={300}
          value={value} onChange={(e) => onChange(e.target.value)} />
      )}
    </div>
  );
}

function ApplyContent() {
  const params = useParams<{ id: string }>();
  const id = openingIdParam(params.id) ?? 0;
  const [info, setInfo] = useState<OpeningApplyInfo | null>(null);
  const [loadError, setLoadError] = useState("");
  const [profile, setProfile] = useState<ApplicantProfile | null>(null);
  const [skills, setSkills] = useState("");
  const [answers, setAnswers] = useState<Answers>({});
  const [resumeChoice, setResumeChoice] = useState<"profile" | "upload">("profile");
  const [file, setFile] = useState<File | null>(null);
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [appliedAt, setAppliedAt] = useState<string | null>(null);

  useEffect(() => {
    jobOpenings.applyInfo(id).then((data) => {
      // Old "/openings/42/apply" links and renamed openings: show the current descriptive URL.
      const canonical = `${openingPath(data.opening)}/apply`;
      if (window.location.pathname !== canonical) window.history.replaceState(null, "", canonical);
      setInfo(data);
      setProfile(data.profile);
      setSkills((data.profile.skills ?? []).join(", "));
      setResumeChoice(data.profile_resume ? "profile" : "upload");
      setAppliedAt(data.applied_at);
    }).catch((err) => setLoadError(err instanceof ApiError ? err.detail : "Couldn't load this job opening."));
  }, [id]);

  if (loadError) {
    return <Card><p className="text-sm" style={{ color: "var(--ink-dim)" }}>{loadError} <Link href="/jobs" className="underline">Browse live jobs</Link></p></Card>;
  }
  if (!info || !profile) return <Card><p className="text-sm" style={{ color: "var(--ink-dim)" }}>Loading…</p></Card>;
  const { opening } = info;

  if (appliedAt) {
    return (
      <Card>
        <h2 className="text-lg font-semibold" style={{ color: "var(--ink)" }}>Application sent</h2>
        <p className="mt-1 text-sm" style={{ color: "var(--ink-dim)" }}>
          You applied to {opening.title} at {opening.organization} on {new Date(appliedAt).toLocaleDateString()}. If they
          want to take it further, they&apos;ll invite you to an interview on EvaluLabs.
        </p>
        <div className="mt-4 flex gap-3 text-sm font-semibold">
          <Link href="/profile?tab=applications" className="underline" style={{ color: "var(--ink)" }}>See your applications</Link>
          <Link href="/jobs" className="underline" style={{ color: "var(--ink)" }}>Browse more jobs</Link>
        </div>
      </Card>
    );
  }

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    const missing = opening.questions.find((q) => q.required && !(answers[q.id] ?? "").trim());
    if (missing) return setError(`Answer: ${missing.label}`);
    if (resumeChoice === "upload" && !file) return setError("Add your resume.");
    const form = new FormData();
    form.append("profile", JSON.stringify({
      ...profile,
      skills: skills.split(",").map((s) => s.trim()).filter(Boolean),
    }));
    form.append("answers", JSON.stringify(answers));
    if (resumeChoice === "upload" && file) form.append("resume_file", file);
    else form.append("use_profile_resume", "1");
    setSubmitting(true);
    try {
      const result = await jobOpenings.apply(id, form);
      trackEvent("opening_applied");
      setAppliedAt(result.applied_at);
    } catch (err) {
      setError(err instanceof ApiError ? err.detail : "Couldn't send your application. Try again.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <form onSubmit={submit} className="space-y-5">
      <Card>
        <p className="text-sm font-semibold" style={{ color: "var(--ink-dim)" }}>{opening.organization}</p>
        <h2 className="text-xl font-semibold" style={{ color: "var(--ink)" }}>{opening.title}</h2>
        <p className="mt-1 text-sm" style={{ color: "var(--ink-dim)" }}>{openingFacts(opening).join(" · ")}</p>
        <Link href={openingPath(opening)} className="mt-2 inline-block text-sm underline" style={{ color: "var(--ink)" }}>Read the job description</Link>
      </Card>

      <Card>
        <h3 className="font-semibold" style={{ color: "var(--ink)" }}>Your details</h3>
        <p className="mt-1 text-sm" style={{ color: "var(--ink-dim)" }}>
          Filled in from your profile. Changes here apply to this application only. {opening.organization} won&apos;t see
          your email or phone; if they invite you to an interview, the invite goes to <b>{profile.email}</b>.
        </p>
        <div className="mt-4 grid gap-4 sm:grid-cols-2">
          {PROFILE_FIELDS.map((field) => (
            <div key={field.key}>
              <label htmlFor={`p-${field.key}`} className="mb-1.5 block text-sm font-semibold" style={{ color: "var(--ink)" }}>{field.label}</label>
              <input
                id={`p-${field.key}`}
                className="ui-input"
                type={field.type ?? "text"}
                min={field.type === "number" ? 0 : undefined}
                max={field.type === "number" ? 60 : undefined}
                step={field.type === "number" ? 0.5 : undefined}
                placeholder={field.placeholder}
                value={(profile[field.key] as string | number | null) ?? ""}
                onChange={(e) => setProfile({ ...profile, [field.key]: e.target.value })}
                required={field.key === "full_name"}
              />
            </div>
          ))}
          <div className="sm:col-span-2">
            <label htmlFor="p-skills" className="mb-1.5 block text-sm font-semibold" style={{ color: "var(--ink)" }}>Skills</label>
            <input id="p-skills" className="ui-input" value={skills} onChange={(e) => setSkills(e.target.value)} placeholder="Python, Django, PostgreSQL" />
          </div>
        </div>
      </Card>

      <Card>
        <h3 className="font-semibold" style={{ color: "var(--ink)" }}>Resume</h3>
        <div className="mt-3 space-y-2 text-sm" style={{ color: "var(--ink)" }}>
          {info.profile_resume && (
            <label className="flex items-center gap-2">
              <input type="radio" name="resume" checked={resumeChoice === "profile"} onChange={() => setResumeChoice("profile")} />
              Use my profile resume ({info.profile_resume})
            </label>
          )}
          <label className="flex items-center gap-2">
            <input type="radio" name="resume" checked={resumeChoice === "upload"} onChange={() => setResumeChoice("upload")} />
            Upload a different resume for this job
          </label>
          {resumeChoice === "upload" && (
            <input type="file" accept=".pdf,.docx,.txt,.md" onChange={(e) => setFile(e.target.files?.[0] ?? null)} className="text-sm" />
          )}
          <p className="text-xs" style={{ color: "var(--ink-faint)" }}>
            {opening.organization} sees only your resume&apos;s text, with your email and phone hidden. It&apos;s saved with
            this application, so updating your profile resume later won&apos;t change it.
          </p>
        </div>
      </Card>

      {opening.questions.length > 0 && (
        <Card>
          <h3 className="font-semibold" style={{ color: "var(--ink)" }}>Questions from {opening.organization}</h3>
          <div className="mt-4 space-y-4">
            {opening.questions.map((q) => (
              <QuestionInput key={q.id} q={q} value={answers[q.id] ?? ""} onChange={(v) => setAnswers({ ...answers, [q.id]: v })} />
            ))}
          </div>
        </Card>
      )}

      {error && <p role="alert" className="text-sm" style={{ color: "var(--danger)" }}>{error}</p>}
      <button type="submit" disabled={submitting} className="rounded-full px-6 py-2.5 text-sm font-semibold disabled:opacity-60"
        style={{ background: "var(--ink)", color: "var(--page)" }}>
        {submitting ? "Sending…" : "Submit application"}
      </button>
    </form>
  );
}

export default function ApplyPage() {
  return (
    <ProtectedRoute>
      <AppShell>
        <div className="min-h-screen">
          <PageContainer className="max-w-3xl">
            <PageHeader eyebrow="Careers" title="Apply" />
            <ApplyContent />
          </PageContainer>
        </div>
      </AppShell>
    </ProtectedRoute>
  );
}
