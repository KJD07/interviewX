"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { createPortal } from "react-dom";
import ProtectedRoute from "@/components/ProtectedRoute";
import AppShell from "@/components/AppShell";
import {
  ApiError, organizations,
  type ApplicantCard, type ApplicantDetail, type ApplicantPage, type ApplicantStatus, type OrgDashboard, type OrgOpening,
} from "@/lib/api";
import { openingFacts } from "@/lib/openings";
import { SendApplicantInvites, roundsOf } from "../InviteApplicants";

const STATUS_TABS: { value: ApplicantStatus | ""; label: string }[] = [
  { value: "", label: "All" },
  { value: "new", label: "New" },
  { value: "shortlisted", label: "Shortlisted" },
  { value: "invited", label: "Invited" },
  { value: "rejected", label: "Rejected" },
];

const STATUS_STYLE: Record<ApplicantStatus, { label: string; bg: string; color: string }> = {
  new: { label: "New", bg: "var(--surface-2)", color: "var(--ink-dim)" },
  shortlisted: { label: "Shortlisted", bg: "var(--success-bg)", color: "#2F6B48" },
  invited: { label: "Invited", bg: "rgba(60,90,200,0.10)", color: "var(--indigo)" },
  rejected: { label: "Rejected", bg: "rgba(179,64,42,0.12)", color: "var(--danger)" },
};

function StatusPill({ status }: { status: ApplicantStatus }) {
  const s = STATUS_STYLE[status];
  return <span className="whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-semibold" style={{ background: s.bg, color: s.color }}>{s.label}</span>;
}

function formatAnswer(value: string | number) {
  if (value === "yes") return "Yes";
  if (value === "no") return "No";
  return String(value);
}

