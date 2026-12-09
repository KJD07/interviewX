"use client";
// Pre-interview microphone test, plus the card that explains a mic problem
// (also shown if the mic fails mid-interview). Tells the candidate whether the
// fault is on our side, in their browser, or on their computer.

import { useEffect, useRef, useState } from "react";
import { MIC_SOURCE_LABEL, MicProblem, openMicrophone, silentMicProblem } from "@/lib/micCheck";

const LISTEN_MS = 6000;
const HEARD_LEVEL = 0.02; // RMS of normal speech is far above this; a muted mic stays near 0
const HEARD_FRAMES = 6;

type Phase = "idle" | "requesting" | "listening" | "ok" | "problem";

export function MicProblemCard({ problem, onRetry }: { problem: MicProblem; onRetry?: () => void }) {
  const ours = problem.source === "site";
  return (
    <div
      className="rounded-xl p-3 text-left text-xs"
      style={{ background: "rgba(239,68,68,0.08)", border: "1px solid rgba(239,68,68,0.25)" }}
      role="alert"
    >
      <p className="font-semibold uppercase tracking-wider mb-1" style={{ color: ours ? "var(--danger)" : "var(--ink-dim)" }}>
        {MIC_SOURCE_LABEL[problem.source]}
      </p>
      <p className="font-medium mb-1.5" style={{ color: "var(--ink)" }}>{problem.title}</p>
      <ol className="list-decimal pl-4 space-y-0.5" style={{ color: "var(--ink-dim)" }}>
        {problem.steps.map((step) => (
          <li key={step}>{step}</li>
        ))}
      </ol>
      {onRetry && (
        <button onClick={onRetry} className="mt-2 font-semibold hover:underline" style={{ color: "var(--accent)" }}>
          Test again
        </button>
      )}
    </div>
  );
}

export default function MicCheck() {
  const [phase, setPhase] = useState<Phase>("idle");
  const [problem, setProblem] = useState<MicProblem | null>(null);
  const [level, setLevel] = useState(0);
  const [device, setDevice] = useState("");
  const cleanupRef = useRef<() => void>(() => {});

  useEffect(() => () => cleanupRef.current(), []);

  const run = async () => {
    cleanupRef.current();
    setProblem(null);
    setLevel(0);
    setPhase("requesting");
    const { stream, problem: found } = await openMicrophone();
    if (!stream) {
      setProblem(found);
      setPhase("problem");
      return;
    }
    const track = stream.getAudioTracks()[0];
    const label = track?.label ?? "";
    setDevice(label);

    const ctx = new AudioContext();
    await ctx.resume().catch(() => {});
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 1024;
    ctx.createMediaStreamSource(stream).connect(analyser);
    const samples = new Float32Array(analyser.fftSize);
    let frame = 0;
    let heardFrames = 0;
    let done = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const stop = () => {
      done = true;
      cancelAnimationFrame(frame);
      clearTimeout(timer);
      stream.getTracks().forEach((t) => t.stop());
      ctx.close().catch(() => {});
    };
    cleanupRef.current = stop;

    const finish = (heard: boolean) => {
      if (done) return;
      stop();
      if (heard) {
        // The mic works; a speech-to-text gap is still worth flagging.
        setProblem(found);
        setPhase(found ? "problem" : "ok");
      } else {
        setProblem(silentMicProblem(label));
        setPhase("problem");
      }
    };

    timer = setTimeout(() => finish(false), LISTEN_MS);
    const tick = () => {
      analyser.getFloatTimeDomainData(samples);
      let sum = 0;
      for (const s of samples) sum += s * s;
      const rms = Math.sqrt(sum / samples.length);
      setLevel(Math.min(1, rms * 8));
      heardFrames = rms > HEARD_LEVEL ? heardFrames + 1 : 0;
      if (heardFrames >= HEARD_FRAMES) {
        finish(true);
        return;
      }
      frame = requestAnimationFrame(tick);
    };
    setPhase("listening");
    tick();
  };

  return (
    <div className="mb-5 text-left" data-tour="mic-check">
      {phase === "idle" && (
        <button
          onClick={run}
          className="w-full py-2.5 rounded-full text-sm font-semibold"
          style={{ background: "var(--surface-2)", color: "var(--ink)", border: "1px solid var(--border)" }}
        >
          🎙 Test your microphone
        </button>
      )}
      {phase === "requesting" && (
        <p className="text-xs text-center" style={{ color: "var(--ink-dim)" }}>
          Allow microphone access in the browser prompt…
        </p>
      )}
      {phase === "listening" && (
        <div>
          <p className="text-xs mb-2 text-center" style={{ color: "var(--ink-dim)" }}>
            Say “testing, one, two, three”{device ? ` into ${device}` : ""}…
          </p>
          <div className="h-2 rounded-full overflow-hidden" style={{ background: "var(--surface-2)" }}>
            <div
              className="h-full transition-[width] duration-75"
              style={{ width: `${Math.round(level * 100)}%`, background: "var(--accent)" }}
            />
          </div>
        </div>
      )}
      {phase === "ok" && (
        <p className="text-xs text-center" style={{ color: "var(--success)" }}>
          ✓ Microphone works{device ? ` (${device})` : ""}. We could hear you.
        </p>
      )}
      {phase === "problem" && problem && <MicProblemCard problem={problem} onRetry={run} />}
    </div>
  );
}
