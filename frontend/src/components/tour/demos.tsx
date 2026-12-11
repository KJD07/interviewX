"use client";
// Animated demo scenes for product-tour steps whose real page is empty for a
// new user (no interviews, no ATS results, no candidates yet). Same approach
// as the home page's ProductPreview: small framer-motion mock-ups built from
// the app's own tokens, with a fake cursor showing what to click. Every scene
// is labelled "Example" and uses made-up data.
//
// Loaded with next/dynamic from TourOverlay, so none of this ships until a
// tour step actually shows a demo. Respects prefers-reduced-motion by showing
// one representative still frame.

import { useEffect, useState, type ReactElement } from "react";
import { motion, useReducedMotion } from "framer-motion";
import type { DemoKey } from "@/lib/tours/types";

// ── Shared bits ──────────────────────────────────────────────────────────────

/** Cycles through phases with the given durations (ms). Reduced motion → fixed `still` phase. */
function usePhases(durations: number[], still: number) {
  const reduce = useReducedMotion();
  const [state, setState] = useState({ phase: 0, cycle: 0 });
  useEffect(() => {
    if (reduce) return;
    const t = window.setTimeout(
      () =>
        setState((s) =>
          s.phase + 1 >= durations.length ? { phase: 0, cycle: s.cycle + 1 } : { phase: s.phase + 1, cycle: s.cycle }
        ),
      durations[state.phase]
    );
    return () => window.clearTimeout(t);
  }, [state, durations, reduce]);
  return reduce ? { phase: still, cycle: 0, still: true } : { ...state, still: false };
}

/** Reveals `text` a few characters at a time while `on`. */
function useTyped(text: string, on: boolean, instant: boolean, cps = 32) {
  const [n, setN] = useState(0);
  useEffect(() => {
    if (!on) { setN(0); return; }
    if (instant) { setN(text.length); return; }
    const id = window.setInterval(() => setN((v) => Math.min(text.length, v + 1)), 1000 / cps);
    return () => window.clearInterval(id);
  }, [on, instant, text, cps]);
  return text.slice(0, n);
}

function Frame({ path, children }: { path: string; children: React.ReactNode }) {
  return (
    <div className="rounded-[12px] overflow-hidden select-none" style={{ border: "1px solid var(--border-mid)", background: "var(--surface)" }} aria-hidden>
      <div className="flex items-center gap-1.5 px-3 py-2" style={{ borderBottom: "1px solid var(--border)", background: "var(--surface-2)" }}>
        <span className="h-2 w-2 rounded-full bg-[#E5A2A2]" />
        <span className="h-2 w-2 rounded-full bg-[#E8CE9B]" />
        <span className="h-2 w-2 rounded-full bg-[#A9CDB1]" />
        <span className="ml-2 rounded-full px-2 py-0.5 text-[10px] font-medium truncate" style={{ background: "rgba(255,255,255,0.7)", color: "var(--ink-faint)" }}>
          {path}
        </span>
        <span className="ml-auto font-mono text-[9px] uppercase tracking-[0.14em] rounded-full px-2 py-0.5" style={{ background: "var(--lime)", color: "var(--ink)" }}>
          Example
        </span>
      </div>
      <div className="relative h-[214px] overflow-hidden text-left">{children}</div>
    </div>
  );
}

/** Pointer whose tip sits at (x, y), in % of the frame. Shows a ripple while `clicking`. */
function Cursor({ x, y, clicking }: { x: string; y: string; clicking: boolean }) {
  return (
    <motion.div
      className="absolute z-20 pointer-events-none"
      initial={false}
      animate={{ left: x, top: y }}
      transition={{ duration: 0.75, ease: "easeInOut" }}
    >
      {clicking && (
        <motion.span
          className="absolute -left-3 -top-3 h-6 w-6 rounded-full"
          style={{ background: "rgba(216,250,75,0.75)" }}
          initial={{ scale: 0.2, opacity: 1 }}
          animate={{ scale: 1.8, opacity: 0 }}
          transition={{ duration: 0.55 }}
        />
      )}
      <svg width="16" height="20" viewBox="0 0 16 20" className="relative drop-shadow-[0_2px_3px_rgba(0,0,0,0.25)]">
        <path d="M1 1v15.5l4.2-3.9 2.7 6.1 2.6-1.2-2.7-6h5.7L1 1Z" fill="#0C0C0B" stroke="#fff" strokeWidth="1.2" strokeLinejoin="round" />
      </svg>
    </motion.div>
  );
}

