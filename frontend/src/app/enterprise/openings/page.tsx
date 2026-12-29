"use client";
import { useCallback, useState } from "react";
import Link from "next/link";
import ProtectedRoute from "@/components/ProtectedRoute";
import AppShell from "@/components/AppShell";
import PaginationControls from "@/components/PaginationControls";
import { useServerPage } from "@/hooks/useServerPage";
import { useTourReady } from "@/context/TourContext";
import { ApiError, organizations, type OpeningStatus, type OrgOpening } from "@/lib/api";
import { openingFacts, openingPath } from "@/lib/openings";
import OpeningEditor from "./OpeningEditor";

const TABS: { status: OpeningStatus; label: string }[] = [
  { status: "live", label: "Live" },
  { status: "draft", label: "Drafts" },
  { status: "archived", label: "Archived" },
];

const btn = "rounded-full px-3.5 py-1.5 text-xs font-semibold disabled:opacity-50";
const outline = { border: "1px solid var(--border-mid)", color: "var(--ink)" } as const;

/** What happens next under the retention rules, for this posting. */
function RetentionNote({ opening }: { opening: OrgOpening }) {
  if (opening.days_left == null) return null;
  if (opening.status === "archived") {
    return <span style={{ color: "var(--danger)" }}>Deletes in {opening.days_left} day{opening.days_left === 1 ? "" : "s"}, with its applicants</span>;
  }
  return opening.days_left <= 7
    ? <span style={{ color: "var(--warn)" }}>Auto-archives in {opening.days_left} day{opening.days_left === 1 ? "" : "s"}</span>
    : null;
}

function OpeningRow({ opening, onChanged, onEdit }: { opening: OrgOpening; onChanged: () => void; onEdit: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [copied, setCopied] = useState(false);

  const act = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    setError("");
    try {
      await fn();
      onChanged();
    } catch (err) {
      setError(err instanceof ApiError ? err.detail : "Something went wrong.");
    } finally {
      setBusy(false);
    }
  };
  const copyLink = async () => {
    const link = `${window.location.origin}${openingPath(opening)}`;
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      window.prompt("Copy this link", link);
    }
  };

  return (
    <li className="flex flex-col gap-3 py-4 sm:flex-row sm:items-center sm:justify-between" style={{ borderTop: "1px solid var(--border)" }}>
      <div className="min-w-0">
        <Link href={`/enterprise/openings/${opening.id}`} className="font-semibold hover:underline" style={{ color: "var(--ink)" }}>{opening.title}</Link>
        <p className="text-xs" style={{ color: "var(--ink-dim)" }}>{openingFacts(opening).join(" · ")}</p>
        <p className="mt-1 flex flex-wrap gap-x-3 text-xs" style={{ color: "var(--ink-dim)" }}>
          <span>{opening.applicant_count ?? 0} applicant{opening.applicant_count === 1 ? "" : "s"}</span>
          <span>{opening.questions.length} question{opening.questions.length === 1 ? "" : "s"}</span>
          <RetentionNote opening={opening} />
        </p>
        {error && <p role="alert" className="mt-1 text-xs" style={{ color: "var(--danger)" }}>{error}</p>}
      </div>
      <div className="flex flex-wrap gap-2 sm:justify-end">
        <Link href={`/enterprise/openings/${opening.id}`} className={btn} style={{ background: "var(--ink)", color: "var(--page)" }}>Applicants</Link>
        {opening.status !== "archived" && <button type="button" onClick={onEdit} className={btn} style={outline}>Edit</button>}
        {opening.status === "live" && (
          <>
            <button type="button" onClick={copyLink} className={btn} style={outline}>{copied ? "Link copied" : "Copy link"}</button>
            <button type="button" disabled={busy} onClick={() => act(() => organizations.openings.setStatus(opening.id, "archived"))} className={btn} style={outline}>Archive</button>
          </>
        )}
        {opening.status === "draft" && (
          <button type="button" disabled={busy} onClick={() => act(() => organizations.openings.setStatus(opening.id, "live"))}
            className={btn} style={{ background: "var(--success-bg)", color: "#2F6B48", border: "1px solid #2F6B48" }}>Go live</button>
        )}
        {opening.status === "archived" && (
          <button type="button" disabled={busy} onClick={() => act(() => organizations.openings.setStatus(opening.id, "draft"))} className={btn} style={outline}
            title="Back to drafts, which stops the deletion clock">Restore</button>
        )}
        {opening.status !== "live" && (
          <button type="button" disabled={busy} className={btn} style={{ ...outline, color: "var(--danger)" }}
            onClick={() => {
              if (window.confirm(`Delete "${opening.title}" and all ${opening.applicant_count ?? 0} applications now? This can't be undone.`)) {
                act(() => organizations.openings.remove(opening.id));
              }
            }}>Delete</button>
        )}
      </div>
    </li>
  );
}