/** One applicant: answers, profile, links and the resume shown in the page (no download). */
function ApplicantPanel({ appId, onClose, onChanged }: { appId: number; onClose: () => void; onChanged: (card: ApplicantCard) => void }) {
  const [detail, setDetail] = useState<ApplicantDetail | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const closeRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    let alive = true;
    setDetail(null);
    organizations.openings.application(appId)
      .then((d) => alive && setDetail(d))
      .catch(() => alive && setError("Couldn't load this applicant."));
    return () => { alive = false; };
  }, [appId]);

  useEffect(() => {
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    document.addEventListener("keydown", onKey);
    const html = document.documentElement;
    const previous = html.style.overflow;
    html.style.overflow = "hidden";
    return () => { document.removeEventListener("keydown", onKey); html.style.overflow = previous; };
  }, [onClose]);

  const decide = async (status: "shortlisted" | "rejected" | "new") => {
    if (!detail) return;
    setBusy(true);
    try {
      const card = await organizations.openings.setApplicationStatus(detail.id, status);
      setDetail({ ...detail, ...card });
      onChanged(card);
    } catch (err) {
      setError(err instanceof ApiError ? err.detail : "Couldn't save.");
    } finally {
      setBusy(false);
    }
  };

  const p = detail?.profile;
  const links = p ? ([["LinkedIn", p.linkedin_url], ["GitHub", p.github_url], ["Portfolio", p.portfolio_url]] as const).filter(([, url]) => url) : [];

  // Portalled to <body>: the page's fade-up animation sets a transform, which
  // would otherwise make "fixed" relative to the content box, not the screen.
  return createPortal(
    <div className="fixed inset-0 z-50 flex justify-end" role="dialog" aria-modal="true" aria-label="Applicant">
      <button type="button" aria-label="Close" className="absolute inset-0 cursor-default" style={{ background: "rgba(20,20,20,0.35)" }} onClick={onClose} />
      <aside className="relative flex h-full w-full max-w-2xl flex-col overflow-y-auto" style={{ background: "var(--page)", boxShadow: "-12px 0 40px rgba(0,0,0,0.15)" }}>
        <div className="sticky top-0 z-10 flex items-start justify-between gap-3 p-5" style={{ background: "var(--page)", borderBottom: "1px solid var(--border)" }}>
          <div className="min-w-0">
            <h2 className="text-xl font-semibold" style={{ color: "var(--ink)" }}>{detail?.name ?? "Applicant"}</h2>
            {detail && <p className="text-sm" style={{ color: "var(--ink-dim)" }}>{[detail.headline, detail.location].filter(Boolean).join(" · ")}</p>}
            {detail && (
              <div className="mt-3 flex flex-wrap items-center gap-2" data-tour="ent-applicant-decide">
                <StatusPill status={detail.status} />
                {detail.status !== "invited" && (
                  <>
                    <button type="button" disabled={busy} onClick={() => decide(detail.status === "shortlisted" ? "new" : "shortlisted")}
                      className="rounded-full px-3 py-1 text-xs font-semibold" style={{ border: "1px solid #2F6B48", color: "#2F6B48" }}>
                      {detail.status === "shortlisted" ? "Undo shortlist" : "Shortlist"}
                    </button>
                    <button type="button" disabled={busy} onClick={() => decide(detail.status === "rejected" ? "new" : "rejected")}
                      className="rounded-full px-3 py-1 text-xs font-semibold" style={{ border: "1px solid var(--danger)", color: "var(--danger)" }}>
                      {detail.status === "rejected" ? "Undo reject" : "Reject"}
                    </button>
                  </>
                )}
              </div>
            )}
          </div>
          <button ref={closeRef} type="button" onClick={onClose} aria-label="Close" className="rounded-full px-2.5 py-1 text-lg" style={{ color: "var(--ink-dim)" }}>✕</button>
        </div>
        <div className="space-y-6 p-5">
          {error && <p role="alert" className="text-sm" style={{ color: "var(--danger)" }}>{error}</p>}
          {!detail ? <p className="text-sm" style={{ color: "var(--ink-faint)" }}>Loading…</p> : (
            <>
              <div className="flex flex-wrap gap-x-6 gap-y-1 text-sm" style={{ color: "var(--ink)" }}>
                {detail.match_score != null && <span><b>{detail.match_score}%</b> match</span>}
                {detail.experience_years != null && <span><b>{detail.experience_years}</b> yrs experience</span>}
                {detail.current_role && <span>{detail.current_role}</span>}
                <span style={{ color: "var(--ink-dim)" }}>Applied {new Date(detail.applied_at).toLocaleDateString()}</span>
              </div>
              {detail.answers.length > 0 && (
                <section>
                  <h3 className="text-xs font-bold" style={{ color: "var(--ink-faint)" }}>Answers</h3>
                  <dl className="mt-2 space-y-3">
                    {detail.answers.map((a) => (
                      <div key={a.id}>
                        <dt className="text-sm font-semibold" style={{ color: "var(--ink)" }}>{a.label}</dt>
                        <dd className="whitespace-pre-line text-sm" style={{ color: "var(--ink-dim)" }}>{formatAnswer(a.value)}</dd>
                      </div>
                    ))}
                  </dl>
                </section>
              )}
              {(p?.skills?.length ?? 0) > 0 && (
                <section>
                  <h3 className="text-xs font-bold" style={{ color: "var(--ink-faint)" }}>Skills</h3>
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {p!.skills!.map((s) => (
                      <span key={s} className="rounded-full px-2.5 py-0.5 text-xs" style={{
                        background: detail.matched_skills.some((m) => m.toLowerCase() === s.toLowerCase()) ? "var(--success-bg)" : "var(--surface-2)",
                        color: "var(--ink)",
                      }}>{s}</span>
                    ))}
                  </div>
                </section>
              )}
              {(p?.experience?.length ?? 0) > 0 && (
                <section>
                  <h3 className="text-xs font-bold" style={{ color: "var(--ink-faint)" }}>Experience</h3>
                  <ul className="mt-2 space-y-1.5 text-sm" style={{ color: "var(--ink)" }}>
                    {p!.experience!.slice(0, 6).map((e, i) => (
                      <li key={i}><b>{e.title}</b>{e.company ? ` · ${e.company}` : ""} <span style={{ color: "var(--ink-faint)" }}>{[e.start, e.end].filter(Boolean).join(" – ")}</span></li>
                    ))}
                  </ul>
                </section>
              )}
              {links.length > 0 && (
                <section className="flex flex-wrap gap-3 text-sm">
                  {links.map(([label, url]) => (
                    <a key={label} href={url} target="_blank" rel="noopener noreferrer nofollow" className="underline" style={{ color: "var(--ink)" }}>{label} ↗</a>
                  ))}
                </section>
              )}
              <section>
                <h3 className="text-xs font-bold" style={{ color: "var(--ink-faint)" }}>Resume</h3>
                {!detail.resume_text.trim() ? (
                  <p className="mt-2 text-sm" style={{ color: "var(--ink-faint)" }}>No resume attached.</p>
                ) : (
                  <pre className="mt-2 max-h-[70vh] overflow-y-auto whitespace-pre-wrap rounded-xl p-4 font-sans text-[13px] leading-relaxed"
                    style={{ border: "2px solid var(--ink)", background: "var(--surface)", color: "var(--ink)" }}>{detail.resume_text}</pre>
                )}
                <p className="mt-2 text-xs" style={{ color: "var(--ink-faint)" }}>
                  Shown as text with emails and phone numbers hidden. Invite this applicant to an interview to take them further.
                </p>
              </section>
            </>
          )}
        </div>
      </aside>
    </div>,
    document.body,
  );
}