function Bar({ value, outOf = 10, show, color, delay = 0, height = 5 }: { value: number; outOf?: number; show: boolean; color?: string; delay?: number; height?: number }) {
  const pct = (value / outOf) * 100;
  const tone = color ?? (pct >= 60 ? "var(--success)" : pct >= 30 ? "var(--warn)" : "var(--danger)");
  return (
    <div className="w-full rounded-full overflow-hidden" style={{ height, background: "var(--surface-2)" }}>
      <motion.div
        className="h-full rounded-full"
        style={{ background: tone }}
        initial={false}
        animate={{ width: show ? `${pct}%` : "0%" }}
        transition={{ duration: show ? 0.9 : 0.2, delay: show ? delay : 0, ease: "easeOut" }}
      />
    </div>
  );
}

function Pill({ children, tone }: { children: React.ReactNode; tone: "ok" | "miss" | "warn" | "plain" }) {
  const style =
    tone === "ok" ? { background: "var(--success-bg)", color: "#2F6B48" }
    : tone === "miss" ? { background: "rgba(179,64,42,0.1)", color: "var(--danger)" }
    : tone === "warn" ? { background: "rgba(180,115,30,0.14)", color: "#7A5A12" }
    : { background: "transparent", color: "var(--ink-faint)", border: "1px solid var(--border-mid)" };
  return <span className="inline-flex items-center rounded-full px-2 py-0.5 text-[10.5px] font-medium" style={style}>{children}</span>;
}

const fade = { initial: { opacity: 0, y: 6 }, animate: { opacity: 1, y: 0 }, exit: { opacity: 0 }, transition: { duration: 0.3 } };

function MicIcon({ color, size = 18 }: { color: string; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none">
      <path d="M8 1.5a2 2 0 0 0-2 2v5a2 2 0 0 0 4 0v-5a2 2 0 0 0-2-2Z" stroke={color} strokeWidth="1.4" />
      <path d="M4 7.5v1a4 4 0 0 0 8 0v-1M8 12.5v2M6 14.5h4" stroke={color} strokeWidth="1.4" strokeLinecap="round" />
    </svg>
  );
}

// ── Candidate: answering by voice ────────────────────────────────────────────

const VOICE_PHASES = [1900, 1000, 3400, 1700, 700];
const VOICE_ANSWER = "Sure. Our checkout API started timing out during a sale, so I…";

function VoiceDemo() {
  const { phase, still } = usePhases(VOICE_PHASES, 2);
  const listening = phase === 2;
  const sent = phase >= 3;
  const typed = useTyped(VOICE_ANSWER, phase >= 2, still || sent);
  const caption = phase === 0 ? "AI is speaking…" : phase === 1 ? "Tap the mic to answer by speaking" : listening ? "Listening — pause when you're done answering" : "Sent after a 2-second pause";
  const onMic = phase === 1 || phase === 2;

  return (
    <Frame path="/interview/live">
      <div className="flex items-center justify-between gap-2 px-3 pt-2.5">
        <span className="font-mono text-[9.5px] uppercase tracking-[0.14em]" style={{ color: "var(--ink-faint)" }}>Behavioral round · 42:10</span>
        <div className="flex gap-1.5">
          <span className="flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold" style={{ border: "1px solid var(--border-mid)", color: "var(--ink)" }}>
            🔊 {phase === 0 ? "Speaking…" : "AI voice on"}
          </span>
          <span className="flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold" style={{ background: "var(--accent)", color: "var(--accent-ink)" }}>
            <MicIcon color="var(--accent-ink)" size={10} /> Answering by voice
          </span>
        </div>
      </div>

      <div className="px-3 pt-2 space-y-1.5">
        <div
          className="max-w-[82%] rounded-[12px] rounded-tl-sm px-3 py-2 text-[11.5px] leading-snug"
          style={{ background: "var(--surface-2)", color: "var(--ink)", border: phase === 0 ? "1px solid var(--accent)" : "1px solid transparent" }}
        >
          Tell me about a production issue you fixed under pressure.
          {phase === 0 && <span className="block mt-0.5 text-[9.5px]" style={{ color: "var(--ink-faint)" }}>🔊 speaking…</span>}
        </div>
        {phase >= 2 && (
          <motion.div
            {...fade}
            className="ml-auto max-w-[82%] rounded-[12px] rounded-tr-sm px-3 py-2 text-[11.5px] leading-snug"
            style={
              sent
                ? { background: "var(--ink)", color: "var(--accent-ink)" }
                : { background: "transparent", color: "var(--ink-dim)", border: "1px dashed var(--border-mid)" }
            }
          >
            {typed || "Listening…"}
          </motion.div>
        )}
      </div>

      <div className="absolute left-1/2 -translate-x-1/2 bottom-[24px] flex items-center justify-center">
        <motion.div
          className="h-10 w-10 rounded-full flex items-center justify-center"
          animate={{
            background: listening ? "var(--danger)" : "var(--accent)",
            boxShadow: listening ? "0 0 0 7px rgba(179,64,42,0.18)" : "0 0 0 7px rgba(12,12,11,0.08)",
            opacity: phase === 0 || phase === 3 ? 0.45 : 1,
          }}
          transition={{ duration: 0.25 }}
        >
          <MicIcon color={listening ? "#fff" : "var(--accent-ink)"} />
        </motion.div>
      </div>
      <p className="absolute inset-x-0 bottom-2 text-center text-[10px]" style={{ color: "var(--ink-faint)" }}>{caption}</p>

      {!still && <Cursor x={onMic ? "51%" : "86%"} y={onMic ? "78%" : "90%"} clicking={phase === 2} />}
    </Frame>
  );
}

