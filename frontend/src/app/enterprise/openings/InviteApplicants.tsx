"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { ApiError, organizations, type ApplicantPage, type OrgDashboard } from "@/lib/api";
import PaginationControls from "@/components/PaginationControls";
import { trackEvent } from "@/lib/posthog";

// The sidebar's candidate-quota card listens for this (same as other invite forms).
function notifyEnterpriseQuotaChanged() {
  window.dispatchEvent(new CustomEvent("enterprise-quota-changed"));
}

export function roundsOf(dashboard: OrgDashboard | null) {
  return (dashboard?.question_bank ?? []).flatMap((role) =>
    role.rounds.map((round) => ({ id: round.id, label: `${role.title} — ${round.title}` })));
}

/**
 * Round + expiry + Send for applicants already picked. The server looks up
 * each applicant's account email; the recruiter never sees or types it.
 */
export function SendApplicantInvites({ ids, rounds, onSent }: {
  ids: number[];
  rounds: { id: number; label: string }[];
  onSent: (created: number) => void;
}) {
  const [round, setRound] = useState<number | "">("");
  const [days, setDays] = useState(7);
  const [state, setState] = useState<{ busy: boolean; error: string; done: string }>({ busy: false, error: "", done: "" });
  useEffect(() => { if (round === "" && rounds.length) setRound(rounds[0].id); }, [round, rounds]);

  const send = async () => {
    if (round === "" || !ids.length) return;
    setState({ busy: true, error: "", done: "" });
    try {
      const expires = new Date(Date.now() + days * 86_400_000).toISOString();
      const result = await organizations.invites.fromApplications(round, ids, expires);
      notifyEnterpriseQuotaChanged();
      trackEvent("enterprise_invite_sent", { source: "applicants", count: result.created_count });
      setState({ busy: false, error: "", done: `Invited ${result.created_count} applicant${result.created_count === 1 ? "" : "s"}. They'll get the invite by email.` });
      onSent(result.created_count);
    } catch (err) {
      setState({ busy: false, error: err instanceof ApiError ? err.detail : "Couldn't send the invites.", done: "" });
    }
  };

  if (!rounds.length) {
    return <p className="text-xs" style={{ color: "var(--ink-faint)" }}>Add an interview round in the Question bank first.</p>;
  }
  return (
    <div className="flex flex-wrap items-center gap-2 text-sm" style={{ color: "var(--ink)" }}>
      <select aria-label="Interview round" value={round} onChange={(e) => setRound(Number(e.target.value))}
        className="max-w-[260px] rounded-full border-2 px-3 py-1.5" style={{ background: "var(--surface)", borderColor: "var(--ink)" }}>
        {rounds.map((r) => <option key={r.id} value={r.id}>{r.label}</option>)}
      </select>
      <label className="flex items-center gap-1.5">
        Expires in
        <input type="number" min={1} max={60} value={days} onChange={(e) => setDays(Math.max(1, Math.min(60, Number(e.target.value) || 7)))}
          className="w-16 rounded-[14px] border-2 px-2 py-1.5" style={{ background: "var(--surface)", borderColor: "var(--ink)" }} />
        days
      </label>
      <button type="button" disabled={state.busy || !ids.length} onClick={send}
        className="rounded-full px-4 py-1.5 font-semibold disabled:opacity-40" style={{ background: "var(--ink)", color: "var(--page)" }}>
        {state.busy ? "Sending…" : `Invite ${ids.length || ""} to interview`}
      </button>
      {state.error && <span role="alert" className="text-xs" style={{ color: "var(--danger)" }}>{state.error}</span>}
      {state.done && <span className="text-xs" style={{ color: "#2F6B48" }}>{state.done}</span>}
    </div>
  );
}

