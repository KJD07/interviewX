"use client";
// Animated demo scenes for product-tour steps whose real page is empty for a
// new user (no interviews, no ATS results, no candidates yet): small
// framer-motion mock-ups built from the app's own tokens, with a fake
// cursor showing what to click. Every scene is labelled "Example" and uses
// made-up data.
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
    <div className="rounded-[16px] overflow-hidden select-none" style={{ border: "2px solid var(--ink)", background: "var(--surface)", boxShadow: "4px 4px 0 var(--c-lime)" }} aria-hidden>
      <div className="flex items-center gap-1.5 px-3 py-2" style={{ borderBottom: "2px solid var(--ink)", background: "var(--color-paper-2)" }}>
        <span className="h-2.5 w-2.5 rounded-full border-[1.5px] border-[var(--ink)] bg-[var(--c-coral)]" />
        <span className="h-2.5 w-2.5 rounded-full border-[1.5px] border-[var(--ink)] bg-[var(--c-sun)]" />
        <span className="h-2.5 w-2.5 rounded-full border-[1.5px] border-[var(--ink)] bg-[var(--c-mint)]" />
        <span className="ml-2 rounded-full px-2 py-0.5 text-[10px] font-medium truncate" style={{ background: "rgba(255,255,255,0.7)", color: "var(--ink-faint)" }}>
          {path}
        </span>
        <span className="ml-auto text-[11px] rounded-full px-2 py-0.5 font-bold" style={{ background: "var(--lime)", color: "var(--ink)" }}>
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