// ── Candidate: interview report ──────────────────────────────────────────────

const RESULTS_PHASES = [500, 4600, 500];

function ResultsDemo() {
  const { phase } = usePhases(RESULTS_PHASES, 1);
  const show = phase === 1;
  const rows: [string, number][] = [["Communication", 8.0], ["Technical", 7.0], ["Problem solving", 6.5]];
  return (
    <Frame path="/interview/…/results">
      <div className="grid grid-cols-[auto_1fr] gap-4 px-4 pt-4">
        <div className="rounded-[12px] px-4 py-3 flex flex-col justify-between" style={{ background: "var(--hero-bg)", color: "var(--hero-text)" }}>
          <span className="font-mono text-[9px] uppercase tracking-[0.14em]" style={{ color: "var(--lime)" }}>Overall</span>
          <motion.span className="font-display text-[34px] font-bold leading-none tabular-nums" animate={{ opacity: show ? 1 : 0.25 }}>
            7.3<span className="text-[13px] font-medium" style={{ color: "#7E7D74" }}>/10</span>
          </motion.span>
        </div>
        <div className="space-y-2.5 pt-1">
          {rows.map(([label, v], i) => (
            <div key={label}>
              <div className="flex justify-between text-[10.5px] mb-1" style={{ color: "var(--ink-dim)" }}>
                <span>{label}</span>
                <span className="font-semibold tabular-nums" style={{ color: "var(--ink)" }}>{v.toFixed(1)}</span>
              </div>
              <Bar value={v} show={show} delay={i * 0.15} />
            </div>
          ))}
        </div>
      </div>
      <motion.div
        className="mx-4 mt-3.5 rounded-[10px] px-3 py-2.5 text-[11px] leading-snug"
        style={{ background: "var(--surface-2)", color: "var(--ink-dim)" }}
        animate={{ opacity: show ? 1 : 0 }}
        transition={{ delay: show ? 0.8 : 0 }}
      >
        <span className="font-semibold" style={{ color: "var(--ink)" }}>Feedback: </span>
        Clear structure and good examples. State the trade-offs before you start coding.
      </motion.div>
      {/* Same labels as the real "Question by question" list; the overall is their average. */}
      <motion.div
        className="mx-4 mt-2 flex flex-wrap gap-1.5"
        animate={{ opacity: show ? 1 : 0 }}
        transition={{ delay: show ? 1.2 : 0 }}
      >
        <Pill tone="ok">Q1 · Strong · 9/10</Pill>
        <Pill tone="ok">Q2 · Strong · 8/10</Pill>
        <Pill tone="warn">Q3 · Acceptable · 5/10</Pill>
      </motion.div>
    </Frame>
  );
}