/** "Invite applicants" card on the Invite candidates page: pick an opening, tick applicants, send. */
export default function InviteApplicantsCard({ dashboard }: { dashboard: OrgDashboard }) {
  const [openings, setOpenings] = useState<{ id: number; title: string; applicant_count: number }[] | null>(null);
  const [openingId, setOpeningId] = useState<number | "">("");
  const [filter, setFilter] = useState<"shortlisted" | "new">("shortlisted");
  const [pageNo, setPageNo] = useState(1);
  const [page, setPage] = useState<ApplicantPage | null>(null);
  // Ticks are kept while paging, so one send can cover several pages.
  const [picked, setPicked] = useState<Set<number>>(new Set());
  const [reload, setReload] = useState(0);
  const rounds = roundsOf(dashboard);
  const applicants = page?.results ?? null;
  const allPicked = !!applicants?.length && applicants.every((a) => picked.has(a.id));
  const startOver = () => { setPageNo(1); setPicked(new Set()); };

  useEffect(() => {
    organizations.openings.withApplicants().then(({ results }) => {
      setOpenings(results);
      if (results.length) setOpeningId(results[0].id);
    }).catch(() => setOpenings([]));
  }, []);

  useEffect(() => {
    if (openingId === "") return;
    let alive = true;
    setPage(null);
    organizations.openings.applications(openingId, { status: filter, sort: "match", page: pageNo })
      .then((p) => alive && setPage(p))
      .catch(() => alive && setPage({ results: [], count: 0, page: 1, page_size: 20 }));
    return () => { alive = false; };
  }, [openingId, filter, pageNo, reload]);

  const toggle = (id: number) => setPicked((current) => {
    const next = new Set(current);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });
  const togglePage = () => setPicked((current) => {
    const next = new Set(current);
    applicants?.forEach((a) => { if (allPicked) next.delete(a.id); else next.add(a.id); });
    return next;
  });

  return (
    <section className="ui-card p-5 sm:p-6" data-tour="ent-invite-applicants">
      <h2 className="text-lg font-semibold" style={{ color: "var(--ink)" }}>Invite applicants</h2>
      <p className="mt-1 text-sm" style={{ color: "var(--ink-dim)" }}>
        People who applied to your job openings. No emails to type: the invite goes to the address on their EvaluLabs account.
      </p>
      {openings === null ? (
        <p className="mt-4 text-sm" style={{ color: "var(--ink-faint)" }}>Loading…</p>
      ) : openings.length === 0 ? (
        <p className="mt-4 text-sm" style={{ color: "var(--ink-faint)" }}>
          No applicants yet. <Link href="/enterprise/openings" className="underline" style={{ color: "var(--ink)" }}>Post a job opening</Link> to start receiving them.
        </p>
      ) : (
        <>
          <div className="mt-4 flex flex-wrap items-center gap-2 text-sm">
            <select aria-label="Job opening" value={openingId} onChange={(e) => { setOpeningId(Number(e.target.value)); startOver(); }}
              className="max-w-[320px] rounded-full border-2 px-3 py-1.5" style={{ background: "var(--surface)", borderColor: "var(--ink)", color: "var(--ink)" }}>
              {openings.map((o) => <option key={o.id} value={o.id}>{o.title} ({o.applicant_count})</option>)}
            </select>
            <select aria-label="Which applicants" value={filter} onChange={(e) => { setFilter(e.target.value as "shortlisted" | "new"); startOver(); }}
              className="rounded-full border-2 px-3 py-1.5" style={{ background: "var(--surface)", borderColor: "var(--ink)", color: "var(--ink)" }}>
              <option value="shortlisted">Shortlisted</option>
              <option value="new">New (not reviewed)</option>
            </select>
          </div>
          <ul className="mt-3 max-h-72 overflow-y-auto rounded-xl" style={{ border: "1px solid var(--border)" }}>
            {applicants === null ? (
              <li className="p-3 text-sm" style={{ color: "var(--ink-faint)" }}>Loading…</li>
            ) : applicants.length === 0 ? (
              <li className="p-3 text-sm" style={{ color: "var(--ink-faint)" }}>No {filter} applicants left to invite.</li>
            ) : applicants.map((a) => (
              <li key={a.id} style={{ borderTop: "1px solid var(--border)" }}>
                <label className="flex cursor-pointer items-center gap-3 p-3 text-sm" style={{ color: "var(--ink)" }}>
                  <input type="checkbox" checked={picked.has(a.id)} onChange={() => toggle(a.id)} />
                  <span className="min-w-0 flex-1">
                    <span className="font-semibold">{a.name}</span>
                    <span className="block truncate text-xs" style={{ color: "var(--ink-dim)" }}>
                      {[a.headline, a.experience_years != null ? `${a.experience_years} yrs` : ""].filter(Boolean).join(" · ")}
                    </span>
                  </span>
                  {a.match_score != null && <span className="text-xs font-semibold">{a.match_score}% match</span>}
                </label>
              </li>
            ))}
          </ul>
          {applicants && applicants.length > 0 && (
            <button type="button" className="mt-2 text-xs underline" style={{ color: "var(--ink-dim)" }}
              onClick={togglePage}>
              {allPicked ? "Clear this page" : "Select all on this page"}
            </button>
          )}
          {page && (
            <PaginationControls page={pageNo} totalPages={Math.ceil(page.count / page.page_size)} onChange={setPageNo} />
          )}
          <div className="mt-4">
            <SendApplicantInvites ids={[...picked]} rounds={rounds} onSent={() => { startOver(); setReload((n) => n + 1); }} />
          </div>
        </>
      )}
    </section>
  );
}