function OpeningsContent() {
  const [tab, setTab] = useState<OpeningStatus>("live");
  const [editing, setEditing] = useState<OrgOpening | "new" | null>(null);

  const fetchPage = useCallback((page: number) => organizations.openings.list(tab, page), [tab]);
  const { data, error, reload, goToFirst, pager } = useServerPage(fetchPage);
  useTourReady("enterprise", !!data);

  return (
    <>
      <header className="mb-6 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="ui-eyebrow mb-3.5">Hiring workspace</p>
          <h1 className="font-display text-[34px] sm:text-[46px] font-bold leading-none tracking-[-0.045em]" style={{ color: "var(--ink)" }}>Job openings</h1>
          <p className="mt-3 max-w-2xl text-[15px] leading-snug" style={{ color: "var(--color-ink-2)" }}>
            Post a job on EvaluLabs. Candidates apply with their profile and answer your questions; you review them here and
            invite the ones you like to an AI interview. Live postings archive after {data?.max_live_days ?? 60} days, and
            archived ones are deleted with their applicants after {data?.purge_days ?? 15} days.
          </p>
        </div>
        {!editing && (
          <button type="button" onClick={() => setEditing("new")} data-tour="ent-opening-new"
            className="shrink-0 rounded-full px-4 py-2 text-sm font-semibold" style={{ background: "var(--ink)", color: "var(--page)" }}>
            + New opening
          </button>
        )}
      </header>

      {editing && (
        <div className="mb-6">
          <OpeningEditor
            opening={editing === "new" ? undefined : editing}
            onCancel={() => setEditing(null)}
            onSaved={(saved) => { setEditing(null); setTab(saved.status); goToFirst(); }}
          />
        </div>
      )}

      <section className="ui-card p-5 sm:p-6" data-tour="ent-openings">
        <div role="tablist" className="segmented mb-2">
          {TABS.map(({ status, label }) => (
            <button key={status} role="tab" type="button" aria-selected={tab === status} onClick={() => { setTab(status); pager.onChange(1); }}
              className="rounded-full px-3.5 py-1.5 text-sm font-semibold"
              style={tab === status ? { background: "var(--ink)", color: "var(--page)" } : { color: "var(--ink-dim)" }}>
              {label}{data ? ` (${data.status_counts[status]})` : ""}
            </button>
          ))}
        </div>
        {!!error && <p role="alert" className="text-sm" style={{ color: "var(--danger)" }}>{error instanceof ApiError ? error.detail : "Couldn't load job openings."}</p>}
        {!data ? (
          <p className="py-6 text-sm" style={{ color: "var(--ink-faint)" }}>Loading…</p>
        ) : data.results.length === 0 ? (
          <p className="py-6 text-sm" style={{ color: "var(--ink-faint)" }}>
            {tab === "live" ? "No live postings. Create one and choose Go live." : tab === "draft" ? "No drafts." : "Nothing archived."}
          </p>
        ) : (
          <ul>
            {data.results.map((opening) => (
              <OpeningRow key={opening.id} opening={opening} onChanged={reload} onEdit={() => setEditing(opening)} />
            ))}
          </ul>
        )}
        <PaginationControls {...pager} />
      </section>
    </>
  );
}

export default function EnterpriseOpeningsPage() {
  return (
    <ProtectedRoute>
      <AppShell enterprise>
        <div className="min-h-screen">
          <main className="mx-auto max-w-[1100px] px-4 pb-16 pt-8 sm:px-10 fade-up">
            <OpeningsContent />
          </main>
        </div>
      </AppShell>
    </ProtectedRoute>
  );
}