function SpeakerIcon() {
  return (
    <svg width="10" height="10" viewBox="0 0 16 16" fill="none">
      <path d="M8.5 2.5 5 5.5H2.5v5H5l3.5 3v-11Z" stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round" />
      <path d="M11 5.5a3.5 3.5 0 0 1 0 5M12.8 3.5a6 6 0 0 1 0 9" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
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
  const caption = phase === 0 ? "AI is speaking…" : phase === 1 ? "Tap the mic to answer by speaking" : listening ? "Listening — pause when you're done answering" : "Waiting for AI…";
  const onMic = phase === 1 || phase === 2;

  return (
    <Frame path="/interview/live">
      <div className="flex items-center justify-between gap-2 px-3 pt-2.5">
        <span className="text-[11px] font-bold" style={{ color: "var(--ink-faint)" }}>Behavioral round · 42:10</span>
        <div className="flex gap-1.5">
          <span className="flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold" style={{ border: "1px solid var(--border-mid)", color: "var(--ink)" }}>
            <SpeakerIcon /> {phase === 0 ? "Speaking…" : "AI voice on"}
          </span>
          <span className="flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold" style={{ background: "var(--ink)", color: "var(--c-lime)" }}>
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

/** Score ring like the results page's ScoreRing: coloured by the same 7 / 5 thresholds. */
function ScoreRing({ value, size, show, delay = 0 }: { value: number; size: number; show: boolean; delay?: number }) {
  const stroke = size > 44 ? 5 : 4;
  const r = (size - stroke) / 2;
  const tone = value >= 7 ? "var(--success)" : value >= 5 ? "var(--warn)" : "var(--danger)";
  return (
    <div className="relative shrink-0" style={{ width: size, height: size }}>
      <svg width={size} height={size} style={{ transform: "rotate(-90deg)" }}>
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--border-mid)" strokeWidth={stroke} />
        <motion.circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          stroke={tone}
          strokeWidth={stroke}
          strokeLinecap="round"
          initial={false}
          animate={{ pathLength: show ? value / 10 : 0 }}
          transition={{ duration: show ? 0.9 : 0.2, delay: show ? delay : 0, ease: "easeOut" }}
        />
      </svg>
      <span className="absolute inset-0 flex items-center justify-center font-bold tabular-nums" style={{ color: tone, fontSize: size > 44 ? 15 : 11 }}>
        {value}
      </span>
    </div>
  );
}

const RESULTS_PHASES = [500, 4600, 500];

function ResultsDemo() {
  const { phase } = usePhases(RESULTS_PHASES, 1);
  const show = phase === 1;
  // Same sections and labels as /interview/<id>/results: the overall banner, "Score breakdown",
  // "Question by question" (verdict · score) and "AI feedback". The overall is the questions' average.
  const rings: [string, number][] = [["Communication", 8], ["Technical", 7], ["Problem solving", 6.5]];
  const label = "text-[8.5px] font-semibold uppercase tracking-wider mb-1";
  return (
    <Frame path="/interview/…/results">
      <div className="flex items-center gap-3 px-3.5 pt-2.5">
        <ScoreRing value={7.3} size={46} show={show} />
        <div className="min-w-0">
          <div className="text-[13px] font-semibold leading-tight" style={{ color: "var(--ink)" }}>Overall Score</div>
          <div className="text-[10.5px]" style={{ color: "var(--ink-dim)" }}>Strong performance — you&apos;re well prepared.</div>
        </div>
      </div>
      <div className="mx-3.5 mt-2 rounded-[10px] px-3 py-1.5" style={{ border: "1px solid var(--border-mid)" }}>
        <div className={label} style={{ color: "var(--ink-dim)" }}>Score breakdown</div>
        <div className="grid grid-cols-3">
          {rings.map(([l, v], i) => (
            <div key={l} className="flex flex-col items-center gap-0.5">
              <ScoreRing value={v} size={30} show={show} delay={0.2 + i * 0.15} />
              <span className="text-[9.5px]" style={{ color: "var(--ink-dim)" }}>{l}</span>
            </div>
          ))}
        </div>
      </div>
      <motion.div
        className="mx-3.5 mt-1.5 grid grid-cols-2 gap-2"
        animate={{ opacity: show ? 1 : 0 }}
        transition={{ delay: show ? 0.9 : 0 }}
      >
        <div className="rounded-[10px] px-3 py-1.5" style={{ border: "1px solid var(--border-mid)" }}>
          <div className={label} style={{ color: "var(--ink-dim)" }}>Question by question</div>
          <div className="space-y-0.5 text-[10px] tabular-nums">
            <div className="flex justify-between"><span style={{ color: "var(--ink-faint)" }}>Q1.</span><span className="font-semibold" style={{ color: "var(--success)" }}>Strong · 9/10</span></div>
            <div className="flex justify-between"><span style={{ color: "var(--ink-faint)" }}>Q2.</span><span className="font-semibold" style={{ color: "var(--warn)" }}>Acceptable · 5/10</span></div>
          </div>
        </div>
        <div className="rounded-[10px] px-3 py-1.5" style={{ border: "1px solid var(--border-mid)" }}>
          <div className={label} style={{ color: "var(--ink-dim)" }}>AI feedback</div>
          <p className="text-[10px] leading-snug" style={{ color: "var(--ink)" }}>Clear structure. State the trade-offs before you code.</p>
        </div>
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
  // The hero shows the average of the last 3 sessions, as the real readiness card does.
  const last3 = Math.round((TREND.slice(-3).reduce((a, b) => a + b, 0) / 3) * 10) / 10;
  // Same labels as the real "What to practise next" card: level, average, questions graded.
  const topics: [string, number, string, number][] = [["Database Indexing", 4.6, "Weak", 3], ["Rate Limiting", 6.4, "Getting there", 2], ["Hash Maps", 8.2, "Strong", 4]];
  return (
    <Frame path="/progress">
      <div className="grid grid-cols-[1.15fr_1fr] gap-3 p-3.5 h-full">
        <div className="rounded-[12px] p-3 flex flex-col" style={{ background: "var(--surface)", border: "1px solid var(--border)", color: "var(--ink)" }}>
          <span className="text-[8px] whitespace-nowrap font-bold" style={{ color: "var(--olive)" }}>Overall readiness · last 3 avg</span>
          <span className="font-display text-[28px] font-bold leading-none mt-1.5 tabular-nums">
            {last3}<span className="text-[12px] font-medium" style={{ color: "var(--ink-faint)" }}>/10</span>
          </span>
          <svg viewBox={`0 0 ${w} ${h}`} className="mt-auto w-full">
            <motion.path
              key={`fill-${cycle}`}
              d={`${d} L${pts[pts.length - 1][0].toFixed(1)} ${h} L${pts[0][0].toFixed(1)} ${h} Z`}
              fill="rgba(19,101,73,0.14)"
              stroke="none"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              transition={{ delay: 1.2, duration: 0.5 }}
            />
            <motion.path
              key={cycle}
              d={d}
              fill="none"
              stroke="var(--olive)"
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
              fill="var(--olive)"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              transition={{ delay: 1.5, duration: 0.2 }}
            />
          </svg>
          <div className="flex justify-between text-[8px] mt-1 font-bold" style={{ color: "var(--ink-dim)" }}>
            <span>Session 01</span><span>Session {String(TREND.length).padStart(2, "0")}</span>
          </div>
        </div>
        <div className="rounded-[12px] p-3" style={{ border: "1px solid var(--border)" }}>
          <div className="text-[11px] font-semibold mb-0.5" style={{ color: "var(--ink)" }}>What to practise next</div>
          <div className="text-[8.5px] mb-2.5 font-bold" style={{ color: "var(--ink-faint)" }}>Weakest first</div>
          <div className="space-y-1.5">
            {topics.map(([t, v, level, n], i) => (
              <div key={t}>
                <div className="flex justify-between text-[10.5px] mb-0.5" style={{ color: "var(--ink-dim)" }}>
                  <span>
                    {t} <span className="text-[8px] font-bold" style={{ color: "var(--ink-faint)" }}>{level}</span>
                  </span>
                  <span className="tabular-nums">
                    <span className="font-semibold" style={{ color: "var(--ink)" }}>{v}</span>{" "}
                    <span className="text-[9px] font-bold tabular-nums" style={{ color: "var(--ink-faint)" }}>{n}×</span>
                  </span>
                </div>
                <Bar value={v} show={phase === 0} delay={0.4 + i * 0.15} />
                {i === 0 && (
                  <div className="mt-1 text-[9px] leading-tight" style={{ color: "var(--ink-dim)" }}>
                    <span className="font-semibold" style={{ color: "var(--danger)" }}>Missed last time:</span> Indexes slow down writes
                    <span className="mt-1 block w-fit whitespace-nowrap rounded-full px-2 py-0.5 text-[9px] font-semibold" style={{ border: "1px solid var(--border-mid)", color: "var(--ink)" }}>
                      Practise: Acme · Technical screen →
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
  // Labels and weights from backend careers/ats.py (LABELS, WEIGHTS), shown as "label · weight%".
  const parts: [string, number, number][] = [["Skills & keywords", 52, 60], ["Experience", 85, 15], ["Job title", 70, 10]];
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
              <span className="text-[8.5px] font-bold" style={{ color: "var(--ink-faint)" }}>ATS score</span>
            </div>
            <Bar value={62} outOf={100} show />
            {parts.map(([l, v, weight], i) => (
              <div key={l}>
                <div className="flex justify-between text-[10px] mb-0.5" style={{ color: "var(--ink-dim)" }}>
                  <span>{l} <span style={{ color: "var(--ink-faint)" }}>· {weight}%</span></span><span className="font-semibold tabular-nums" style={{ color: "var(--ink)" }}>{v}</span>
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
          <div className="text-[8.5px] font-bold" style={{ color: "var(--ink-faint)" }}>Match this JD</div>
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
// idle → click row → row summary → click "View full report" → report panel → to "+ Invite candidates".
const REPORT_PHASES = [1200, 900, 2400, 900, 3600, 1700];

function EnterpriseReportDemo() {
  const { phase, still } = usePhases(REPORT_PHASES, 4);
  const open = phase >= 2 && phase <= 4;
  const panelOpen = phase === 4;
  const toInvite = phase === 5;
  // Same labels and colours as the real table: StatusBadge (STATUS_STYLE in EnterprisePage), "overall/10", "Watch live".
  const STATUS = {
    Finished: { background: "var(--success-bg)", color: "#2F6B48" },
    Live: { background: "#e9edff", color: "#414b9a" },
    Pending: { background: "#fff0cf", color: "#83500c" },
  };
  const rows: { email: string; status: keyof typeof STATUS; score: string; live?: boolean }[] = [
    { email: "priya.s@example.com", status: "Finished", score: "7.8/10" },
    { email: "rahul.k@example.com", status: "Live", score: "—", live: true },
    { email: "ananya.m@example.com", status: "Pending", score: "—" },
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
              <span className="inline-flex items-center rounded-full px-2 py-0.5 text-[10.5px] font-medium" style={STATUS[row.status]}>{row.status}</span>
              <span className="text-[10.5px] tabular-nums" style={{ color: "var(--ink-dim)" }}>{row.score}</span>
              {row.live ? (
                <span className="whitespace-nowrap rounded-full px-2 py-0.5 text-[10px] font-semibold" style={{ background: "var(--ink)", color: "var(--c-lime)" }}>
                  Watch live
                </span>
              ) : (
                <span className="w-[58px] text-[10px] text-center" style={{ color: "var(--ink-faint)" }}>—</span>
              )}
            </div>
            {i === 0 && open && (
              // Same as the real opened row: reason, scores, a question tally and "View full report →".
              <motion.div {...fade} className="space-y-1 px-3 py-1">
                <p className="text-[10px]" style={{ color: "var(--ink-dim)" }}>
                  <span className="font-semibold">Reason for ending the interview</span> · All interview questions completed
                </p>
                <div className="grid grid-cols-3 gap-2">
                  {([["Communication", 8.2], ["Technical", 7.6], ["Problem solving", 7.4]] as [string, number][]).map(([l, v], j) => (
                    <div key={l}>
                      <div className="flex justify-between text-[9.5px]" style={{ color: "var(--ink-dim)" }}>
                        <span>{l}</span><span className="font-semibold" style={{ color: "var(--ink)" }}>{v}</span>
                      </div>
                      <Bar value={v} show delay={j * 0.12} height={3} />
                    </div>
                  ))}
                </div>
                <div className="text-[9.5px]" style={{ color: "var(--ink-dim)" }}>8 questions · 5 strong · 2 acceptable · 1 not answered</div>
                <div className="flex items-center justify-between gap-2 pt-0.5">
                  {/* Same as the real decision bar: Select is chosen (✓), Reject is not. */}
                  <span className="flex items-center gap-1">
                    <span className="rounded-full px-2 py-0.5 text-[10px] font-semibold" style={{ background: "var(--success-bg)", color: "#2F6B48", border: "1px solid #2F6B48" }}>✓ Select</span>
                    <span className="rounded-full px-2 py-0.5 text-[10px] font-semibold" style={{ color: "var(--ink-dim)", border: "1px solid var(--border-mid)" }}>Reject</span>
                  </span>
                  <span
                    className="whitespace-nowrap rounded-full px-2.5 py-0.5 text-[10px] font-semibold transition-shadow duration-300"
                    style={{ background: "var(--ink)", color: "var(--page)", boxShadow: phase === 3 ? "0 0 0 3px var(--lime)" : "none" }}
                  >
                    View full report →
                  </span>
                </div>
              </motion.div>
            )}
          </div>
        ))}
      </div>
      {panelOpen && (
        // The report side panel: the long sections live here, not in the row.
        <motion.div
          initial={{ x: "100%" }}
          animate={{ x: 0 }}
          transition={{ duration: still ? 0 : 0.35, ease: "easeOut" }}
          className="absolute inset-y-0 right-0 w-[64%] space-y-1.5 overflow-hidden px-3 py-2"
          style={{ background: "var(--surface)", borderLeft: "1px solid var(--border-mid)", boxShadow: "-8px 0 24px rgba(15,23,42,0.18)" }}
        >
          <div className="flex items-center justify-between gap-2 pb-1" style={{ borderBottom: "1px solid var(--border)" }}>
            <span className="truncate text-[11px] font-bold" style={{ color: "var(--ink)" }}>priya.s@example.com</span>
            <span className="text-[9.5px] whitespace-nowrap" style={{ color: "var(--ink-faint)" }}>Copy link · ✕</span>
          </div>
          <div className="text-[10px] font-semibold" style={{ color: "var(--ink)" }}>Question by question</div>
          <div className="space-y-0.5 text-[10px]" style={{ color: "var(--ink-dim)" }}>
            <div className="flex items-center gap-1"><Pill tone="ok">Strong</Pill> Q1 · 9/10</div>
            <div className="flex items-center gap-1"><Pill tone="warn">Acceptable</Pill> Q2 · 6/10</div>
            <div className="flex items-center gap-1"><Pill tone="miss">Not answered</Pill> Q3 · 0/10</div>
          </div>
          <div className="text-[10px] font-semibold" style={{ color: "var(--ink)" }}>Excerpts from candidate answers</div>
          <p className="truncate rounded px-1.5 py-0.5 text-[9.5px]" style={{ background: "var(--surface-2)", color: "var(--ink-dim)" }}>
            &ldquo;I&rsquo;d put a cache in front of the lookups…&rdquo;
          </p>
          <div className="flex flex-wrap items-center gap-1 text-[10px]">
            <span className="font-semibold" style={{ color: "var(--ink)" }}>Topics covered</span>
            <Pill tone="plain">Caching · 6/10</Pill>
            <Pill tone="plain">Rate Limiting · 9/10</Pill>
          </div>
        </motion.div>
      )}
      {!still && (
        <Cursor
          x={toInvite ? "86%" : phase >= 3 ? "80%" : phase >= 1 ? "28%" : "70%"}
          y={toInvite ? "12%" : phase >= 3 ? "62%" : phase >= 1 ? "30%" : "88%"}
          clicking={phase === 1 || phase === 3}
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
              <div className="text-[8.5px] mb-1.5 font-bold tabular-nums" style={{ color: "var(--ink-faint)" }}>{r.count} candidates graded</div>
              <div className="space-y-1.5">
                {r.topics.map(([t, avg, weak, n], i) => (
                  <div key={t}>
                    <div className="flex justify-between text-[9.5px]" style={{ color: "var(--ink-dim)" }}>
                      <span>{t}</span>
                      <span className="font-bold tabular-nums"><span style={{ color: "var(--ink-faint)" }}>{weak} of {n} weak</span> <span className="font-semibold" style={{ color: "var(--ink)" }}>{avg}</span></span>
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
  ];
  return (
    <Frame path="/enterprise/talent">
      <div className="px-3.5 pt-3">
        <div className="rounded-[9px] px-2.5 py-2 text-[10.5px] leading-snug h-[42px] overflow-hidden" style={{ border: "1px solid var(--border-mid)", color: "var(--ink)" }}>
          {typed}
          {phase === 0 && <span className="inline-block w-[1px] h-3 align-middle ml-0.5" style={{ background: "var(--ink)" }} />}
        </div>
        <span className="mt-2 inline-block rounded-full px-3 py-1.5 text-[10.5px] font-semibold" style={{ background: "var(--ink)", color: "var(--c-lime)" }}>
          {phase === 1 ? "Finding candidates…" : "Find top candidates"}
        </span>
        {phase < 2 && (
          <div className="mt-2 text-[11px]" style={{ color: "var(--ink-dim)" }}>
            <p className="font-semibold" style={{ color: "var(--ink)" }}>Suggested profiles</p>
            {results.map(([name, role]) => (
              <p key={name} className="mt-1 rounded-[9px] px-2.5 py-1" style={{ border: "1px solid var(--border)" }}>
                {name} · {role}
              </p>
            ))}
          </div>
        )}
        {phase === 2 && (
          <motion.ol {...fade} className="mt-2 space-y-1.5">
            {/* Same layout as the real result card: a "fit" badge (talent page scoreTone), #rank, name, headline, skills. */}
            {results.map(([name, role, score, skills], i) => (
              <li key={name} className="flex items-center gap-2.5 rounded-[9px] px-2.5 py-1.5" style={{ border: "1px solid var(--border-mid)" }}>
                <span
                  className="flex h-9 w-9 shrink-0 flex-col items-center justify-center rounded-[8px]"
                  style={score >= 75 ? { background: "var(--success-bg)", color: "#2F6B48" } : { background: "rgba(180,115,30,0.12)", color: "var(--warn)" }}
                >
                  <span className="font-display text-[13px] font-bold leading-none tabular-nums">{score}</span>
                  <span className="text-[7px] font-bold">fit</span>
                </span>
                <div className="min-w-0 flex-1">
                  <div className="text-[11px] font-semibold truncate" style={{ color: "var(--ink)" }}>
                    <span className="text-[9px] font-bold tabular-nums" style={{ color: "var(--ink-faint)" }}>#{i + 1}</span> {name}{" "}
                    <span className="font-normal" style={{ color: "var(--ink-dim)" }}>{role}</span>
                  </div>
                  <div className="flex gap-1 mt-0.5">{skills.map((s) => <Pill key={s} tone="plain">{s}</Pill>)}</div>
                </div>
              </li>
            ))}
          </motion.ol>
        )}
      </div>
      {!still && <Cursor x={phase >= 1 ? "18%" : "75%"} y={phase >= 1 ? "37%" : "85%"} clicking={phase === 1} />}
    </Frame>
  );
}

// Job openings: a live posting with applicants (match %, Shortlisted), then
// "Invite 1 to interview". Same labels as /enterprise/openings and its applicants page.
const OPENINGS_PHASES = [1800, 1000, 3600];
function EnterpriseOpeningsDemo() {
  const { phase, still } = usePhases(OPENINGS_PHASES, 2);
  const applicants: [string, string, number, string][] = [
    ["Kavya M.", "Backend engineer · 6 yrs", 80, "Shortlisted"],
    ["Arjun R.", "Full-stack developer · 4 yrs", 58, "New"],
  ];
  return (
    <Frame path="/enterprise/openings">
      <div className="px-3.5 pt-3 text-[11px]" style={{ color: "var(--ink)" }}>
        <div className="flex items-center justify-between rounded-[9px] px-2.5 py-2" style={{ border: "1px solid var(--border-mid)" }}>
          <div>
            <p className="font-semibold">Senior Backend Engineer</p>
            <p className="text-[9.5px]" style={{ color: "var(--ink-dim)" }}>Bengaluru · Hybrid · Full-time · 4–8 yrs</p>
            <p className="text-[9.5px]" style={{ color: "var(--ink-dim)" }}>2 applicants · 3 questions</p>
          </div>
          <span className="rounded-full px-2.5 py-1 text-[10px] font-semibold" style={{ background: "var(--ink)", color: "var(--page)" }}>Applicants</span>
        </div>
        {phase >= 1 && (
          <motion.ul {...fade} className="mt-2 space-y-1.5">
            {applicants.map(([name, role, match, status], i) => (
              <li key={name} className="flex items-center gap-2 rounded-[9px] px-2.5 py-1.5" style={{ border: "1px solid var(--border)" }}>
                <span className="inline-block h-3 w-3 rounded-[3px]" style={{ border: "1px solid var(--ink-dim)", background: i === 0 && phase === 2 ? "var(--ink)" : "transparent" }} />
                <div className="min-w-0 flex-1">
                  <p className="font-semibold">{name}</p>
                  <p className="text-[9.5px]" style={{ color: "var(--ink-dim)" }}>{role}</p>
                </div>
                <span className="font-semibold tabular-nums">{match}%</span>
                <span className="rounded-full px-2 py-0.5 text-[9.5px] font-semibold"
                  style={status === "Shortlisted" ? { background: "var(--success-bg)", color: "#2F6B48" } : { background: "var(--surface-2)", color: "var(--ink-dim)" }}>{status}</span>
              </li>
            ))}
          </motion.ul>
        )}
        {phase === 2 && (
          <motion.div {...fade} className="mt-2 flex items-center gap-2">
            <span className="rounded-full px-2.5 py-1 text-[10px]" style={{ border: "1px solid var(--border-mid)" }}>Backend Engineer — Technical Screen</span>
            <span className="rounded-full px-2.5 py-1 text-[10px] font-semibold" style={{ background: "var(--ink)", color: "var(--page)" }}>Invite 1 to interview</span>
          </motion.div>
        )}
      </div>
      {!still && <Cursor x={phase >= 1 ? "12%" : "85%"} y={phase >= 1 ? "48%" : "22%"} clicking={phase === 1} />}
    </Frame>
  );
}

// Phases: idle → click the failed row → its notice → click "Read the transcript →" → transcript panel.
const SCORING_PHASES = [1300, 900, 2200, 900, 3800];

function EnterpriseScoringDemo() {
  const { phase, still } = usePhases(SCORING_PHASES, 4);
  const open = phase >= 2;
  const panelOpen = phase === 4;
  const finished = { background: "var(--success-bg)", color: "#2F6B48" };
  const provisional = { background: "#fff0cf", color: "#83500c" };
  // Same wording as the real table cell (ScoreCell), notice (AssessmentNotice) and transcript (TranscriptSection).
  const turns: [string, string, string][] = [
    ["Interviewer", "", "How would you cache product pages?"],
    ["Candidate", "", "A CDN in front, Redis for the API with a TTL…"],
    ["Interviewer", " · Follow-up", "How do you invalidate on a price change?"],
    ["Candidate", "", "Publish an event and delete the key."],
  ];
  return (
    <Frame path="/enterprise/interviews">
      <div className="px-3.5 pt-2 pb-1.5">
        <div className="font-display text-[13px] font-bold leading-tight" style={{ color: "var(--ink)" }}>Invited candidates</div>
      </div>
      <div className="px-3.5 space-y-1">
        {[
          { email: "arjun.r@example.com", score: "Scoring failed · Retry", danger: true },
          { email: "meera.p@example.com", score: "4.1/10", tag: true },
          { email: "priya.s@example.com", score: "7.8/10" },
        ].map((row, i) => (
          <div key={row.email}>
            <div
              className="grid grid-cols-[1fr_auto_auto] items-center gap-2 rounded-[9px] px-3 py-[3px]"
              style={{ border: "1px solid var(--border)", background: i === 0 && open ? "var(--surface-2)" : undefined }}
            >
              <span className="text-[11px] font-semibold truncate" style={{ color: "var(--ink)" }}>{row.email}</span>
              <span className="inline-flex items-center rounded-full px-2 py-0.5 text-[10.5px] font-medium" style={finished}>Finished</span>
              <span className="text-[10.5px] tabular-nums whitespace-nowrap" style={{ color: row.danger ? "var(--danger)" : "var(--ink-dim)" }}>
                {row.score}
                {row.tag && <span className="ml-1 rounded px-1 py-0.5 text-[9px] font-semibold" style={provisional}>Provisional</span>}
              </span>
            </div>
            {i === 0 && open && (
              <motion.div {...fade} className="space-y-1 px-3 py-1">
                <div className="rounded-md px-2 py-1 text-[9.5px]" style={{ background: "rgba(179,64,42,0.08)", border: "1.5px solid var(--danger)" }}>
                  <span className="font-semibold" style={{ color: "var(--ink)" }}>Scoring failed</span>
                  <span style={{ color: "var(--ink-dim)" }}> · The candidate&apos;s answers are saved: open the transcript to read them.</span>
                  <span className="ml-1 rounded-full px-1.5 py-0.5 font-semibold" style={{ border: "1.5px solid var(--ink)", color: "var(--ink)" }}>Retry assessment</span>
                </div>
                <span
                  className="inline-block whitespace-nowrap rounded-full px-2.5 py-0.5 text-[10px] font-semibold transition-shadow duration-300"
                  style={{ background: "var(--ink)", color: "var(--page)", boxShadow: phase === 3 ? "0 0 0 3px var(--lime)" : "none" }}
                >
                  Read the transcript →
                </span>
              </motion.div>
            )}
          </div>
        ))}
      </div>
      {panelOpen && (
        <motion.div
          initial={{ x: "100%" }}
          animate={{ x: 0 }}
          transition={{ duration: still ? 0 : 0.35, ease: "easeOut" }}
          className="absolute inset-y-0 right-0 w-[64%] space-y-1 overflow-hidden px-3 py-2"
          style={{ background: "var(--surface)", borderLeft: "1px solid var(--border-mid)", boxShadow: "-8px 0 24px rgba(15,23,42,0.18)" }}
        >
          <div className="truncate pb-1 text-[11px] font-bold" style={{ color: "var(--ink)", borderBottom: "1px solid var(--border)" }}>arjun.r@example.com</div>
          <div className="text-[10px] font-semibold" style={{ color: "var(--ink)" }}>Interview transcript</div>
          <div className="text-[9px] font-bold" style={{ color: "var(--ink-faint)" }}>Q1. How would you cache product pages?</div>
          {turns.map(([who, kind, text], j) => (
            <motion.div
              key={j}
              {...fade}
              transition={{ delay: still ? 0 : 0.15 * j }}
              className="rounded-md px-2 py-1 text-[9.5px]"
              style={who === "Candidate"
                ? { background: "var(--surface)", border: "1.5px solid var(--ink)", color: "var(--ink)" }
                : { background: "var(--surface-2)", color: "var(--ink-dim)" }}
            >
              <div className="text-[8.5px] font-semibold" style={{ color: "var(--ink-faint)" }}>{who}{kind}</div>
              {text}
            </motion.div>
          ))}
        </motion.div>
      )}
      {!still && <Cursor x={phase >= 3 ? "22%" : phase >= 1 ? "12%" : "80%"} y={phase >= 3 ? "62%" : phase >= 1 ? "30%" : "20%"} clicking={phase === 1 || phase === 3} />}
    </Frame>
  );
}

const RECRUITER_PHASES = [1500, 1200, 3000];

function RecruiterEmailDemo() {
  const { phase, still } = usePhases(RECRUITER_PHASES, 2);
  return (
    <Frame path="/jobs">
      <div className="space-y-2 p-3">
        <Pill tone="ok">Has recruiter email</Pill>
        <div className="ui-card px-3 py-2">
          <div className="font-bold text-sm">Backend Engineer</div>
          <div className="mb-2 text-xs text-[var(--ink-dim)]">Juniper Studio · Bengaluru</div>
          <span className="btn btn-secondary btn-sm">Email the recruiter directly</span>
        </div>
        {phase === 2 && (
          <motion.div initial={still ? false : { opacity: 0, y: 5 }} animate={{ opacity: 1, y: 0 }} className="ui-card px-3 py-2 text-xs">
            <div className="font-bold">Draft saved in your Gmail</div>
            <div>Backend Engineer · Priya Das</div>
            <div className="text-[var(--ink-dim)]">Attached · Priya-Das-Resume.pdf</div>
          </motion.div>
        )}
      </div>
      {!still && phase < 2 && <Cursor x={phase ? "24%" : "78%"} y={phase ? "49%" : "25%"} clicking={phase === 1} />}
    </Frame>
  );
}

const DEMOS: Record<DemoKey, () => ReactElement> = {
  voice: VoiceDemo,
  results: ResultsDemo,
  progress: ProgressDemo,
  "ats-check": AtsCheckDemo,
  "ats-improve": AtsImproveDemo,
  "recruiter-email": RecruiterEmailDemo,
  "ent-report": EnterpriseReportDemo,
  "ent-scoring": EnterpriseScoringDemo,
  "ent-topics": EnterpriseTopicsDemo,
  talent: TalentDemo,
  "ent-openings": EnterpriseOpeningsDemo,
};

export default function TourDemo({ name }: { name: DemoKey }) {
  const Demo = DEMOS[name];
  return <Demo />;
}
