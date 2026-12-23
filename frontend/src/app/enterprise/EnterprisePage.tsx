"use client";
import { Suspense, useEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import ProtectedRoute from "@/components/ProtectedRoute";
import AppShell from "@/components/AppShell";
import MessageText from "@/components/MessageText";
import PaginationControls from "@/components/PaginationControls";
import { useSearchAndPaginate } from "@/hooks/useSearchAndPaginate";
import { Skeleton } from "@/components/Skeleton";
import Link from "next/link";
import { organizations, ApiError } from "@/lib/api";
import type { InviteDecision, OrgDashboard, OrgCandidateInvite, OrgTableColumn, OrgQuestion, OrgRound, OrgRole, OrgActivityItem, OrgInviteWeek, OrgRoundTopics } from "@/lib/api";
import EnterprisePricingCard from "@/components/EnterprisePricingCard";
import {
  STATUS_STYLE, StatusBadge, ScoreSummary, formatDate, formatDuration, formatScores,
  mergeInvite, questionTally, useInviteDetails, type InviteDetailEntry,
  DecisionBadge, DecisionBar, AssessmentNotice,
} from "./InterviewReport";
import InviteApplicantsCard from "./openings/InviteApplicants";
import { answeredScore, scoreTone, topicSummary } from "@/lib/questionVerdict";
import { trackEvent } from "@/lib/posthog";
import { StatTile } from "@/components/ui";
import { useTourReady } from "@/context/TourContext";

function Card({ title, subtitle, action, children, tour }: {
  title: string;
  subtitle?: string;
  action?: React.ReactNode;
  children: React.ReactNode;
  /** Product-tour anchor (data-tour). */
  tour?: string;
}) {
  return (
    <div
      data-tour={tour}
      className="ui-card overflow-hidden"
    >
      <div
        className="flex flex-wrap items-start justify-between gap-4 px-4 sm:px-[22px] py-[18px]"
        style={{ borderBottom: "2px solid var(--ink)" }}
      >
        <div>
          <h2 className="font-display text-[22px] font-bold tracking-[-0.03em]" style={{ color: "var(--ink)" }}>{title}</h2>
          {subtitle && <p className="text-xs mt-0.5" style={{ color: "var(--ink-dim)" }}>{subtitle}</p>}
        </div>
        {action}
      </div>
      <div className="px-4 sm:px-[22px] py-[22px]">{children}</div>
    </div>
  );
}

function sparkPoints(values: number[], w: number, h: number) {
  if (values.length === 0) return [];
  const min = 0;
  const max = Math.max(...values);
  const range = max - min || 1;
  const pad = 4;
  const lastIndex = Math.max(values.length - 1, 1);
  return values.map((v, i) => {
    const x = pad + (i / lastIndex) * (w - pad * 2);
    const y = pad + (1 - (v - min) / range) * (h - pad * 2);
    return { x, y };
  });
}

function InviteSparkline({ values }: { values: number[] }) {
  const chartHeight = 104;
  const series = values.length > 0 ? values : Array(12).fill(0);
  const pts = sparkPoints(series, 300, chartHeight);
  const last = pts[pts.length - 1];
  const line = pts.map((p) => `${p.x},${p.y}`).join(" ");
  const area = pts.length
    ? `M${pts[0].x},${chartHeight} L${pts.map((p) => `${p.x},${p.y}`).join(" ")} L${last.x},${chartHeight} Z`
    : "";
  const total = series.reduce((sum, n) => sum + n, 0);

  return (
    <section className="ui-card flex min-w-0 flex-col justify-between gap-5 p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-display text-[22px] font-bold tracking-[-0.03em]">Invites per week</h3>
        <span className="tag tag-success">{total} in {series.length} weeks</span>
      </div>
      <svg viewBox={`0 0 300 ${chartHeight}`} className="block max-h-44 w-full" role="img"
        aria-label={`Invitations, oldest to newest: ${series.join(", ")}`}>
        {[4,36,68,100].map(y => <path key={y} d={`M4 ${y} H296`} stroke="var(--border)" strokeDasharray="3 3" />)}
        <path d={area} fill="var(--t-lime)" />
        <polyline points={line} fill="none" stroke="var(--ink)" strokeWidth="2.6" strokeLinejoin="round" strokeLinecap="round" />
        {pts.map(({x,y}, i) => (
          <circle key={i} cx={x} cy={y} r="3.4" fill="var(--c-lime)" stroke="var(--ink)" strokeWidth="1.6">
            <title>{`${series[i]} invites`}</title>
          </circle>
        ))}
      </svg>
      <div className="flex justify-between text-xs text-[var(--ink-dim)]">
        <span>{series.length - 1} weeks ago</span><span>This week</span>
      </div>
    </section>
  );
}

function RecentActivity({ items }: { items: OrgActivityItem[] }) {
  const [expanded, setExpanded] = useState(false);
  return (
    <section className="ui-card min-w-0 p-5">
      <div className="mb-3 flex items-center justify-between gap-2">
        <h3 className="font-display text-[22px] font-bold tracking-[-0.03em]">Recent activity</h3>
        {items.length > 3 && (
          <button className="text-sm font-bold underline decoration-[3px] underline-offset-4 decoration-[var(--c-lime)] hover:decoration-[var(--ink)]" aria-expanded={expanded}
            onClick={() => setExpanded(!expanded)}>
            {expanded ? "Show less" : "View all"}
          </button>
        )}
      </div>
      {!items.length && <p className="text-sm text-[var(--ink-dim)]">No activity yet.</p>}
      <ul className="max-h-80 divide-y divide-[var(--border)] overflow-y-auto">
        {(expanded ? items : items.slice(0, 3)).map((a, i) => (
          <li key={`${a.text}-${a.when}-${i}`} className="flex items-center justify-between gap-3 py-3">
            <span className="min-w-0 break-words text-sm">{a.text}</span>
            <span className={`tag shrink-0 ${a.live ? "tag-warn" : "tag-success"}`}>{a.when}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

function topicTone(score: number) {
  if (score >= 7) return "var(--success)";
  if (score >= 5) return "var(--warn)";
  return "var(--danger)";
}

/** Per round, the topics finished candidates score lowest on. */
function TopicInsightsCard() {
  const [rounds, setRounds] = useState<OrgRoundTopics[] | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    organizations
      .topicInsights()
      .then((data) => setRounds(data.rounds))
      .catch(() => setFailed(true));
  }, []);

  return (
    <div
      data-tour="ent-topics"
      className="ui-card px-[22px] py-5 mt-6"
    >
      <h3 className="font-display text-[22px] font-bold tracking-[-0.03em] text-[var(--ink)]">
        Where candidates struggle
      </h3>
      <p className="text-xs mt-1 mb-3" style={{ color: "var(--ink-dim)" }}>
        Average score per topic across each round&apos;s finished candidates, weakest first. A topic shows once 2
        candidates have answered questions on it.
      </p>
      {failed ? (
        <p className="text-sm" style={{ color: "var(--ink-faint)" }}>Could not load topic insights.</p>
      ) : rounds === null ? (
        <Skeleton className="h-16 w-full" />
      ) : rounds.length === 0 ? (
        <p className="text-sm" style={{ color: "var(--ink-faint)" }}>
          Nothing yet. This fills in once 2 candidates finish the same round.
        </p>
      ) : (
        <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
          {rounds.map((r, i) => (
            <div key={r.round_id} className="rounded-[16px] border-2 p-4" style={{ borderColor: "var(--ink)", background: ["var(--t-lime)", "var(--t-sky)", "var(--t-sun)", "var(--t-mint)"][i % 4] }}>
              <p className="text-sm font-semibold text-[var(--ink)]">
                {r.role} — {r.round}
              </p>
              <p className="text-[11px] mb-2 font-bold tabular-nums" style={{ color: "var(--ink-faint)" }}>
                {r.candidates} candidate{r.candidates === 1 ? "" : "s"} graded
              </p>
              <div className="grid gap-1.5">
                {r.topics.map((t) => (
                  <div key={t.name} className="grid grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-3 text-sm">
                    <span className="truncate text-[var(--ink)]" title={t.name}>{t.name}</span>
                    <span className="text-[11px] font-bold tabular-nums" style={{ color: "var(--ink-faint)" }}>
                      {t.weak} of {t.candidates} weak
                    </span>
                    <span className="text-[13px] font-bold tabular-nums" style={{ color: topicTone(t.average) }}>
                      {t.average}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function notifyEnterpriseQuotaChanged() {
  window.dispatchEvent(new CustomEvent("enterprise-quota-changed"));
}

function UploadCard({ onUploaded }: { onUploaded: () => void }) {
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [error, setError] = useState("");
  const [summary, setSummary] = useState("");

  const handleDownloadTemplate = async () => {
    setDownloading(true);
    setError("");
    try {
      await organizations.downloadQuestionTemplate();
    } catch (err) {
      setError(err instanceof ApiError ? err.detail : "Could not download template.");
    } finally {
      setDownloading(false);
    }
  };

  const handleUpload = async () => {
    if (!file) return;
    setBusy(true);
    setError("");
    setSummary("");
    try {
      const result = await organizations.uploadQuestions(file);
      setSummary(
        `Imported ${result.questions_created} question(s) ` +
          `(${result.roles_created} new role(s), ${result.rounds_created} new round(s)) ` +
          `out of ${result.rows_seen} row(s) seen. Skipped ${result.rows_skipped}.`
      );
      setFile(null);
      onUploaded();
    } catch (err) {
      setError(err instanceof ApiError ? err.detail : "Upload failed.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="rounded-[22px] border-2 p-[22px]"
      style={{
        borderColor: "var(--ink)",
        background: "radial-gradient(circle at 1px 1px, var(--color-dots) 1px, transparent 0) 0 0 / 24px 24px, var(--color-night)",
        color: "var(--color-night-ink)",
        boxShadow: "5px 5px 0 var(--c-lime)",
      }}
      data-tour="ent-upload"
    >
      <div className="text-[11.5px] mb-3.5 font-bold" style={{ color: "var(--lime)" }}>
        Upload question bank
      </div>
      <p className="text-sm leading-[1.55] mb-2" style={{ color: "var(--color-night-dim)" }}>
        .csv, .xlsx or .json with these columns:
      </p>
      <div
        className="font-mono text-[11px] leading-[1.9] rounded-[11px] p-3.5 mb-[18px]"
        style={{ background: "#193e32", border: "1px solid rgba(255,255,255,0.1)", color: "#D6D4CC" }}
      >
        Role · Round · Round Type
        <br />
        Question Text · Question Type
        <br />
        Ideal Answer
      </div>
      <p className="text-sm leading-[1.55] mb-[18px]" style={{ color: "var(--color-night-dim)" }}>
        Question includes code? Put <code className="font-mono">```</code> on its own line before and after the
        code. Candidates see a code block, and the interviewer&apos;s voice points to it instead of reading it out.
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={handleDownloadTemplate}
          disabled={downloading}
          className="text-sm font-semibold px-[18px] py-[11px] rounded-full border transition-colors hover:bg-white/[0.08] disabled:opacity-60"
          style={{ borderColor: "rgba(255,255,255,0.22)" }}
        >
          {downloading ? "Downloading…" : "Download template"}
        </button>
        <label
          className="text-sm font-semibold px-[18px] py-[11px] rounded-full border cursor-pointer transition-colors hover:bg-white/[0.08]"
          style={{ borderColor: "rgba(255,255,255,0.22)" }}
        >
          {file ? "Change file…" : "Choose file…"}
          <input
            type="file"
            accept=".csv,.xlsx,.json"
            onChange={(e) => setFile(e.target.files?.[0] ?? null)}
            className="hidden"
          />
        </label>
        <button
          onClick={handleUpload}
          disabled={!file || busy}
          className="px-5 py-3 rounded-full text-sm font-bold transition-opacity disabled:cursor-not-allowed"
          style={
            file && !busy
              ? { background: "var(--lime)", color: "var(--ink)" }
              : { background: "rgba(255,255,255,0.12)", color: "#c1d6ca" }
          }
        >
          {busy ? "Uploading…" : "Upload"}
        </button>
      </div>
      <div
        className="text-[11px] mt-3 truncate font-bold tabular-nums"
        style={{ color: "#c1d6ca" }}
      >
        {file ? file.name : "No file chosen"}
      </div>
      {error && <p className="text-sm mt-3" style={{ color: "#E58A72" }}>{error}</p>}
      {summary && <p className="text-sm mt-3" style={{ color: "var(--lime)" }}>{summary}</p>}
    </div>
  );
}

// The questions of one round, as uploaded: text, type, and the ideal answer
// and starter code behind a toggle (the ideal answer is never shown to candidates).
function RoundQuestions({ questions }: { questions: OrgQuestion[] }) {
  return (
    <ol className="space-y-2 px-4 pb-4">
      {questions.map((question, index) => (
        <li key={question.id} className="rounded-lg p-3" style={{ background: "var(--color-paper-2)", border: "2px solid var(--ink)" }}>
          <div className="flex items-start gap-2">
            <span className="text-xs tabular-nums pt-0.5 font-bold" style={{ color: "var(--ink-faint)" }}>{index + 1}.</span>
            <div className="min-w-0 flex-1">
              <div style={{ color: "var(--ink)" }}><MessageText text={question.question_text} /></div>
              <span
                className="mt-1.5 inline-block text-[11.5px] px-2 py-0.5 rounded-full font-bold"
                style={{ border: "1px solid var(--border-mid)", color: "var(--ink-dim)" }}
              >
                {question.question_type.replace(/_/g, " ")}
                {question.language ? ` · ${question.language}` : ""}
              </span>
              {(question.ideal_answer || question.starter_code) && (
                <details className="mt-2">
                  <summary className="cursor-pointer text-xs font-semibold" style={{ color: "var(--ink-dim)" }}>
                    Ideal answer{question.starter_code ? " and starter code" : ""}
                  </summary>
                  {question.ideal_answer && (
                    <p className="mt-1.5 whitespace-pre-line break-words text-sm" style={{ color: "var(--ink-dim)" }}>{question.ideal_answer}</p>
                  )}
                  {question.starter_code && (
                    <pre className="mt-1.5 overflow-x-auto rounded-md p-2 text-xs" style={{ background: "var(--surface)", border: "2px solid var(--ink)" }}>
                      {question.starter_code}
                    </pre>
                  )}
                </details>
              )}
            </div>
          </div>
        </li>
      ))}
    </ol>
  );
}

function QuestionBankCard({ dashboard }: { dashboard: OrgDashboard }) {
  const roles: OrgRole[] = dashboard.question_bank;
  const totalQuestions = roles.reduce(
    (sum, role) => sum + role.rounds.reduce((s, r) => s + r.questions.length, 0),
    0
  );
  const [openRole, setOpenRole] = useState<number | null>(roles[0]?.id ?? null);
  const [openRound, setOpenRound] = useState<number | null>(null);

  return (
    <Card
      tour="ent-bank"
      title="Question bank"
      subtitle={roles.length > 0 ? `${roles.length} role(s) · ${totalQuestions} question(s) total` : undefined}
    >
      {roles.length === 0 ? (
        <p className="text-sm" style={{ color: "var(--ink-faint)" }}>
          No roles yet — upload a question bank to get started.
        </p>
      ) : (
        <div className="space-y-2">
          {roles.map((role) => {
            const roleQuestionCount = role.rounds.reduce((s, r) => s + r.questions.length, 0);
            const isOpen = openRole === role.id;
            return (
              <div key={role.id} className="rounded-[16px] overflow-hidden" style={{ border: "2px solid var(--ink)" }}>
                <button
                  onClick={() => setOpenRole(isOpen ? null : role.id)}
                  className="w-full flex items-start sm:items-center justify-between gap-3 px-4 py-3 text-left transition-colors"
                  style={{ background: isOpen ? "var(--c-lime)" : "var(--t-lime)" }}
                >
                  <span className="text-sm font-bold min-w-0 break-words" style={{ color: "var(--ink)" }}>{role.title}</span>
                  <span className="flex items-center gap-2 shrink-0">
                    <span className="text-xs text-right" style={{ color: "var(--ink-faint)" }}>
                      {role.rounds.length} round(s) · {roleQuestionCount} question(s)
                    </span>
                    <span
                      className="text-xs transition-transform"
                      style={{ color: "var(--ink-faint)", transform: isOpen ? "rotate(180deg)" : "none" }}
                    >
                      ▾
                    </span>
                  </span>
                </button>
                {isOpen && (
                  <ul className="divide-y" style={{ borderColor: "var(--border)" }}>
                    {role.rounds.map((round: OrgRound) => {
                      const roundOpen = openRound === round.id;
                      return (
                        <li key={round.id} className="text-sm" style={{ borderTop: "1px solid var(--border)" }}>
                          <button
                            type="button"
                            onClick={() => setOpenRound(roundOpen ? null : round.id)}
                            aria-expanded={roundOpen}
                            disabled={round.questions.length === 0}
                            className="w-full flex flex-wrap items-center justify-between gap-x-3 gap-y-1 px-4 py-2.5 text-left disabled:cursor-default"
                          >
                            <span className="min-w-0" style={{ color: "var(--ink)" }}>
                              {round.title}
                              <span className="ml-1.5 text-xs" style={{ color: "var(--ink-faint)" }}>
                                {round.round_type}
                              </span>
                            </span>
                            <span className="flex items-center gap-2 shrink-0 text-xs" style={{ color: "var(--ink-faint)" }}>
                              {round.questions.length} question(s)
                              {round.questions.length > 0 && (
                                <span className="font-semibold underline" style={{ color: "var(--ink)" }}>
                                  {roundOpen ? "Hide" : "View questions"}
                                </span>
                              )}
                            </span>
                          </button>
                          {roundOpen && <RoundQuestions questions={round.questions} />}
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
            );
          })}
        </div>
      )}
    </Card>
  );
}

function parseBulkEmails(raw: string) {
  return raw
    .split(/[\n,;]+/)
    .map((email) => email.trim())
    .filter(Boolean);
}

function InviteForm({ dashboard, onInvited }: { dashboard: OrgDashboard; onInvited: () => void }) {
  const rounds: (OrgRound & { roleTitle: string })[] = dashboard.question_bank.flatMap((role) =>
    role.rounds.map((round) => ({ ...round, roleTitle: role.title }))
  );
  const [roundId, setRoundId] = useState<number | "">("");
  const [email, setEmail] = useState("");
  const [bulkEmails, setBulkEmails] = useState("");
  const [expiresInDays, setExpiresInDays] = useState(7);
  const [busy, setBusy] = useState(false);
  const [bulkBusy, setBulkBusy] = useState(false);
  const [error, setError] = useState("");
  const [bulkSummary, setBulkSummary] = useState("");

  const handleInvite = async () => {
    if (!roundId || !email) return;
    setBusy(true);
    setError("");
    setBulkSummary("");
    try {
      const expiresAt = new Date(Date.now() + expiresInDays * 86400000).toISOString();
      await organizations.invites.create(Number(roundId), email, expiresAt);
      trackEvent("enterprise_invite_sent", { count: 1 });
      setEmail("");
      notifyEnterpriseQuotaChanged();
      onInvited();
    } catch (err) {
      setError(err instanceof ApiError ? err.detail : "Could not create invite.");
    } finally {
      setBusy(false);
    }
  };

  const handleBulkInvite = async () => {
    const emails = parseBulkEmails(bulkEmails);
    if (!roundId || emails.length === 0) return;
    setBulkBusy(true);
    setError("");
    setBulkSummary("");
    try {
      const expiresAt = new Date(Date.now() + expiresInDays * 86400000).toISOString();
      const result = await organizations.invites.createBulk(Number(roundId), emails, expiresAt);
      trackEvent("enterprise_invite_sent", { count: result.created_count });
      setBulkEmails("");
      setBulkSummary(`Sent ${result.created_count} invite(s).`);
      notifyEnterpriseQuotaChanged();
      onInvited();
    } catch (err) {
      setError(err instanceof ApiError ? err.detail : "Could not send bulk invites.");
    } finally {
      setBulkBusy(false);
    }
  };

  const bulkCount = parseBulkEmails(bulkEmails).length;

  return (
    <>
    <Card tour="ent-invite" title="Invite a candidate" subtitle={rounds.length === 0 ? "Upload a question bank first" : undefined}>
      <div className="flex flex-wrap items-center gap-2">
        <select
          value={roundId}
          onChange={(e) => setRoundId(e.target.value ? Number(e.target.value) : "")}
          disabled={rounds.length === 0}
          className="text-sm px-3 py-2 rounded-[14px] border-2 disabled:opacity-40 w-full sm:w-auto"
          style={{ borderColor: "var(--ink)", color: "var(--ink)", background: "var(--surface)" }}
        >
          <option value="">Select round…</option>
          {rounds.map((r) => (
            <option key={r.id} value={r.id}>
              {r.roleTitle} — {r.title}
            </option>
          ))}
        </select>
        <input
          type="email"
          placeholder="candidate@email.com"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          className="text-sm px-3 py-2 rounded-[14px] border-2 flex-1 min-w-0 w-full sm:min-w-[200px]"
          style={{ borderColor: "var(--ink)", color: "var(--ink)", background: "var(--surface)" }}
        />
      <div className="flex items-center gap-2 w-full sm:w-auto">
        <input
          type="number"
          min={1}
          value={expiresInDays}
          onChange={(e) => setExpiresInDays(Number(e.target.value) || 1)}
          className="text-sm px-3 py-2 rounded-[14px] border-2 w-full sm:w-24"
          style={{ borderColor: "var(--ink)", color: "var(--ink)", background: "var(--surface)" }}
          title="Expires in (days)"
        />
        <span className="text-sm whitespace-nowrap" style={{ color: "var(--ink-dim)" }}>day(s)</span>
      </div>
        <button
          onClick={handleInvite}
          disabled={!roundId || !email || busy}
          className="px-4 py-2 rounded-full text-sm font-semibold disabled:opacity-40 transition-opacity"
          style={{ background: "var(--ink)", color: "var(--c-lime)" }}
        >
          {busy ? "Sending…" : "Send invite"}
        </button>
      </div>
      {error && <p className="text-sm mt-3" style={{ color: "var(--danger)" }}>{error}</p>}
    </Card>

    <Card
      tour="ent-bulk"
      title="Bulk invite candidates"
      subtitle="One email per line, or separated by commas"
    >
      <div className="space-y-3">
        <select
          value={roundId}
          onChange={(e) => setRoundId(e.target.value ? Number(e.target.value) : "")}
          disabled={rounds.length === 0}
          className="text-sm px-3 py-2 rounded-[14px] border-2 disabled:opacity-40 w-full sm:w-auto"
          style={{ borderColor: "var(--ink)", color: "var(--ink)", background: "var(--surface)" }}
        >
          <option value="">Select round…</option>
          {rounds.map((r) => (
            <option key={r.id} value={r.id}>
              {r.roleTitle} — {r.title}
            </option>
          ))}
        </select>
        <textarea
          placeholder={"candidate1@email.com\ncandidate2@email.com"}
          value={bulkEmails}
          onChange={(e) => setBulkEmails(e.target.value)}
          rows={5}
          className="text-sm px-3 py-2 rounded-[14px] border-2 w-full resize-y"
          style={{ borderColor: "var(--ink)", color: "var(--ink)", background: "var(--surface)" }}
        />
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-2 w-full sm:w-auto">
            <input
              type="number"
              min={1}
              value={expiresInDays}
              onChange={(e) => setExpiresInDays(Number(e.target.value) || 1)}
              className="text-sm px-3 py-2 rounded-[14px] border-2 w-full sm:w-24"
              style={{ borderColor: "var(--ink)", color: "var(--ink)", background: "var(--surface)" }}
              title="Expires in (days)"
            />
            <span className="text-sm whitespace-nowrap" style={{ color: "var(--ink-dim)" }}>day(s)</span>
          </div>
          <button
            onClick={handleBulkInvite}
            disabled={!roundId || bulkCount === 0 || bulkBusy}
            className="px-4 py-2 rounded-full text-sm font-semibold disabled:opacity-40 transition-opacity"
            style={{ background: "var(--ink)", color: "var(--c-lime)" }}
          >
            {bulkBusy ? "Sending…" : `Send ${bulkCount > 0 ? bulkCount : ""} invite${bulkCount === 1 ? "" : "s"}`}
          </button>
        </div>
        {bulkSummary && <p className="text-sm" style={{ color: "var(--success)" }}>{bulkSummary}</p>}
      </div>
    </Card>
    </>
  );
}

// The full report panel is only downloaded when a recruiter opens a report
// (or hovers "View full report", which starts the download early).
const loadReportPanel = () => import("./InterviewReportPanel");
const InterviewReportPanel = dynamic(loadReportPanel, { ssr: false, loading: () => null });

// An opened row: a short summary. The long sections (question by question,
// excerpts, improvement areas, topics) are in the report panel.
function CandidateDetail({ invite, detail, onRetryDetail, onOpenReport, onQueued, onInviteChanged }: {
  invite: OrgCandidateInvite;
  detail?: InviteDetailEntry;
  onRetryDetail: () => void;
  onOpenReport: () => void;
  onQueued: (id: number) => void;
  onInviteChanged: (row: OrgCandidateInvite) => void;
}) {
  const completed = invite.session_status === "completed";
  // Submitted but without a report (being scored, or scoring failed): the
  // transcript is still there to read.
  const awaitingReport = invite.session_status === "scoring";
  const questions = invite.insights?.questions ?? [];
  const tally = questionTally(questions);
  const onAnswered = answeredScore(questions);
  const byTopic = topicSummary(questions);
  const topicsCovered = invite.insights?.topics ?? [];
  const hasScores = !!invite.scores && Object.keys(invite.scores).length > 0;

  return (
    <div className="px-4 pb-5 pt-1">
      <div className="rounded-xl p-4 space-y-4" style={{ background: "var(--color-paper-2)", border: "2px solid var(--ink)" }}>
        {invite.candidate_status === "finished" && (
          <dl>
            <dt className="text-xs font-bold mb-1" style={{ color: "var(--ink-faint)" }}>
              Reason for ending the interview
            </dt>
            <dd className="text-sm" style={{ color: "var(--ink)" }}>{invite.end_reason ?? "Not recorded"}</dd>
          </dl>
        )}
        <AssessmentNotice invite={invite} onQueued={onQueued} />

        {hasScores && completed ? (
          <ScoreSummary scores={invite.scores} provisional={invite.scoring_provisional} />
        ) : !invite.scoring_error && (
          <p className="text-sm" style={{ color: "var(--ink-faint)" }}>
            {awaitingReport ? "Assessment in progress. Results will appear here." : invite.candidate_status === "finished"
              ? "No assessment is available for this interview."
              : "The candidate has not submitted the interview."}
          </p>
        )}

        {awaitingReport && (
          <button
            type="button"
            onClick={onOpenReport}
            onMouseEnter={loadReportPanel}
            onFocus={loadReportPanel}
            className="rounded-full px-4 py-2 text-sm font-semibold hover:opacity-90"
            style={{ background: "var(--ink)", color: "var(--page)" }}
          >
            Read the transcript →
          </button>
        )}

        {detail === "loading" && (
          <p className="text-sm" style={{ color: "var(--ink-faint)" }}>Loading the assessment…</p>
        )}
        {detail === "failed" && (
          <p className="text-sm" style={{ color: "var(--ink-dim)" }}>
            Could not load the full assessment.{" "}
            <button type="button" className="underline" onClick={onRetryDetail}>Try again</button>
          </p>
        )}

        {invite.feedback && invite.insights?.provisional?.reason !== "ai_unavailable" && (
          <div>
            <p className="text-xs font-bold mb-2" style={{ color: "var(--ink-faint)" }}>
              AI suggestion
            </p>
            <p className="text-sm whitespace-pre-line line-clamp-3" style={{ color: "var(--ink)" }}>{invite.feedback}</p>
          </div>
        )}

        {invite.email_delivery === "failed" && (
          <p className="text-sm" style={{ color: "var(--warn)" }}>
            Invite email could not be delivered. Copy the invite link to share it.
          </p>
        )}

        {completed && (
          // A compact take on the report; the per-question detail is in the panel.
          <div className="space-y-3 pt-4" style={{ borderTop: "1px solid var(--border)" }}>
            {tally && (
              <div>
                <p className="text-xs font-bold mb-1" style={{ color: "var(--ink-faint)" }}>
                  Question by question
                </p>
                <p className="text-sm" style={{ color: "var(--ink-dim)" }}>{tally}</p>
                {onAnswered && (
                  <p className="text-sm mt-1" style={{ color: "var(--ink)" }}>
                    Score on answered questions:{" "}
                    <span className="font-semibold tabular-nums" style={{ color: scoreTone(onAnswered.average) }}>{onAnswered.average}/10</span>
                    <span style={{ color: "var(--ink-faint)" }}> · {onAnswered.answered} of {questions.length} answered</span>
                  </p>
                )}
              </div>
            )}
            {byTopic.length > 0 && (
              <div>
                <p className="text-xs font-semibold mb-1.5" style={{ color: "var(--ink)" }}>
                  By topic <span className="font-normal" style={{ color: "var(--ink-faint)" }}>· weakest first</span>
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {byTopic.map((topic) => (
                    <span
                      key={topic.name}
                      className="text-xs px-2 py-1 rounded-md tabular-nums"
                      style={{ background: "var(--surface)", border: "2px solid var(--ink)", color: "var(--ink-dim)" }}
                    >
                      {topic.name} <span className="font-semibold" style={{ color: scoreTone(topic.average) }}>{topic.average}</span>
                    </span>
                  ))}
                </div>
              </div>
            )}
            {topicsCovered.length > 0 && (
              <div>
                <p className="text-xs font-semibold mb-1.5" style={{ color: "var(--ink)" }}>Topics covered</p>
                <div className="flex flex-wrap gap-1.5">
                  {topicsCovered.map((topic, i) => (
                    <span
                      key={i}
                      title={topic.note}
                      className="text-xs px-2.5 py-1 rounded-full"
                      style={{ background: "var(--surface)", border: "2px solid var(--ink)", color: "var(--ink-dim)" }}
                    >
                      {topic.name} · {topic.score}/10
                    </span>
                  ))}
                </div>
              </div>
            )}
            <div className="flex flex-wrap items-center justify-between gap-3">
              <DecisionBar invite={invite} onChanged={onInviteChanged} />
              <button
                type="button"
                onClick={onOpenReport}
                onMouseEnter={loadReportPanel}
                onFocus={loadReportPanel}
                className="rounded-full px-4 py-2 text-sm font-semibold hover:opacity-90"
                style={{ background: "var(--ink)", color: "var(--page)" }}
              >
                View full report →
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

type InterviewStage = "all" | OrgCandidateInvite["candidate_status"];
type SortKey = "recent" | "candidate" | "role" | "status" | "score" | "duration" | "decision" | "expires";
type SortDir = "asc" | "desc";
type InterviewSort = { key: SortKey; dir: SortDir };

const DEFAULT_SORT: InterviewSort = { key: "recent", dir: "desc" };
// The direction a column sorts in on its first click: scores best-first,
// everything else A–Z / soonest-first.
const FIRST_DIR: Record<SortKey, SortDir> = {
  recent: "desc", candidate: "asc", role: "asc", status: "asc", score: "desc", duration: "desc", decision: "asc", expires: "asc",
};
const isSortKey = (key: string): key is SortKey => key in FIRST_DIR;
const SORT_OPTIONS: { value: string; label: string }[] = [
  { value: "recent-desc", label: "Newest first" },
  { value: "recent-asc", label: "Oldest first" },
  { value: "candidate-asc", label: "Candidate (A–Z)" },
  { value: "candidate-desc", label: "Candidate (Z–A)" },
  { value: "role-asc", label: "Role (A–Z)" },
  { value: "role-desc", label: "Role (Z–A)" },
  { value: "status-asc", label: "Status" },
  { value: "status-desc", label: "Status (reversed)" },
  { value: "score-desc", label: "Score (highest first)" },
  { value: "score-asc", label: "Score (lowest first)" },
  { value: "duration-desc", label: "Duration (longest first)" },
  { value: "duration-asc", label: "Duration (shortest first)" },
  { value: "decision-asc", label: "Decision (selected first)" },
  { value: "decision-desc", label: "Decision (rejected first)" },
  { value: "expires-asc", label: "Expires (soonest first)" },
  { value: "expires-desc", label: "Expires (latest first)" },
];
// Selected first, then undecided, then rejected.
const DECISION_ORDER: Record<InviteDecision, number> = { selected: 0, "": 1, rejected: 2 };
type DecisionFilter = "all" | "selected" | "rejected" | "undecided";
const DECISION_FILTERS: { value: DecisionFilter; label: string }[] = [
  { value: "all", label: "All decisions" },
  { value: "selected", label: "Selected" },
  { value: "rejected", label: "Rejected" },
  { value: "undecided", label: "Undecided (finished)" },
];
function matchesDecision(invite: OrgCandidateInvite, filter: DecisionFilter) {
  if (filter === "all") return true;
  if (filter === "undecided") return invite.session_status === "completed" && !invite.decision;
  return invite.decision === filter;
}

const STATUS_ORDER: Record<OrgCandidateInvite["candidate_status"], number> = { live: 0, pending: 1, finished: 2, expired: 3 };

function compareInvites(a: OrgCandidateInvite, b: OrgCandidateInvite, { key, dir }: InterviewSort) {
  // Invites with no score (or no duration) always go last, whichever way they are sorted.
  if (key === "score" || key === "duration") {
    const first = key === "score" ? a.scores?.overall : a.duration_seconds;
    const second = key === "score" ? b.scores?.overall : b.duration_seconds;
    if (first == null) return second == null ? 0 : 1;
    if (second == null) return -1;
    // A provisional (automatic) score is never ranked among the AI-graded ones.
    if (key === "score" && !!a.scoring_provisional !== !!b.scoring_provisional) return a.scoring_provisional ? 1 : -1;
    return dir === "desc" ? second - first : first - second;
  }
  let result = 0;
  if (key === "recent") result = a.created_at.localeCompare(b.created_at) || a.id - b.id;
  else if (key === "decision") result = DECISION_ORDER[a.decision || ""] - DECISION_ORDER[b.decision || ""];
  else if (key === "candidate") result = a.candidate_email.localeCompare(b.candidate_email);
  else if (key === "role") result = `${a.role_title} ${a.round_title}`.localeCompare(`${b.role_title} ${b.round_title}`);
  else if (key === "status") result = STATUS_ORDER[a.candidate_status] - STATUS_ORDER[b.candidate_status];
  else if (key === "expires") result = a.expires_at.localeCompare(b.expires_at);
  return dir === "asc" ? result : -result;
}

// The table's filters live in sessionStorage so they survive going to
// "Watch live" (or any other page) and coming back, for this browser tab.
const INVITES_VIEW_KEY = "ix_ent_interviews_view";
type InvitesView = { stage: InterviewStage; decision: DecisionFilter; sort: InterviewSort; query: string; page: number; pageSize: number };

function loadInvitesView(): Partial<InvitesView> {
  if (typeof window === "undefined") return {};
  try {
    const saved = JSON.parse(sessionStorage.getItem(INVITES_VIEW_KEY) ?? "{}");
    const view: Partial<InvitesView> = {};
    if (saved.stage === "all" || saved.stage in STATUS_STYLE) view.stage = saved.stage;
    if (DECISION_FILTERS.some((option) => option.value === saved.decision)) view.decision = saved.decision;
    if (saved.sort?.key in FIRST_DIR && (saved.sort.dir === "asc" || saved.sort.dir === "desc")) view.sort = saved.sort;
    if (typeof saved.query === "string") view.query = saved.query;
    if (Number.isInteger(saved.page) && saved.page > 0) view.page = saved.page;
    if (Number.isInteger(saved.pageSize) && saved.pageSize > 0) view.pageSize = saved.pageSize;
    return view;
  } catch {
    return {};
  }
}

// Used only if the dashboard response has no interview_columns (an older backend).
function defaultInterviewColumns(liveCameraEnabled: boolean): OrgTableColumn[] {
  return [
    { key: "candidate", label: "Candidate", sortable: true, width: "1.4fr" },
    { key: "role", label: "Role / round", sortable: true, width: "1.4fr" },
    { key: "status", label: "Status", sortable: true, width: "100px" },
    { key: "score", label: "Score", sortable: true, width: "80px" },
    ...(liveCameraEnabled ? [{ key: "live_view", label: "Live view", sortable: false, width: "110px" }] : []),
    { key: "expires", label: "Expires", sortable: true, width: "90px", align: "right" as const },
  ];
}

// The score (tagged Provisional when it is an automatic estimate), or why
// there isn't one yet: still being graded, or grading failed (with a retry
// right in the row, no need to open it). `textOnly` is for places already
// inside a button (the mobile card), where Retry would be a nested button:
// there it says "Scoring failed" and the retry stays in the opened card.
function ScoreCell({ invite, onQueued, className = "", textOnly = false }: {
  invite: OrgCandidateInvite;
  onQueued: (id: number) => void;
  className?: string;
  textOnly?: boolean;
}) {
  const score = invite.session_status === "completed" ? formatScores(invite.scores) : null;
  if (invite.session_status === "scoring" && !invite.scoring_error) {
    return <span className={`text-xs italic${className}`} style={{ color: "var(--ink-faint)" }}>Scoring…</span>;
  }
  if (score) {
    return (
      <span className={`inline-flex flex-col items-start gap-0.5 text-sm tabular-nums${className}`} style={{ color: "var(--ink-dim)" }}>
        {score}
        {invite.scoring_provisional && (
          <span
            className="rounded px-1.5 py-0.5 text-[10px] font-semibold leading-none"
            style={{ background: "#fff0cf", color: "#83500c" }}
            title="Automatic estimate: AI grading failed. Open the row to retry."
          >
            Provisional
          </span>
        )}
      </span>
    );
  }
  if (invite.session_status !== "scoring") {
    return <span className={`text-sm tabular-nums${className}`} style={{ color: "var(--ink-dim)" }}>—</span>;
  }
  if (textOnly) {
    return <span className={`text-xs${className}`} style={{ color: "var(--danger)" }}>Scoring failed</span>;
  }
  return (
    <span className={`inline-flex flex-col items-start gap-0.5 text-xs leading-tight${className}`} style={{ color: "var(--danger)" }}>
      Scoring failed
      <RetryLink invite={invite} onQueued={onQueued} />
    </span>
  );
}

// The table cell's compact Retry (a link, not the pill button).
function RetryLink({ invite, onQueued }: { invite: OrgCandidateInvite; onQueued: (id: number) => void }) {
  const [retry, setRetry] = useState<"idle" | "sending" | "failed">("idle");
  const retryAssessment = async (e: React.MouseEvent) => {
    e.stopPropagation();
    setRetry("sending");
    try {
      await organizations.retryAssessment(invite.id);
      setRetry("idle");
      onQueued(invite.id);
    } catch {
      setRetry("failed");
    }
  };
  return (
    <button
      type="button"
      onClick={retryAssessment}
      onKeyDown={(e) => e.stopPropagation()}
      disabled={retry === "sending"}
      className="font-semibold underline disabled:opacity-40"
      aria-label={`Retry the assessment for ${invite.candidate_email}`}
    >
      {retry === "sending" ? "Retrying…" : retry === "failed" ? "Retry failed, try again" : "Retry"}
    </button>
  );
}

// One cell of the Interviews table for a column the backend sent. Known keys
// get their own rendering; any other key shows that field of the invite as text.
function InviteCell({ column, invite, isOpen, onQueued }: {
  column: OrgTableColumn;
  invite: OrgCandidateInvite;
  isOpen: boolean;
  onQueued: (id: number) => void;
}) {
  const right = column.align === "right" ? " text-right" : "";
  switch (column.key) {
    case "candidate":
      return (
        <span className={`text-sm truncate flex items-center gap-1.5${right}`} style={{ color: "var(--ink)" }}>
          <span
            className="text-xs transition-transform duration-200"
            style={{ color: "var(--ink-faint)", transform: isOpen ? "rotate(90deg)" : "none" }}
          >
            ▸
          </span>
          {invite.candidate_email}
        </span>
      );
    case "role":
      return <span className={`text-sm truncate${right}`} style={{ color: "var(--ink-dim)" }}>{invite.role_title} — {invite.round_title}</span>;
    case "status":
      return <StatusBadge status={invite.candidate_status} />;
    case "score":
      return <ScoreCell invite={invite} onQueued={onQueued} className={right} />;
    case "duration":
      return (
        <span className={`text-sm tabular-nums${right}`} style={{ color: "var(--ink-dim)" }}>
          {invite.duration_seconds != null ? formatDuration(invite.duration_seconds) : "—"}
        </span>
      );
    case "live_view":
      return (
        <span className={right.trim() || undefined}>
          {invite.candidate_status === "live" && invite.session ? (
            <Link
              href={`/enterprise/live/${invite.session}`}
              onClick={(e) => e.stopPropagation()}
              className="text-xs font-semibold px-2.5 py-1 rounded-full"
              style={{ background: "var(--ink)", color: "var(--c-lime)" }}
            >
              Watch live
            </Link>
          ) : (
            <span className="text-xs" style={{ color: "var(--ink-faint)" }}>—</span>
          )}
        </span>
      );
    case "decision":
      return <DecisionBadge decision={invite.decision} />;
    case "expires":
      return <span className={`text-xs${right}`} style={{ color: "var(--ink-faint)" }}>{formatDate(invite.expires_at)}</span>;
    default: {
      const value = (invite as unknown as Record<string, unknown>)[column.key];
      return (
        <span className={`text-sm truncate${right}`} style={{ color: "var(--ink-dim)" }}>
          {value == null || value === "" ? "—" : String(value)}
        </span>
      );
    }
  }
}

function SortHeader({ label, column, sort, onSort, align }: {
  label: string;
  column: SortKey;
  sort: InterviewSort;
  onSort: (key: SortKey) => void;
  align?: "right";
}) {
  const active = sort.key === column;
  return (
    <button
      type="button"
      onClick={() => onSort(column)}
      aria-label={`Sort by ${label}${active ? (sort.dir === "asc" ? ", ascending" : ", descending") : ""}`}
      className={`flex items-center gap-1 hover:opacity-80 ${align === "right" ? "justify-self-end" : "justify-self-start"}`}
      style={{ color: active ? "var(--c-lime)" : "var(--color-night-dim)" }}
    >
      {label}
      <span aria-hidden className="text-[9px]" style={{ opacity: active ? 1 : 0.35 }}>
        {active ? (sort.dir === "asc" ? "▲" : "▼") : "↕"}
      </span>
    </button>
  );
}

// "Download shortlist": the Selected candidates as a CSV the backend builds
// (organizations.invites.exportShortlist), for every round or one.
function ShortlistExport({ invites, rounds }: { invites: OrgCandidateInvite[]; rounds: { id: number; label: string }[] }) {
  const [round, setRound] = useState<number | "">("");
  const [state, setState] = useState<"idle" | "busy" | "failed">("idle");
  const selected = invites.filter(
    (invite) => invite.decision === "selected" && invite.session_status === "completed" && (round === "" || invite.round === round)
  ).length;
  const download = async () => {
    setState("busy");
    try {
      await organizations.invites.exportShortlist(round === "" ? undefined : round);
      setState("idle");
    } catch {
      setState("failed");
    }
  };
  return (
    <div data-tour="ent-export" className="flex flex-wrap items-center gap-2">
      <select
        aria-label="Round to download"
        value={round}
        onChange={(e) => setRound(e.target.value === "" ? "" : Number(e.target.value))}
        className="max-w-[200px] rounded-full border-2 px-3 py-2 text-sm"
        style={{ background: "var(--surface)", borderColor: "var(--ink)", color: "var(--ink)" }}
      >
        <option value="">All rounds</option>
        {rounds.map((option) => (
          <option key={option.id} value={option.id}>{option.label}</option>
        ))}
      </select>
      <button
        type="button"
        onClick={download}
        disabled={selected === 0 || state === "busy"}
        title={selected === 0 ? "Select candidates first: only Selected candidates are in the shortlist." : undefined}
        className="shrink-0 rounded-full px-4 py-2 text-sm font-semibold disabled:opacity-40"
        style={{ border: "1px solid var(--ink)", color: "var(--ink)" }}
      >
        {state === "busy" ? "Preparing…" : `Download shortlist (${selected}) · CSV`}
      </button>
      {state === "failed" && <span role="alert" className="text-xs" style={{ color: "var(--danger)" }}>Download failed. Try again.</span>}
    </div>
  );
}

function InvitesTable({ invites, columns, rounds, liveCameraEnabled, onQueued, onInviteChanged }: {
  invites: OrgCandidateInvite[];
  columns?: OrgTableColumn[];
  rounds: { id: number; label: string }[];
  liveCameraEnabled: boolean;
  onQueued: (id: number) => void;
  onInviteChanged: (row: OrgCandidateInvite) => void;
}) {
  const [saved] = useState(loadInvitesView);
  const [stage, setStage] = useState<InterviewStage>(saved.stage ?? "all");
  const [decision, setDecision] = useState<DecisionFilter>(saved.decision ?? "all");
  const [sort, setSort] = useState<InterviewSort>(saved.sort ?? DEFAULT_SORT);
  const visibleInvites = useMemo(() => {
    const filtered = invites.filter((invite) =>
      (stage === "all" || invite.candidate_status === stage) && matchesDecision(invite, decision));
    // The API already returns newest first.
    if (sort.key === "recent" && sort.dir === "desc") return filtered;
    return [...filtered].sort((a, b) => compareInvites(a, b, sort));
  }, [invites, stage, decision, sort]);
  const search = useSearchAndPaginate(
    visibleInvites,
    (inv) => `${inv.candidate_email} ${inv.role_title} ${inv.round_title} ${inv.candidate_status}`,
    { pageSize: saved.pageSize ?? 25, initialQuery: saved.query, initialPage: saved.page }
  );
  useEffect(() => {
    const view: InvitesView = { stage, decision, sort, query: search.query, page: search.page, pageSize: search.pageSize };
    try {
      sessionStorage.setItem(INVITES_VIEW_KEY, JSON.stringify(view));
    } catch {
      // Storage full or blocked: the filters just won't be remembered.
    }
  }, [stage, decision, sort, search.query, search.page, search.pageSize]);
  const sortBy = (key: SortKey) => {
    setSort((current) =>
      current.key === key
        ? { key, dir: current.dir === "asc" ? "desc" : "asc" }
        : { key, dir: FIRST_DIR[key] }
    );
    search.setPage(1);
  };
  const [expandedId, setExpandedId] = useState<number | null>(null);

  // The open report lives in the URL (?report=<id>): shareable, and Back closes it.
  const router = useRouter();
  const pathname = usePathname();
  const reportParam = useSearchParams().get("report");
  const reportId = reportParam && /^\d{1,18}$/.test(reportParam) ? Number(reportParam) : null;
  const openedHere = useRef(false);
  const openReport = (id: number) => {
    openedHere.current = true;
    router.push(`${pathname}?report=${id}`, { scroll: false });
  };
  const closeReport = () => {
    // Opened from this table: step back so Back/Forward stay natural. Arrived
    // on a shared link: just drop the parameter rather than leaving the app.
    if (openedHere.current) {
      openedHere.current = false;
      router.back();
    } else {
      router.replace(pathname, { scroll: false });
    }
  };

  // Feedback and insights load the first time a finished row is opened (or
  // its report), from one cache shared by the row and the panel.
  const details = useInviteDetails([expandedId, reportId], invites);
  const detailProps = (inv: OrgCandidateInvite) => ({
    invite: mergeInvite(inv, details.get(inv.id)) ?? inv,
    detail: details.get(inv.id),
    onRetryDetail: () => details.retry(inv.id),
    onOpenReport: () => openReport(inv.id),
    onQueued,
    onInviteChanged,
  });
  // "All stages" shows every column; a stage filter drops the ones the backend
  // marks as not applying to it (e.g. Duration for live or pending invites).
  const tableColumns = (columns ?? defaultInterviewColumns(liveCameraEnabled)).filter(
    (column) => stage === "all" || !column.stages || column.stages.includes(stage)
  );
  const gridColumns = tableColumns.map((column) => column.width || "1fr").join(" ");

  return (
    <>
    <Card
      tour="ent-candidates"
      title="Invited candidates"
      subtitle={`${invites.length} round invite(s) sent`}
      action={
        <div className="flex flex-wrap items-center justify-end gap-2">
          <ShortlistExport invites={invites} rounds={rounds} />
          <Link
            href="/enterprise/candidate"
            data-tour="ent-invite-link"
            className="shrink-0 text-sm font-semibold px-4 py-2 rounded-full hover:opacity-90"
            style={{ background: "var(--ink)", color: "var(--page)" }}
          >
            + Invite candidates
          </Link>
        </div>
      }
    >
      {invites.length === 0 ? (
        <p className="text-sm" style={{ color: "var(--ink-faint)" }}>
          No candidates invited yet.{" "}
          <Link href="/enterprise/candidate" className="underline" style={{ color: "var(--ink)" }}>
            Invite your first candidate
          </Link>
          .
        </p>
      ) : (
        <>
          <input
            type="text"
            aria-label="Search invited candidates"
            value={search.query}
            onChange={(e) => search.setQuery(e.target.value)}
            placeholder="Search by candidate, role, or round…"
            className="ui-input !rounded-full mb-4"
          />
          <div className="mb-4 flex flex-wrap items-center gap-x-4 gap-y-2">
            <label className="flex items-center gap-2 text-sm" style={{ color: "var(--ink)" }}>
              Stage
              <select
                value={stage}
                onChange={(e) => { setStage(e.target.value as InterviewStage); search.setPage(1); }}
                className="rounded-full border-2 px-3.5 py-1.5 font-bold"
                style={{ background: "var(--surface)", borderColor: "var(--ink)" }}
              >
                <option value="all">All stages</option>
                {Object.entries(STATUS_STYLE).map(([value, { label }]) => (
                  <option key={value} value={value}>{label}</option>
                ))}
              </select>
            </label>
            <label data-tour="ent-decide" className="flex items-center gap-2 text-sm" style={{ color: "var(--ink)" }}>
              Decision
              <select
                value={decision}
                onChange={(e) => { setDecision(e.target.value as DecisionFilter); search.setPage(1); }}
                className="rounded-full border-2 px-3.5 py-1.5 font-bold"
                style={{ background: "var(--surface)", borderColor: "var(--ink)" }}
              >
                {DECISION_FILTERS.map((option) => (
                  <option key={option.value} value={option.value}>{option.label}</option>
                ))}
              </select>
            </label>
            <label className="flex items-center gap-2 text-sm" style={{ color: "var(--ink)" }}>
              Sort by
              <select
                value={`${sort.key}-${sort.dir}`}
                onChange={(e) => {
                  const [key, dir] = e.target.value.split("-") as [SortKey, SortDir];
                  setSort({ key, dir });
                  search.setPage(1);
                }}
                className="rounded-full border-2 px-3.5 py-1.5 font-bold"
                style={{ background: "var(--surface)", borderColor: "var(--ink)" }}
              >
                {SORT_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value}>{option.label}</option>
                ))}
              </select>
            </label>
          </div>

          {search.results.length === 0 ? (
            <p className="text-sm" style={{ color: "var(--ink-dim)" }}>No candidates match the current filters.</p>
          ) : (
            <div className="hidden xl:block rounded-[18px] overflow-hidden" style={{ border: "2px solid var(--ink)" }}>
              <div
                className="grid text-[12.5px] px-[22px] py-3 font-bold"
                style={{
                  gridTemplateColumns: gridColumns,
                  background: "var(--ink)",
                  color: "var(--c-lime)",
                }}
              >
                {tableColumns.map((column) =>
                  column.sortable && isSortKey(column.key) ? (
                    <SortHeader key={column.key} label={column.label} column={column.key} sort={sort} onSort={sortBy} align={column.align} />
                  ) : (
                    <span key={column.key} className={column.align === "right" ? "text-right" : undefined}>{column.label}</span>
                  )
                )}
              </div>
              {search.results.map((inv, i) => {
                const isOpen = expandedId === inv.id;
                return (
                  <div
                    key={inv.id}
                    className="dash-row"
                    style={{
                      borderBottom: i < search.results.length - 1 ? "1px solid var(--border)" : "none",
                    }}
                  >
                    <div
                      role="button"
                      aria-expanded={isOpen}
                      tabIndex={0}
                      onClick={() => setExpandedId(isOpen ? null : inv.id)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          setExpandedId(isOpen ? null : inv.id);
                        }
                      }}
                      className="w-full grid items-center px-[22px] py-3.5 text-left cursor-pointer"
                      style={{ gridTemplateColumns: gridColumns }}
                    >
                      {tableColumns.map((column) => (
                        <InviteCell key={column.key} column={column} invite={inv} isOpen={isOpen} onQueued={onQueued} />
                      ))}
                    </div>
                    {/* Only the open row renders its detail; collapsed rows carry none. */}
                    {isOpen && (
                      <div className="fade-up">
                        <CandidateDetail {...detailProps(inv)} />
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {search.results.length > 0 && (
            <div className="xl:hidden space-y-3">
              {search.results.map((inv) => {
                const isOpen = expandedId === inv.id;
                return (
                  <div key={inv.id} className="ui-card-flat p-4">
                    <button
                      onClick={() => setExpandedId(isOpen ? null : inv.id)}
                      className="w-full text-left"
                    >
                      <div className="flex items-start justify-between gap-3">
                        <span className="text-sm font-medium break-all" style={{ color: "var(--ink)" }}>{inv.candidate_email}</span>
                        <StatusBadge status={inv.candidate_status} />
                      </div>
                      <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs" style={{ color: "var(--ink-dim)" }}>
                        <span>{inv.role_title} — {inv.round_title}</span>
                        <span className="inline-flex gap-1">Score: <ScoreCell invite={inv} onQueued={onQueued} textOnly /></span>
                        {inv.duration_seconds != null && <span>Duration: {formatDuration(inv.duration_seconds)}</span>}
                        <span>Expires {formatDate(inv.expires_at)}</span>
                      </div>
                    </button>
                    {liveCameraEnabled && inv.candidate_status === "live" && inv.session && (
                      <Link
                        href={`/enterprise/live/${inv.session}`}
                        className="inline-flex mt-3 text-xs font-semibold px-3 py-1.5 rounded-full"
                        style={{ background: "var(--ink)", color: "var(--c-lime)" }}
                      >
                        Watch live
                      </Link>
                    )}
                    {isOpen && <CandidateDetail {...detailProps(inv)} />}
                  </div>
                );
              })}
            </div>
          )}

          {!search.isSearching && (
            <PaginationControls
              page={search.page}
              totalPages={search.totalPages}
              onChange={search.setPage}
              pageSize={search.pageSize}
              onPageSizeChange={search.setPageSize}
              totalItems={search.matchCount}
            />
          )}
        </>
      )}
    </Card>
    {reportId != null && (
      <InterviewReportPanel
        invite={mergeInvite(invites.find((invite) => invite.id === reportId), details.get(reportId))}
        entry={details.get(reportId)}
        onClose={closeReport}
        onRetry={() => details.retry(reportId)}
        onInviteChanged={onInviteChanged}
        onQueued={onQueued}
      />
    )}
    </>
  );
}

/* Loading state mirrors the dashboard's: a shimmer of the real layout for the
   view being loaded, rather than a bare "Loading…" line, so the page doesn't
   jump when the data lands. */
type EnterpriseView = "overview" | "candidate" | "interviews" | "questions";

function EnterpriseSkeleton({ view }: { view: EnterpriseView }) {
  return (
    <div className="fade-up">
      {view === "overview" && (
        <div className="flex flex-wrap items-start justify-between gap-4 mb-8">
          <div>
            <Skeleton className="h-3 w-40 rounded mb-2.5" />
            <Skeleton className="h-7 w-56 rounded-lg" />
          </div>
          <div className="flex items-center gap-2">
            <Skeleton className="h-6 w-20 rounded-full" />
            <Skeleton className="h-6 w-16 rounded-full" />
          </div>
        </div>
      )}

      {(view === "overview" || view === "candidate") && (
        <div
          className="rounded-2xl px-5 py-4 mb-6"
          style={{ background: "var(--surface)", border: "2px solid var(--ink)" }}
        >
          <div className="flex items-center justify-between mb-2.5">
            <Skeleton className="h-4 w-32 rounded" />
            <Skeleton className="h-4 w-24 rounded" />
          </div>
          <Skeleton className="h-2 w-full rounded-full" />
        </div>
      )}

      {view === "overview" && (
        <>
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-4 mb-8">
            {[1, 2, 3, 4, 5].map((n) => (
              <div
                key={n}
                className="rounded-2xl px-4 py-4"
                style={{ background: "var(--surface)", border: "2px solid var(--ink)" }}
              >
                <Skeleton className="h-7 w-12 rounded-lg mb-2" />
                <Skeleton className="h-3 w-20 rounded" />
              </div>
            ))}
          </div>
          <div className="grid grid-cols-1 gap-3.5 lg:grid-cols-2">
            <Skeleton className="h-36 w-full rounded-[24px]" />
            <Skeleton className="h-36 w-full rounded-[16px]" />
          </div>
        </>
      )}

      {view !== "overview" && (
        <div className="space-y-6">
          {[1, 2].map((n) => (
            <div
              key={n}
              className="rounded-3xl overflow-hidden"
              style={{ background: "var(--surface)", border: "2px solid var(--ink)" }}
            >
              <div className="px-6 py-5" style={{ borderBottom: "1px solid var(--border)" }}>
                <Skeleton className="h-4 w-36 rounded mb-2" />
                <Skeleton className="h-3 w-52 rounded" />
              </div>
              <div className="px-6 py-5 space-y-3">
                <Skeleton className="h-10 w-full rounded-xl" />
                <Skeleton className="h-10 w-full rounded-xl" />
                <Skeleton className="h-10 w-3/4 rounded-xl" />
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function EnterprisePageContent({ view = "overview" }: { view?: EnterpriseView }) {
  const [dashboard, setDashboard] = useState<OrgDashboard | null>(null);
  // Only the Interviews tab shows invites, so only it fetches them.
  const [invites, setInvites] = useState<OrgCandidateInvite[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [notMember, setNotMember] = useState(false);
  const [error, setError] = useState("");

  const load = () => {
    setLoading(true);
    Promise.all([
      organizations.dashboard(),
      view === "interviews" ? organizations.invites.list() : Promise.resolve(null),
    ])
      .then(([d, inv]) => {
        setDashboard(d);
        if (inv) setInvites(inv);
        trackEvent("enterprise_dashboard_viewed", {
          organization_id: d.organization.id,
        });
      })
      .catch((err) => {
        if (err instanceof ApiError && err.status === 404) {
          setNotMember(true);
        } else {
          setError(err instanceof ApiError ? err.detail : "Could not load your organization.");
        }
      })
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Rows still changing: live interviews and assessments being scored. Only
  // these are polled, not the whole table.
  const pollIds = useMemo(
    () => (invites ?? [])
      .filter((invite) => invite.candidate_status === "live" ||
        (invite.session_status === "scoring" && !invite.scoring_error))
      .slice(0, 200)
      .map((invite) => invite.id)
      .join(","),
    [invites]
  );

  useEffect(() => {
    if (view !== "interviews" || !pollIds) return;
    const ids = pollIds.split(",").map(Number);
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function poll() {
      try {
        const latest = await organizations.invites.list({ ids, signal: controller.signal });
        if (controller.signal.aborted) return;
        const byId = new Map(latest.map((invite) => [invite.id, invite]));
        setInvites((current) => current && current.map((invite) => byId.get(invite.id) ?? invite));
      } catch {
        // Preserve the visible results and retry after a temporary network failure.
      } finally {
        if (!controller.signal.aborted) timer = setTimeout(poll, 5000);
      }
    }
    timer = setTimeout(poll, 5000);
    return () => { controller.abort(); clearTimeout(timer); };
  }, [view, pollIds]);

  // A saved Select / Reject (or its optimistic version): replace that row.
  function inviteChanged(row: OrgCandidateInvite) {
    setInvites((current) => current && current.map((invite) => invite.id === row.id ? { ...invite, ...row } : invite));
  }

  // The row moves to "scoring", which adds it to pollIds and restarts polling.
  function assessmentQueued(id: number) {
    setInvites((current) => current && current.map((invite) => invite.id === id
      ? { ...invite, session_status: "scoring", scoring_error: "", scoring_provisional: false, scores: null } : invite));
  }

  // Only offer the recruiter tour to members of an organization.
  useTourReady("enterprise", !!dashboard);

  const quotaUsed = dashboard?.organization.candidates_used ?? 0;
  const quotaTotal = dashboard?.organization.candidate_quota ?? 0;
  const quotaPct = quotaTotal > 0 ? Math.min(100, Math.round((quotaUsed / quotaTotal) * 100)) : 0;
  const quotaTone = quotaPct >= 90 ? "var(--danger)" : quotaPct >= 70 ? "#B8862F" : "var(--success)";

  const counts = dashboard?.invite_counts ?? {};
  const inviteSeries = dashboard?.invite_series ?? [];
  const activityItems = dashboard?.recent_activity ?? [];
  const invitesSent = Object.values(counts).reduce((sum, n) => sum + n, 0);
  const totalQuestions = useMemo(
    () =>
      dashboard?.question_bank.reduce(
        (sum, role) => sum + role.rounds.reduce((s, r) => s + r.questions.length, 0),
        0
      ) ?? 0,
    [dashboard]
  );

  return (
    <ProtectedRoute>
      <AppShell enterprise>
      <div className="min-h-screen">
        <main className={`max-w-[1320px] mx-auto px-4 lg:px-10 ${view === "overview" ? "pt-8 sm:pt-[34px]" : "pt-8"} pb-16 fade-up`}>

          {loading && <EnterpriseSkeleton view={view} />}

          {notMember && !loading && (
            <div className="text-center min-w-0">
              <p className="text-sm font-medium px-1" style={{ color: "var(--ink)" }}>
                You&apos;re not a member of any organization yet.
              </p>
              <p className="mt-1 text-sm px-1" style={{ color: "var(--ink-dim)" }}>
                Contact EvaluLabs to set up your company&apos;s account.
              </p>
              <EnterprisePricingCard className="mt-6" />
            </div>
          )}

          {error && !loading && <p className="text-sm" style={{ color: "var(--danger)" }}>{error}</p>}

          {dashboard && (
            <>
              {view === "overview" && (
                <div className="flex flex-wrap items-end justify-between gap-4 mb-7" data-tour="ent-header">
                  <div>
                    <div className="ui-eyebrow mb-3.5">Hiring workspace</div>
                    <h1
                      className="font-display text-[34px] sm:text-[46px] font-bold leading-none tracking-[-0.045em]"
                      style={{ color: "var(--ink)" }}
                    >
                      Hiring overview
                    </h1>
                    <p className="mt-3 break-words text-[15px] sm:text-[17px] text-[var(--color-ink-2)]">{dashboard.organization.name}</p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className="text-[12px] px-3 py-1.5 rounded-full font-bold capitalize"
                      style={{ border: "2px solid var(--ink)", background: "var(--surface)", color: "var(--ink)" }}
                    >
                      {dashboard.role}
                    </span>
                    <span
                      className="text-[12px] px-3 py-1.5 rounded-full font-bold"
                      style={{
                        border: "2px solid var(--ink)",
                        background: dashboard.organization.is_active ? "var(--c-mint)" : "var(--c-coral)",
                        color: "var(--ink)",
                      }}
                    >
                      {dashboard.organization.is_active ? "Active" : "Inactive"}
                    </span>
                    <Link href="/enterprise/candidate" className="btn btn-primary">+ Invite candidates</Link>
                  </div>
                </div>
              )}

              {view !== "overview" && (
                <header className="mb-7">
                  <div className="ui-eyebrow mb-3.5">Hiring workspace</div>
                  <h1 className="font-display text-[34px] font-bold leading-none tracking-[-0.045em] sm:text-[46px]">
                    {view === "interviews" ? "Interviews" : view === "candidate" ? "Invite candidates" : "Question bank"}
                  </h1>
                  <p className="mt-3 text-[15px] sm:text-[17px] text-[var(--color-ink-2)]">{dashboard.organization.name}</p>
                </header>
              )}

              {view === "overview" && (
                <div
                  data-tour="ent-stats"
                  className="grid grid-cols-2 lg:grid-cols-5 gap-3 sm:gap-4 mb-7"
                >
                    <StatTile tone="lime" label="Roles in bank" value={dashboard.question_bank.length} />
                    <StatTile tone="sky" label="Questions" value={totalQuestions} />
                    <StatTile tone="sun" label="Pending" value={counts.pending ?? 0} />
                    <StatTile tone="coral" label="Live" value={counts.live ?? 0} />
                    <StatTile tone="mint" label="Finished" value={counts.finished ?? 0} />
                </div>
              )}

              {view === "overview" && (
                <div className="grid grid-cols-1 mb-5 gap-5 lg:grid-cols-[1.25fr_1fr]" data-tour="ent-activity">
                  <InviteSparkline values={inviteSeries.map((w) => w.count)} />
                  <RecentActivity items={activityItems} />
                </div>
              )}
              {(view === "overview" || view === "candidate") && (
                <div
                  data-tour="ent-quota"
                  className="ui-card px-[22px] py-[22px] mb-3.5"
                >
                  <div className="flex items-baseline justify-between mb-3.5">
                    <span className="font-display text-[19px] font-bold tracking-[-0.02em]" style={{ color: "var(--ink)" }}>
                      Candidate quota
                    </span>
                    <span className="rounded-full px-3 py-0.5 text-[13px] font-bold tabular-nums" style={{ background: "var(--color-paper-2)", color: "var(--ink)" }}>
                      {quotaUsed} / {quotaTotal} used
                    </span>
                  </div>
                  <div className="h-[14px] rounded-full overflow-hidden border-2" style={{ background: "var(--color-paper-2)", borderColor: "var(--ink)" }}>
                    <div className="h-full rounded-full" style={{ width: `${quotaPct}%`, background: quotaTone }} />
                  </div>
                </div>
              )}

              {view === "overview" && <TopicInsightsCard />}

              {view === "candidate" && (
                <div className="space-y-6">
                  <InviteApplicantsCard dashboard={dashboard} />
                  <InviteForm dashboard={dashboard} onInvited={load} />
                  <p className="text-sm" style={{ color: "var(--ink-dim)" }}>
                    {invitesSent} round invite(s) sent so far.{" "}
                    <Link href="/enterprise/interviews" className="font-semibold underline" style={{ color: "var(--ink)" }}>
                      See statuses, scores and live view →
                    </Link>
                  </p>
                </div>
              )}
              {view === "interviews" && (
                // InvitesTable reads ?report= (useSearchParams), which needs a Suspense boundary.
                <Suspense fallback={null}>
                  <InvitesTable
                    invites={invites ?? []}
                    columns={dashboard.interview_columns}
                    rounds={dashboard.question_bank.flatMap((role) =>
                      role.rounds.map((round) => ({ id: round.id, label: `${role.title} — ${round.title}` })))}
                    onQueued={assessmentQueued}
                    onInviteChanged={inviteChanged}
                    liveCameraEnabled={dashboard.organization.live_camera_enabled}
                  />
                </Suspense>
              )}
              {view === "questions" && (
                <div className="grid grid-cols-1 gap-3.5 lg:grid-cols-[1.5fr_1fr] lg:items-start">
                  <QuestionBankCard dashboard={dashboard} />
                  <UploadCard onUploaded={load} />
                </div>
              )}
            </>
          )}
        </main>
      </div>
      </AppShell>
    </ProtectedRoute>
  );
}

export default function EnterprisePage() {
  const pathname = usePathname();
  const view: EnterpriseView = pathname.endsWith("/candidate")
    ? "candidate"
    : pathname.endsWith("/interviews")
      ? "interviews"
      : pathname.endsWith("/questions")
        ? "questions"
        : "overview";
  return <EnterprisePageContent view={view} />;
}