function ApplicantsContent() {
  const params = useParams<{ id: string }>();
  const openingId = Number(params.id);
  const [opening, setOpening] = useState<OrgOpening | null>(null);
  const [dashboard, setDashboard] = useState<OrgDashboard | null>(null);
  const [status, setStatus] = useState<ApplicantStatus | "">("");
  const [sort, setSort] = useState<"match" | "recent">("match");
  const [query, setQuery] = useState("");
  const [pageNo, setPageNo] = useState(1);
  const [page, setPage] = useState<ApplicantPage | null>(null);
  const [picked, setPicked] = useState<Set<number>>(new Set());
  const [openApp, setOpenApp] = useState<number | null>(null);
  const [error, setError] = useState("");

  const loadOpening = useCallback(() => {
    organizations.openings.get(openingId).then(setOpening).catch((err) =>
      setError(err instanceof ApiError && err.status === 404 ? "This opening doesn't exist (archived postings are deleted after 15 days)." : "Couldn't load this opening."));
  }, [openingId]);
  const latestLoad = useRef(0);
  const loadPage = useCallback(() => {
    const load = ++latestLoad.current; // a slower, older response must not replace a newer page
    organizations.openings.applications(openingId, { status, sort, q: query.trim(), page: pageNo })
      .then((p) => {
        if (load !== latestLoad.current) return;
        // Inviting everyone on the last page of a tab leaves that page empty: step back.
        if (!p.results.length && p.count > 0) { setPageNo(Math.ceil(p.count / p.page_size)); return; }
        setPage(p);
        setPicked(new Set());
      })
      .catch(() => { if (load === latestLoad.current) setPage({ results: [], count: 0, page: 1, page_size: 20 }); });
  }, [openingId, status, sort, query, pageNo]);

  useEffect(loadOpening, [loadOpening]);
  useEffect(() => { organizations.dashboard().then(setDashboard).catch(() => {}); }, []);
  useEffect(() => {
    const timer = setTimeout(loadPage, query ? 250 : 0);
    return () => clearTimeout(timer);
  }, [loadPage, query]);

  const replaceCard = (card: ApplicantCard) => {
    setPage((current) => current && { ...current, results: current.results.map((r) => (r.id === card.id ? { ...r, ...card } : r)) });
    loadOpening();
  };
  const closePanel = useCallback(() => setOpenApp(null), []);
  const pages = page ? Math.max(1, Math.ceil(page.count / page.page_size)) : 1;
  const invitable = (page?.results ?? []).filter((a) => !a.invited);

  if (error) return <p className="text-sm" style={{ color: "var(--danger)" }}>{error} <Link href="/enterprise/openings" className="underline">Back to job openings</Link></p>;

  return (
    <>
      <Link href="/enterprise/openings" className="text-sm underline" style={{ color: "var(--ink-dim)" }}>← Job openings</Link>
      <header className="mb-5 mt-2">
        <h1 className="font-display text-[34px] sm:text-[46px] font-bold leading-none tracking-[-0.045em] mt-2" style={{ color: "var(--ink)" }}>{opening?.title ?? "…"}</h1>
        {opening && (
          <p className="mt-1 text-sm" style={{ color: "var(--ink-dim)" }}>
            {[...openingFacts(opening), opening.status === "live" ? "Live" : opening.status === "draft" ? "Draft" : `Archived · deletes in ${opening.days_left} days`].join(" · ")}
          </p>
        )}
      </header>

      <section className="ui-card p-5 sm:p-6" data-tour="ent-applicants">
        <div className="flex flex-wrap items-center gap-2">
          <div role="tablist" className="segmented">
            {STATUS_TABS.map((tab) => (
              <button key={tab.value || "all"} role="tab" type="button" aria-selected={status === tab.value}
                onClick={() => { setStatus(tab.value); setPageNo(1); }}
                className="rounded-full px-3 py-1.5 text-sm font-semibold"
                style={status === tab.value ? { background: "var(--ink)", color: "var(--page)" } : { color: "var(--ink-dim)" }}>
                {tab.label}{opening?.counts ? ` (${tab.value ? opening.counts[tab.value] ?? 0 : opening.counts.total})` : ""}
              </button>
            ))}
          </div>
          <input aria-label="Search applicants" value={query} onChange={(e) => { setQuery(e.target.value); setPageNo(1); }}
            placeholder="Search by name or headline…" className="min-w-[200px] flex-1 rounded-full px-4 py-2 text-sm outline-none"
            style={{ background: "var(--color-paper-2)", border: "2px solid var(--ink)", color: "var(--ink)" }} />
          <select aria-label="Sort applicants" value={sort} onChange={(e) => { setSort(e.target.value as "match" | "recent"); setPageNo(1); }}
            className="rounded-full border-2 px-3 py-2 text-sm" style={{ background: "var(--surface)", borderColor: "var(--ink)", color: "var(--ink)" }}>
            <option value="match">Best match first</option>
            <option value="recent">Newest first</option>
          </select>
        </div>

        {!page ? <p className="py-6 text-sm" style={{ color: "var(--ink-faint)" }}>Loading…</p> : page.results.length === 0 ? (
          <p className="py-6 text-sm" style={{ color: "var(--ink-faint)" }}>
            {opening?.status === "live" ? "No applicants here yet. Share the posting's link to get more." : "No applicants here."}
          </p>
        ) : (
          <div className="mt-4 overflow-x-auto">
            <table className="w-full text-sm" style={{ color: "var(--ink)" }}>
              <thead>
                <tr className="text-left text-xs font-bold" style={{ color: "var(--ink-faint)" }}>
                  <th className="w-8 py-2">
                    <input type="checkbox" aria-label="Select all on this page" disabled={!invitable.length}
                      checked={invitable.length > 0 && invitable.every((a) => picked.has(a.id))}
                      onChange={(e) => setPicked(e.target.checked ? new Set(invitable.map((a) => a.id)) : new Set())} />
                  </th>
                  <th className="py-2">Applicant</th>
                  <th className="py-2">Experience</th>
                  <th className="py-2">Match</th>
                  <th className="py-2">Matched skills</th>
                  <th className="py-2">Status</th>
                </tr>
              </thead>
              <tbody>
                {page.results.map((a) => (
                  <tr key={a.id} className="cursor-pointer hover:bg-[var(--surface-alt)]" style={{ borderTop: "1px solid var(--border)" }} onClick={() => setOpenApp(a.id)}>
                    <td className="py-3" onClick={(e) => e.stopPropagation()}>
                      <input type="checkbox" aria-label={`Select ${a.name}`} disabled={a.invited} checked={picked.has(a.id)}
                        onChange={() => setPicked((cur) => { const next = new Set(cur); if (next.has(a.id)) next.delete(a.id); else next.add(a.id); return next; })} />
                    </td>
                    <td className="py-3">
                      <button type="button" className="text-left font-semibold hover:underline" onClick={(e) => { e.stopPropagation(); setOpenApp(a.id); }}>{a.name}</button>
                      <div className="text-xs" style={{ color: "var(--ink-dim)" }}>{a.headline || a.current_role}</div>
                    </td>
                    <td className="py-3">{a.experience_years != null ? `${a.experience_years} yrs` : "—"}</td>
                    <td className="py-3 font-semibold">{a.match_score != null ? `${a.match_score}%` : "—"}</td>
                    <td className="py-3 text-xs" style={{ color: "var(--ink-dim)" }}>{a.matched_skills.slice(0, 4).join(", ") || "—"}</td>
                    <td className="py-3"><StatusPill status={a.status} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {page && pages > 1 && (
          <div className="mt-4 flex items-center justify-end gap-2 text-sm">
            <button type="button" disabled={pageNo <= 1} onClick={() => setPageNo(pageNo - 1)} className="rounded-full px-3 py-1 disabled:opacity-40" style={{ border: "1px solid var(--border-mid)" }}>Previous</button>
            <span style={{ color: "var(--ink-dim)" }}>Page {pageNo} of {pages}</span>
            <button type="button" disabled={pageNo >= pages} onClick={() => setPageNo(pageNo + 1)} className="rounded-full px-3 py-1 disabled:opacity-40" style={{ border: "1px solid var(--border-mid)" }}>Next</button>
          </div>
        )}

        <div className="mt-5 border-t pt-4" style={{ borderColor: "var(--border)" }}>
          <p className="mb-2 text-xs" style={{ color: "var(--ink-faint)" }}>
            {picked.size ? `${picked.size} selected.` : "Tick applicants to invite them to an AI interview."} The invite goes to the email on their account; you won&apos;t need it.
          </p>
          <SendApplicantInvites ids={[...picked]} rounds={roundsOf(dashboard)} onSent={() => { loadPage(); loadOpening(); }} />
        </div>
      </section>

      {openApp != null && <ApplicantPanel appId={openApp} onClose={closePanel} onChanged={replaceCard} />}
    </>
  );
}

export default function EnterpriseOpeningApplicantsPage() {
  return (
    <ProtectedRoute>
      <AppShell enterprise>
        <div className="min-h-screen">
          <main className="mx-auto max-w-[1200px] px-4 pb-16 pt-8 sm:px-10 fade-up">
            <ApplicantsContent />
          </main>
        </div>
      </AppShell>
    </ProtectedRoute>
  );
}
