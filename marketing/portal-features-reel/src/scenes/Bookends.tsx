import React from "react";
import { AbsoluteFill, Img, interpolate, staticFile, useCurrentFrame } from "remotion";
import { C, body, display, pop, prog, serif } from "../theme";
import { Backdrop, Icon, IconName } from "../ui/kit";

const FEATURE_ICONS: IconName[] = [
  "doc",
  "briefcase",
  "search",
  "sliders",
  "target",
  "gauge",
  "sparkle",
  "clipboard",
  "list",
  "code",
  "mic",
  "star",
  "chart",
];

export const Wordmark: React.FC<{ size?: number }> = ({ size = 56 }) => (
  <div style={{ display: "flex", alignItems: "center", gap: size * 0.3, justifyContent: "center" }}>
    <Img src={staticFile("icon.png")} style={{ width: size * 1.2, height: size * 1.2, borderRadius: size * 0.28 }} />
    <span style={{ fontFamily: display, fontWeight: 800, fontSize: size, color: C.ink, letterSpacing: -1 }}>EvaluLabs</span>
  </div>
);

/* ---------------- Intro: "13 ways…" ---------------- */
export const IntroScene: React.FC = () => {
  const f = useCurrentFrame();
  return (
    <AbsoluteFill>
      <Backdrop />
      <div style={{ position: "absolute", top: 130, left: 0, right: 0, ...pop(f, 18, 18, 20) }}>
        <Wordmark size={54} />
      </div>
      <div style={{ position: "absolute", top: 250, left: 80, right: 80, textAlign: "center" }}>
        <div style={{ display: "flex", alignItems: "baseline", justifyContent: "center", gap: 26 }}>
          <span
            style={{
              fontFamily: serif,
              fontSize: 420,
              lineHeight: 1,
              color: C.olive,
              ...pop(f, 0, 16, 60),
              rotate: `${interpolate(prog(f, 0, 20), [0, 1], [-10, 0])}deg`,
            }}
          >
            13
          </span>
          <span style={{ fontFamily: display, fontWeight: 800, fontSize: 150, color: C.ink, ...pop(f, 10, 16, 40) }}>
            ways
          </span>
        </div>
        <div
          style={{
            fontFamily: display,
            fontWeight: 800,
            fontSize: 92,
            lineHeight: 1.05,
            color: C.ink,
            letterSpacing: -2,
            marginTop: 10,
            ...pop(f, 40, 18, 30),
          }}
        >
          to land your{" "}
          <span style={{ position: "relative", whiteSpace: "nowrap" }}>
            perfect job
            <svg
              width="100%"
              height={30}
              viewBox="0 0 300 30"
              preserveAspectRatio="none"
              style={{ position: "absolute", left: 0, bottom: -18 }}
            >
              <path
                d="M4 20 C 80 6, 200 6, 296 16"
                fill="none"
                stroke={C.olive}
                strokeWidth={8}
                strokeLinecap="round"
                strokeDasharray={320}
                strokeDashoffset={320 * (1 - prog(f, 78, 18))}
              />
            </svg>
          </span>
        </div>
        <div
          style={{
            marginTop: 70,
            display: "inline-flex",
            alignItems: "center",
            gap: 16,
            padding: "20px 38px",
            borderRadius: 999,
            background: C.ink,
            color: C.page,
            fontFamily: body,
            fontWeight: 700,
            fontSize: 46,
            ...pop(f, 128, 16, 20),
            rotate: `${interpolate(prog(f, 128, 16), [0, 1], [-8, -2])}deg`,
          }}
        >
          <span style={{ background: "#2F9E5A", borderRadius: 999, padding: "4px 18px", fontSize: 38 }}>FREE</span>
          candidate portal
        </div>
      </div>
      <div
        style={{
          position: "absolute",
          top: 1070,
          left: 130,
          right: 130,
          display: "grid",
          gridTemplateColumns: "repeat(5, 1fr)",
          gap: 24,
          justifyItems: "center",
        }}
      >
        {FEATURE_ICONS.map((ic, i) => (
          <div
            key={ic}
            style={{
              width: 128,
              height: 128,
              borderRadius: 34,
              background: C.surface,
              border: `2px solid ${C.line}`,
              boxShadow: "0 16px 30px rgba(12,12,11,0.08)",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              position: "relative",
              ...pop(f, 92 + i * 3, 14, 30),
            }}
          >
            <Icon name={ic} size={58} color={i % 3 === 0 ? C.olive : C.ink} />
            <span
              style={{
                position: "absolute",
                top: -12,
                right: -12,
                fontFamily: body,
                fontWeight: 700,
                fontSize: 22,
                color: C.page,
                background: C.ink,
                borderRadius: 999,
                minWidth: 40,
                height: 40,
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              {i + 1}
            </span>
          </div>
        ))}
      </div>
    </AbsoluteFill>
  );
};

/* ---------------- Outro ---------------- */
export const OutroScene: React.FC = () => {
  const f = useCurrentFrame();
  const lines: { pre: string; key: string; at: number }[] = [
    { pre: "Find the", key: "job.", at: 60 },
    { pre: "Beat the", key: "ATS.", at: 81 },
    { pre: "Ace the", key: "interview.", at: 121 },
  ];
  return (
    <AbsoluteFill>
      <Backdrop />
      <div style={{ position: "absolute", top: 300, left: 0, right: 0, ...pop(f, 0, 18, 40) }}>
        <Wordmark size={110} />
      </div>
      <div style={{ position: "absolute", top: 520, left: 0, right: 0, display: "flex", justifyContent: "center", ...pop(f, 8, 16, 20) }}>
        <div
          style={{
            fontFamily: body,
            fontWeight: 700,
            fontSize: 56,
            color: C.page,
            background: C.ink,
            padding: "22px 48px",
            borderRadius: 999,
          }}
        >
          evalulabs.com
        </div>
      </div>
      <div style={{ position: "absolute", top: 780, left: 80, right: 80, textAlign: "center" }}>
        {lines.map((l) => (
          <div
            key={l.key}
            style={{
              fontFamily: display,
              fontWeight: 800,
              fontSize: 120,
              lineHeight: 1.15,
              color: C.ink,
              letterSpacing: -3,
              ...pop(f, l.at, 14, 40),
            }}
          >
            {l.pre} <span style={{ fontFamily: serif, fontWeight: 400, color: C.olive, letterSpacing: 0 }}>{l.key}</span>
          </div>
        ))}
      </div>
      <div
        style={{
          position: "absolute",
          top: 1480,
          left: 0,
          right: 0,
          display: "flex",
          justifyContent: "center",
          gap: 18,
          ...pop(f, 140, 16, 20),
        }}
      >
        {["Free for candidates", "Live jobs", "ATS check", "Mock interviews"].map((t) => (
          <div
            key={t}
            style={{
              fontFamily: body,
              fontWeight: 600,
              fontSize: 28,
              color: C.olive,
              background: C.oliveSoft,
              border: "2px solid rgba(111,122,31,0.25)",
              padding: "10px 22px",
              borderRadius: 999,
            }}
          >
            {t}
          </div>
        ))}
      </div>
    </AbsoluteFill>
  );
};