// ── Candidate: progress ──────────────────────────────────────────────────────

const PROGRESS_PHASES = [4200, 900];
const TREND = [4.1, 4.8, 5.6, 5.2, 6.7, 7.6];

function ProgressDemo() {
  const { phase, cycle } = usePhases(PROGRESS_PHASES, 0);
  const w = 200, h = 92;
  const pts = TREND.map((v, i) => [8 + (i * (w - 16)) / (TREND.length - 1), h - 8 - ((v - 3) / 6) * (h - 16)] as const);
  const d = pts.map(([x, y], i) => `${i ? "L" : "M"}${x.toFixed(1)} ${y.toFixed(1)}`).join(" ");
  // Same labels as the real "What to practise next" card.
  const topics: [string, number, string][] = [["Database Indexing", 4.6, "Weak"], ["Rate Limiting", 6.4, "Getting there"], ["Hash Maps", 8.2, "Strong"]];
  return (
    <Frame path="/progress">
      <div className="grid grid-cols-[1.15fr_1fr] gap-3 p-3.5 h-full">
        <div className="rounded-[12px] p-3 flex flex-col" style={{ background: "var(--hero-bg)", color: "var(--hero-text)" }}>
          <span className="font-mono text-[9px] uppercase tracking-[0.14em]" style={{ color: "var(--lime)" }}>Readiness · last 6</span>
          <span className="font-display text-[28px] font-bold leading-none mt-1.5 tabular-nums">
            7.6<span className="text-[12px] font-medium" style={{ color: "#7E7D74" }}>/10</span>
          </span>
          <svg viewBox={`0 0 ${w} ${h}`} className="mt-auto w-full">
            <motion.path
              key={cycle}
              d={d}
              fill="none"
              stroke="var(--lime)"
              strokeWidth="2.5"
              strokeLinecap="round"
              strokeLinejoin="round"
              initial={{ pathLength: 0 }}
              animate={{ pathLength: 1 }}
              transition={{ duration: 1.6, ease: "easeInOut" }}
            />
            <motion.circle
              key={`dot-${cycle}`}
              cx={pts[pts.length - 1][0]}
              cy={pts[pts.length - 1][1]}
              r="3.5"
              fill="var(--lime)"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              transition={{ delay: 1.5, duration: 0.2 }}
            />
          </svg>
        </div>
        <div className="rounded-[12px] p-3" style={{ border: "1px solid var(--border)" }}>
          <div className="text-[11px] font-semibold mb-0.5" style={{ color: "var(--ink)" }}>What to practise next</div>
          <div className="font-mono text-[8.5px] uppercase tracking-[0.12em] mb-2.5" style={{ color: "var(--ink-faint)" }}>Weakest first</div>
          <div className="space-y-1.5">
            {topics.map(([t, v, level], i) => (
              <div key={t}>
                <div className="flex justify-between text-[10.5px] mb-0.5" style={{ color: "var(--ink-dim)" }}>
                  <span>
                    {t} <span className="font-mono text-[8px] uppercase" style={{ color: "var(--ink-faint)" }}>{level}</span>
                  </span>
                  <span className="font-semibold tabular-nums" style={{ color: "var(--ink)" }}>{v}</span>
                </div>
                <Bar value={v} show={phase === 0} delay={0.4 + i * 0.15} />
                {i === 0 && (
                  <div className="mt-1 text-[9px] leading-tight" style={{ color: "var(--ink-dim)" }}>
                    <span className="font-semibold" style={{ color: "var(--danger)" }}>Missed last time:</span> Indexes slow down writes
                    <span className="mt-1 block w-fit whitespace-nowrap rounded-full px-2 py-0.5 text-[9px] font-semibold" style={{ border: "1px solid var(--border-mid)", color: "var(--ink)" }}>
                      Practise: SQL · Indexing →
                    </span>
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      </div>
    </Frame>
  );
}

// ── Candidate: ATS check ─────────────────────────────────────────────────────

const ATS_PHASES = [700, 1000, 900, 4200];

function AtsCheckDemo() {
  const { phase, still } = usePhases(ATS_PHASES, 3);
  const done = phase === 3;
  const onBtn = phase === 1 || phase === 2;
  const parts: [string, number][] = [["Skills & keywords", 52], ["Experience", 85], ["Job title", 70]];
  return (
    <Frame path="/jobs · Details & ATS">
      <div className="px-3.5 pt-3 flex items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="text-[12.5px] font-bold truncate" style={{ color: "var(--ink)" }}>Backend Engineer</div>
          <div className="text-[10.5px]" style={{ color: "var(--ink-dim)" }}>Acme Payments · Bengaluru</div>
        </div>
        <span className="shrink-0 rounded-full px-3 py-1.5 text-[10.5px] font-semibold" style={{ background: "var(--ink)", color: "var(--page)" }}>
          {phase === 2 ? "Checking…" : "Check ATS score"}
        </span>
      </div>

      {done && (
        <motion.div {...fade} className="grid grid-cols-[0.9fr_1.1fr] gap-3 px-3.5 pt-3">
          <div className="space-y-2">
            <div className="flex items-baseline justify-between">
              <span className="font-display text-[28px] font-bold leading-none tabular-nums" style={{ color: "var(--ink)" }}>
                62<span className="text-[12px] font-medium" style={{ color: "var(--ink-faint)" }}>/100</span>
              </span>
              <span className="font-mono text-[8.5px] uppercase tracking-[0.12em]" style={{ color: "var(--ink-faint)" }}>ATS score</span>
            </div>
            <Bar value={62} outOf={100} show />
            {parts.map(([l, v], i) => (
              <div key={l}>
                <div className="flex justify-between text-[10px] mb-0.5" style={{ color: "var(--ink-dim)" }}>
                  <span>{l}</span><span className="font-semibold tabular-nums" style={{ color: "var(--ink)" }}>{v}</span>
                </div>
                <Bar value={v} outOf={100} show delay={0.2 + i * 0.12} height={3} />
              </div>
            ))}
          </div>
          <div className="space-y-2 text-[10px]" style={{ color: "var(--ink-dim)" }}>
            <div>
              <div className="mb-1">Missing — required</div>
              <div className="flex flex-wrap gap-1"><Pill tone="miss">Kafka</Pill><Pill tone="miss">Kubernetes</Pill></div>
            </div>
            <div>
              <div className="mb-1">Implied — write these out</div>
              <div className="flex flex-wrap gap-1"><Pill tone="warn">REST APIs</Pill></div>
            </div>
            <div>
              <div className="mb-1">Matched</div>
              <div className="flex flex-wrap gap-1"><Pill tone="ok">Python</Pill><Pill tone="ok">Django</Pill><Pill tone="ok">PostgreSQL</Pill></div>
            </div>
          </div>
        </motion.div>
      )}

      {!still && <Cursor x={onBtn ? "86%" : "60%"} y={onBtn ? "20%" : "75%"} clicking={phase === 2} />}
    </Frame>
  );
}

// ── Candidate: raising a low ATS score ───────────────────────────────────────

const IMPROVE_PHASES = [1800, 1000, 1000, 4000];

function AtsImproveDemo() {
  const { phase, still } = usePhases(IMPROVE_PHASES, 3);
  const done = phase === 3;
  const onBtn = phase === 1 || phase === 2;
  return (
    <Frame path="/jobs · Details & ATS">
      <div className="grid grid-cols-2 gap-3 p-3.5 h-full">
        <div className="rounded-[10px] p-3" style={{ background: "var(--surface-2)" }}>
          <div className="text-[10.5px] mb-1.5" style={{ color: "var(--ink-dim)" }}>How to improve</div>
          <ul className="space-y-1.5 text-[10.5px] leading-snug list-disc pl-3.5" style={{ color: "var(--ink)" }}>
            <li>Add <b>Kafka</b> and <b>Kubernetes</b> if you&apos;ve used them — they&apos;re required.</li>
            <li>Write out <b>REST APIs</b>: ATS filters match exact words.</li>
            <li>Put the job title in your summary.</li>
          </ul>
        </div>
        <div className="rounded-[10px] p-3 flex flex-col" style={{ border: "1px solid var(--border)" }}>
          <div className="font-mono text-[8.5px] uppercase tracking-[0.12em]" style={{ color: "var(--ink-faint)" }}>Match this JD</div>
          <span className="mt-1.5 self-start rounded-full px-3 py-1.5 text-[10.5px] font-semibold" style={{ background: "var(--ink)", color: "var(--page)" }}>
            {phase === 2 ? "Tailoring…" : done ? "Run again" : "Match this JD"}
          </span>
          {done ? (
            <motion.div {...fade} className="mt-2 space-y-1.5">
              <div className="flex items-baseline gap-1.5 tabular-nums">
                <span className="text-[13px]" style={{ color: "var(--ink-faint)" }}>62</span>
                <span style={{ color: "var(--ink-faint)" }}>→</span>
                <span className="font-display text-[22px] font-bold leading-none" style={{ color: "var(--ink)" }}>81</span>
                <Pill tone="ok">+19 ATS</Pill>
              </div>
              <Bar value={81} outOf={100} show />
              <ul className="text-[9.5px] leading-snug list-disc pl-3" style={{ color: "var(--ink-dim)" }}>
                <li>Added REST APIs to Skills (you confirmed it)</li>
                <li>Reordered skills to match the posting</li>
              </ul>
              <span className="inline-block rounded-full px-2.5 py-1 text-[9.5px] font-semibold" style={{ background: "var(--ink)", color: "var(--page)" }}>Download PDF</span>
            </motion.div>
          ) : (
            <p className="mt-2 text-[10px] leading-snug" style={{ color: "var(--ink-dim)" }}>
              A copy of your LaTeX resume tailored to this posting. Never invents experience.
            </p>
          )}
        </div>
      </div>
      {!still && <Cursor x={onBtn ? "66%" : "40%"} y={onBtn ? "26%" : "85%"} clicking={phase === 2} />}
    </Frame>
  );
}

// ── Enterprise: Interviews page (invited candidates + report) ───────────────

// Phases: idle → click the finished row → report open → cursor to "+ Invite candidates".
const REPORT_PHASES = [1200, 900, 3800, 1700];

function EnterpriseReportDemo() {
  const { phase, still } = usePhases(REPORT_PHASES, 2);
  const open = phase >= 2;
  const toInvite = phase === 3;
  // Same labels as the real table: StatusBadge text, "overall/10" scores, "Watch live".
  const rows: { email: string; status: string; tone: "ok" | "warn" | "plain"; score: string; live?: boolean }[] = [
    { email: "priya.s@gmail.com", status: "Finished", tone: "ok", score: "7.8/10" },
    { email: "rahul.k@gmail.com", status: "Live", tone: "warn", score: "—", live: true },
    { email: "ananya.m@gmail.com", status: "Pending", tone: "plain", score: "—" },
  ];
  return (
    <Frame path="/enterprise/interviews">
      <div className="flex items-center justify-between px-3.5 pt-2 pb-1.5">
        <div>
          <div className="font-display text-[13px] font-bold leading-tight" style={{ color: "var(--ink)" }}>Invited candidates</div>
          <div className="text-[9.5px]" style={{ color: "var(--ink-dim)" }}>3 round invite(s) sent</div>
        </div>
        <span
          className="rounded-full px-2.5 py-1 text-[10.5px] font-semibold transition-shadow duration-300"
          style={{ background: "var(--ink)", color: "var(--page)", boxShadow: toInvite ? "0 0 0 3px var(--lime)" : "none" }}
        >
          + Invite candidates
        </span>
      </div>
      <div className="px-3.5 space-y-1">
        <div className="flex gap-2 pb-1 text-[10px]" style={{ color: "var(--ink-dim)" }}>
          <Pill tone="plain">Stage · All stages</Pill>
          <Pill tone="plain">Sort by · Newest first</Pill>
        </div>
        {rows.map((row, i) => (
          <div key={row.email}>
            <div
              className="grid grid-cols-[1fr_auto_40px_auto] items-center gap-2 rounded-[9px] px-3 py-[3px]"
              style={{ border: "1px solid var(--border)", background: i === 0 && open ? "var(--surface-2)" : undefined }}
            >
              <span className="text-[11px] font-semibold truncate" style={{ color: "var(--ink)" }}>
                {row.email}
              </span>
              <Pill tone={row.tone}>{row.status}</Pill>
              <span className="text-[10.5px] tabular-nums" style={{ color: "var(--ink-dim)" }}>{row.score}</span>
              {row.live ? (
                <span className="whitespace-nowrap rounded-full px-2 py-0.5 text-[10px] font-semibold" style={{ background: "var(--accent)", color: "var(--accent-ink)" }}>
                  Watch live
                </span>
              ) : (
                <span className="w-[58px] text-[10px] text-center" style={{ color: "var(--ink-faint)" }}>—</span>
              )}
            </div>
            {i === 0 && open && (
              <motion.div {...fade} className="grid grid-cols-[1fr_1fr] gap-x-3 gap-y-1 px-3 py-1">
                <p className="col-span-2 text-[10px]" style={{ color: "var(--ink-dim)" }}>
                  <span className="font-semibold">Reason for ending the interview</span> · All interview questions completed
                </p>
                <div className="space-y-0.5">
                  {([["Communication", 8.2], ["Technical", 7.6], ["Problem solving", 7.4]] as [string, number][]).map(([l, v], j) => (
                    <div key={l}>
                      <div className="flex justify-between text-[10px]" style={{ color: "var(--ink-dim)" }}>
                        <span>{l}</span><span className="font-semibold" style={{ color: "var(--ink)" }}>{v}</span>
                      </div>
                      <Bar value={v} show delay={j * 0.12} height={3} />
                    </div>
                  ))}
                </div>
                <div className="text-[10px] space-y-0.5" style={{ color: "var(--ink-dim)" }}>
                  <div className="font-semibold" style={{ color: "var(--ink)" }}>Question by question</div>
                  <div className="flex items-center gap-1"><Pill tone="ok">Strong</Pill> Q1 · 9/10</div>
                  <div className="flex items-center gap-1"><Pill tone="warn">Acceptable</Pill> Q2 · 6/10</div>
                </div>
                <p className="col-span-2 flex items-center gap-1 text-[10px]" style={{ color: "var(--ink-dim)" }}>
                  <span className="font-semibold" style={{ color: "var(--ink)" }}>Proctoring</span>
                  <Pill tone="warn">2×</Pill> Tab switch / left fullscreen
                  <Pill tone="warn">1×</Pill> Looking away
                </p>
              </motion.div>
            )}
          </div>
        ))}
      </div>
      {!still && (
        <Cursor
          x={toInvite ? "86%" : phase >= 1 ? "28%" : "70%"}
          y={toInvite ? "12%" : phase >= 1 ? "30%" : "88%"}
          clicking={phase === 1}
        />
      )}
    </Frame>
  );
}

// ── Enterprise: where candidates struggle ────────────────────────────────────

const TOPICS_PHASES = [4600, 900];

function EnterpriseTopicsDemo() {
  const { phase } = usePhases(TOPICS_PHASES, 0);
  // Same labels as the real "Where candidates struggle" card.
  const rounds: { title: string; count: number; topics: [string, number, number, number][] }[] = [
    { title: "Backend Engineer — Technical Screen", count: 12, topics: [["Database Indexing", 3.9, 8, 12], ["Rate Limiting", 5.6, 4, 12], ["Hash Maps", 7.8, 1, 11]] },
    { title: "Data Analyst — SQL Round", count: 7, topics: [["Window Functions", 4.4, 5, 7], ["Joins", 7.1, 1, 7]] },
  ];
  return (
    <Frame path="/enterprise/dashboard">
      <div className="px-3.5 pt-2.5">
        <div className="font-display text-[13px] font-bold leading-tight" style={{ color: "var(--ink)" }}>Where candidates struggle</div>
        <div className="text-[9.5px] mb-2" style={{ color: "var(--ink-dim)" }}>Average score per topic across each round&apos;s finished candidates, weakest first.</div>
        <div className="grid grid-cols-2 gap-2">
          {rounds.map((r, ri) => (
            <div key={r.title} className="rounded-[10px] p-2" style={{ border: "1px solid var(--border)" }}>
              <div className="text-[10.5px] font-semibold leading-tight" style={{ color: "var(--ink)" }}>{r.title}</div>
              <div className="font-mono text-[8.5px] mb-1.5" style={{ color: "var(--ink-faint)" }}>{r.count} candidates graded</div>
              <div className="space-y-1.5">
                {r.topics.map(([t, avg, weak, n], i) => (
                  <div key={t}>
                    <div className="flex justify-between text-[9.5px]" style={{ color: "var(--ink-dim)" }}>
                      <span>{t}</span>
                      <span className="font-mono"><span style={{ color: "var(--ink-faint)" }}>{weak} of {n} weak</span> <span className="font-semibold" style={{ color: "var(--ink)" }}>{avg}</span></span>
                    </div>
                    <Bar value={avg} show={phase === 0} delay={0.3 + (ri * 3 + i) * 0.12} height={3} />
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      </div>
    </Frame>
  );
}

// ── Enterprise: talent search ────────────────────────────────────────────────

const TALENT_PHASES = [2600, 1000, 4200];
const TALENT_JD = "Backend engineer, 3+ years. Python, Django, PostgreSQL, AWS. Build payment APIs…";

function TalentDemo() {
  const { phase, still } = usePhases(TALENT_PHASES, 2);
  const typed = useTyped(TALENT_JD, true, still || phase === 2, 40);
  const results: [string, string, number, string[]][] = [
    ["Aarav M.", "Backend Engineer · 4 yrs", 91, ["Python", "Django", "AWS"]],
    ["Sneha R.", "Software Engineer · 3 yrs", 84, ["Python", "PostgreSQL"]],
    ["Kabir T.", "SDE II · 5 yrs", 77, ["Django", "AWS"]],
  ];
  return (
    <Frame path="/enterprise/talent">
      <div className="px-3.5 pt-3">
        <div className="rounded-[9px] px-2.5 py-2 text-[10.5px] leading-snug h-[42px] overflow-hidden" style={{ border: "1px solid var(--border-mid)", color: "var(--ink)" }}>
          {typed}
          {phase === 0 && <span className="inline-block w-[1px] h-3 align-middle ml-0.5" style={{ background: "var(--ink)" }} />}
        </div>
        <span className="mt-2 inline-block rounded-full px-3 py-1.5 text-[10.5px] font-semibold" style={{ background: "var(--accent)", color: "var(--accent-ink)" }}>
          {phase === 1 ? "Finding candidates…" : "Find top candidates"}
        </span>
        {phase < 2 && (
          <div className="mt-2 text-[11px]" style={{ color: "var(--ink-dim)" }}>
            <p className="font-semibold" style={{ color: "var(--ink)" }}>Suggested profiles</p>
            {results.slice(0, 2).map(([name, role]) => (
              <p key={name} className="mt-1 rounded-[9px] px-2.5 py-1" style={{ border: "1px solid var(--border)" }}>
                {name} · {role}
              </p>
            ))}
          </div>
        )}
        {phase === 2 && (
          <motion.ol {...fade} className="mt-2 space-y-1.5">
            {results.map(([name, role, score, skills], i) => (
              <li key={name} className="flex items-center gap-2.5 rounded-[9px] px-2.5 py-1.5" style={{ border: "1px solid var(--border)" }}>
                <span className="font-mono text-[10px]" style={{ color: "var(--ink-faint)" }}>{i + 1}</span>
                <div className="min-w-0 flex-1">
                  <div className="text-[11px] font-semibold truncate" style={{ color: "var(--ink)" }}>
                    {name} <span className="font-normal" style={{ color: "var(--ink-faint)" }}>· {role}</span>
                  </div>
                  <div className="flex gap-1 mt-0.5">{skills.map((s) => <Pill key={s} tone="ok">{s}</Pill>)}</div>
                </div>
                <span className="font-display text-[15px] font-bold tabular-nums" style={{ color: "var(--ink)" }}>{score}</span>
              </li>
            ))}
          </motion.ol>
        )}
      </div>
      {!still && <Cursor x={phase >= 1 ? "18%" : "75%"} y={phase >= 1 ? "37%" : "85%"} clicking={phase === 1} />}
    </Frame>
  );
}

const DEMOS: Record<DemoKey, () => ReactElement> = {
  voice: VoiceDemo,
  results: ResultsDemo,
  progress: ProgressDemo,
  "ats-check": AtsCheckDemo,
  "ats-improve": AtsImproveDemo,
  "ent-report": EnterpriseReportDemo,
  "ent-topics": EnterpriseTopicsDemo,
  talent: TalentDemo,
};

export default function TourDemo({ name }: { name: DemoKey }) {
  const Demo = DEMOS[name];
  return <Demo />;
}
