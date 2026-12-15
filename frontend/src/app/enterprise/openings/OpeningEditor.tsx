"use client";
import { useState } from "react";
import {
  ApiError, organizations,
  type EmploymentType, type OpeningInput, type OpeningQuestion, type OpeningQuestionType, type OpeningWorkMode, type OrgOpening,
} from "@/lib/api";
import { EMPLOYMENT_LABEL, QUESTION_TYPE_LABEL, WORK_MODE_LABEL } from "@/lib/openings";

const MAX_QUESTIONS = 15;
const EMPTY: OpeningInput = {
  title: "", location: "", work_mode: "", employment_type: "full_time", exp_min: null, exp_max: null,
  description: "", skills: [], questions: [],
};

const labelCls = "mb-1.5 block text-sm font-semibold";

function newQuestion(): OpeningQuestion {
  return { id: `q${Date.now().toString(36)}`, type: "short", label: "", required: false };
}

/** The recruiter's extra questions: add, type, label, required, options, reorder, remove. */
function QuestionBuilder({ questions, onChange }: { questions: OpeningQuestion[]; onChange: (q: OpeningQuestion[]) => void }) {
  const update = (index: number, patch: Partial<OpeningQuestion>) =>
    onChange(questions.map((q, i) => (i === index ? { ...q, ...patch } : q)));
  const move = (index: number, by: number) => {
    const next = [...questions];
    const [item] = next.splice(index, 1);
    next.splice(index + by, 0, item);
    onChange(next);
  };
  return (
    <div data-tour="ent-opening-questions">
      <p className={labelCls} style={{ color: "var(--ink)" }}>Questions for applicants</p>
      <p className="-mt-1 mb-3 text-xs" style={{ color: "var(--ink-faint)" }}>
        Their profile (experience, skills, resume) is filled in for them. Ask only what a profile doesn&apos;t have, like notice period.
      </p>
      <div className="space-y-3">
        {questions.map((q, i) => (
          <div key={q.id} className="rounded-xl p-3" style={{ border: "1px solid var(--border-mid)", background: "var(--surface-alt)" }}>
            <div className="flex flex-wrap items-center gap-2">
              <input
                aria-label={`Question ${i + 1}`}
                className="ui-input min-w-[200px] flex-1"
                placeholder="e.g. What is your notice period (days)?"
                maxLength={300}
                value={q.label}
                onChange={(e) => update(i, { label: e.target.value })}
              />
              <select
                aria-label={`Question ${i + 1} type`}
                className="ui-input !w-auto"
                value={q.type}
                onChange={(e) => {
                  const type = e.target.value as OpeningQuestionType;
                  update(i, { type, options: type === "choice" ? (q.options?.length ? q.options : ["", ""]) : undefined });
                }}
              >
                {Object.entries(QUESTION_TYPE_LABEL).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
              </select>
            </div>
            {q.type === "choice" && (
              <div className="mt-2 space-y-1.5 pl-1">
                {(q.options ?? []).map((option, oi) => (
                  <div key={oi} className="flex items-center gap-2">
                    <input
                      aria-label={`Option ${oi + 1}`}
                      className="ui-input !h-9"
                      placeholder={`Option ${oi + 1}`}
                      maxLength={120}
                      value={option}
                      onChange={(e) => update(i, { options: (q.options ?? []).map((o, j) => (j === oi ? e.target.value : o)) })}
                    />
                    <button type="button" className="text-xs underline" style={{ color: "var(--ink-dim)" }}
                      onClick={() => update(i, { options: (q.options ?? []).filter((_, j) => j !== oi) })}>Remove</button>
                  </div>
                ))}
                {(q.options?.length ?? 0) < 12 && (
                  <button type="button" className="text-xs font-semibold underline" style={{ color: "var(--ink)" }}
                    onClick={() => update(i, { options: [...(q.options ?? []), ""] })}>+ Add option</button>
                )}
              </div>
            )}
            <div className="mt-2 flex flex-wrap items-center gap-3 text-xs" style={{ color: "var(--ink-dim)" }}>
              <label className="flex items-center gap-1.5">
                <input type="checkbox" checked={q.required} onChange={(e) => update(i, { required: e.target.checked })} />
                Required
              </label>
              <button type="button" disabled={i === 0} onClick={() => move(i, -1)} className="underline disabled:opacity-40">Move up</button>
              <button type="button" disabled={i === questions.length - 1} onClick={() => move(i, 1)} className="underline disabled:opacity-40">Move down</button>
              <button type="button" onClick={() => onChange(questions.filter((_, j) => j !== i))} className="underline" style={{ color: "var(--danger)" }}>Delete</button>
            </div>
          </div>
        ))}
      </div>
      {questions.length < MAX_QUESTIONS && (
        <button type="button" onClick={() => onChange([...questions, newQuestion()])}
          className="mt-3 rounded-full px-3.5 py-1.5 text-sm font-semibold" style={{ border: "1px dashed var(--border-mid)", color: "var(--ink)" }}>
          + Add question
        </button>
      )}
    </div>
  );
}

/** Create or edit a job opening. Saving never publishes; Go live is a separate action. */
export default function OpeningEditor({ opening, onSaved, onCancel }: {
  opening?: OrgOpening;
  onSaved: (o: OrgOpening) => void;
  onCancel: () => void;
}) {
  const [form, setForm] = useState<OpeningInput>(opening ? {
    title: opening.title, location: opening.location, work_mode: opening.work_mode, employment_type: opening.employment_type,
    exp_min: opening.exp_min, exp_max: opening.exp_max, description: opening.description, skills: opening.skills,
    questions: opening.questions,
  } : EMPTY);
  const [skills, setSkills] = useState((opening?.skills ?? []).join(", "));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const set = (patch: Partial<OpeningInput>) => setForm((f) => ({ ...f, ...patch }));
  const years = (value: string) => (value === "" ? null : Math.max(0, Math.min(50, Math.round(Number(value)))));

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    const body: OpeningInput = {
      ...form,
      skills: skills.split(",").map((s) => s.trim()).filter(Boolean),
      questions: form.questions.map((q) => ({ ...q, options: q.type === "choice" ? (q.options ?? []).map((o) => o.trim()).filter(Boolean) : undefined })),
    };
    setSaving(true);
    try {
      onSaved(opening ? await organizations.openings.update(opening.id, body) : await organizations.openings.create(body));
    } catch (err) {
      setError(err instanceof ApiError ? err.detail : "Couldn't save the opening.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <form onSubmit={save} className="ui-card space-y-4 p-5 sm:p-6" data-tour="ent-opening-form">
      <h2 className="text-lg font-semibold" style={{ color: "var(--ink)" }}>{opening ? "Edit job opening" : "New job opening"}</h2>
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="sm:col-span-2">
          <label htmlFor="o-title" className={labelCls}>Job title</label>
          <input id="o-title" className="ui-input" required maxLength={200} value={form.title} onChange={(e) => set({ title: e.target.value })} placeholder="e.g. Senior Backend Engineer" />
        </div>
        <div>
          <label htmlFor="o-location" className={labelCls}>Location</label>
          <input id="o-location" className="ui-input" maxLength={200} value={form.location} onChange={(e) => set({ location: e.target.value })} placeholder="e.g. Bengaluru" />
        </div>
        <div>
          <label htmlFor="o-mode" className={labelCls}>Work mode</label>
          <select id="o-mode" className="ui-input" value={form.work_mode} onChange={(e) => set({ work_mode: e.target.value as OpeningWorkMode })}>
            <option value="">Not specified</option>
            {Object.entries(WORK_MODE_LABEL).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </div>
        <div>
          <label htmlFor="o-type" className={labelCls}>Employment type</label>
          <select id="o-type" className="ui-input" value={form.employment_type} onChange={(e) => set({ employment_type: e.target.value as EmploymentType })}>
            {Object.entries(EMPLOYMENT_LABEL).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </div>
        <div className="flex gap-3">
          <div className="flex-1">
            <label htmlFor="o-exp-min" className={labelCls}>Experience from (yrs)</label>
            <input id="o-exp-min" className="ui-input" type="number" min={0} max={50} value={form.exp_min ?? ""} onChange={(e) => set({ exp_min: years(e.target.value) })} />
          </div>
          <div className="flex-1">
            <label htmlFor="o-exp-max" className={labelCls}>to (yrs)</label>
            <input id="o-exp-max" className="ui-input" type="number" min={0} max={50} value={form.exp_max ?? ""} onChange={(e) => set({ exp_max: years(e.target.value) })} />
          </div>
        </div>
        <div className="sm:col-span-2">
          <label htmlFor="o-skills" className={labelCls}>Skills</label>
          <input id="o-skills" className="ui-input" value={skills} onChange={(e) => setSkills(e.target.value)} placeholder="Python, Django, PostgreSQL" />
        </div>
        <div className="sm:col-span-2">
          <label htmlFor="o-desc" className={labelCls}>Job description</label>
          <textarea id="o-desc" className="ui-input" rows={8} maxLength={20000} value={form.description} onChange={(e) => set({ description: e.target.value })}
            placeholder="What the role involves, and what you're looking for." />
        </div>
      </div>
      <QuestionBuilder questions={form.questions} onChange={(questions) => set({ questions })} />
      {error && <p role="alert" className="text-sm" style={{ color: "var(--danger)" }}>{error}</p>}
      <div className="flex flex-wrap items-center gap-2">
        <button type="submit" disabled={saving} className="rounded-full px-5 py-2 text-sm font-semibold disabled:opacity-60" style={{ background: "var(--ink)", color: "var(--page)" }}>
          {saving ? "Saving…" : opening ? "Save changes" : "Save as draft"}
        </button>
        <button type="button" onClick={onCancel} className="rounded-full px-4 py-2 text-sm font-semibold" style={{ border: "1px solid var(--border-mid)", color: "var(--ink)" }}>
          Cancel
        </button>
        {!opening && <span className="text-xs" style={{ color: "var(--ink-faint)" }}>Candidates can&apos;t see it until you choose Go live.</span>}
      </div>
    </form>
  );
}
