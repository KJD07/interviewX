import React from "react";
import { AbsoluteFill, interpolate, useCurrentFrame } from "remotion";
import { C, body, display, mono, pop, prog, serif } from "../theme";

export type IconName =
  | "doc"
  | "briefcase"
  | "search"
  | "sliders"
  | "target"
  | "gauge"
  | "sparkle"
  | "clipboard"
  | "list"
  | "code"
  | "mic"
  | "star"
  | "chart"
  | "check"
  | "copy"
  | "pin";

const paths: Record<IconName, React.ReactNode> = {
  doc: (
    <>
      <path d="M6 3h8l5 5v13H6z" />
      <path d="M14 3v5h5M9 13h7M9 17h7" />
    </>
  ),
  briefcase: (
    <>
      <rect x="3" y="7" width="18" height="13" rx="2" />
      <path d="M9 7V5h6v2M3 12h18" />
    </>
  ),
  search: (
    <>
      <circle cx="11" cy="11" r="6.5" />
      <path d="M16 16l4.5 4.5" />
    </>
  ),
  sliders: (
    <>
      <path d="M4 7h10M18 7h2M4 17h2M10 17h10" />
      <circle cx="16" cy="7" r="2" />
      <circle cx="8" cy="17" r="2" />
    </>
  ),
  target: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <circle cx="12" cy="12" r="4.5" />
      <circle cx="12" cy="12" r="1" />
    </>
  ),
  gauge: (
    <>
      <path d="M4 17a8 8 0 1 1 16 0" />
      <path d="M12 17l4-6" />
    </>
  ),
  sparkle: <path d="M12 3l2 6 6 2-6 2-2 6-2-6-6-2 6-2z" />,
  clipboard: (
    <>
      <rect x="5" y="5" width="14" height="16" rx="2" />
      <path d="M9 5V3h6v2M9 11h6M9 15h4" />
    </>
  ),
  list: <path d="M8 6h12M8 12h12M8 18h12M4 6h.5M4 12h.5M4 18h.5" />,
  code: <path d="M9 7l-5 5 5 5M15 7l5 5-5 5" />,
  mic: (
    <>
      <rect x="9" y="3" width="6" height="11" rx="3" />
      <path d="M5 11a7 7 0 0 0 14 0M12 18v3" />
    </>
  ),
  star: <path d="M12 3l2.7 5.6 6.1.8-4.5 4.2 1.1 6.1L12 16.8 6.6 19.7l1.1-6.1L3.2 9.4l6.1-.8z" />,
  chart: <path d="M4 20V4M4 20h16M7 15l4-4 3 3 5-6" />,
  check: <path d="M5 12.5l4.5 4.5L19 7.5" />,
  copy: (
    <>
      <rect x="8" y="8" width="12" height="12" rx="2" />
      <path d="M16 8V5a1 1 0 0 0-1-1H5a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h3" />
    </>
  ),
  pin: (
    <>
      <path d="M12 21s-6-5.5-6-10a6 6 0 0 1 12 0c0 4.5-6 10-6 10z" />
      <circle cx="12" cy="11" r="2" />
    </>
  ),
};

export const Icon: React.FC<{ name: IconName; size?: number; color?: string; stroke?: number }> = ({
  name,
  size = 40,
  color = C.ink,
  stroke = 2,
}) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke={color}
    strokeWidth={stroke}
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    {paths[name]}
  </svg>
);

export const Card: React.FC<{ style?: React.CSSProperties; children: React.ReactNode }> = ({
  style,
  children,
}) => (
  <div
    style={{
      background: C.surface,
      borderRadius: 36,
      border: `2px solid ${C.line}`,
      boxShadow: "0 40px 80px rgba(12,12,11,0.10), 0 8px 18px rgba(12,12,11,0.05)",
      padding: 40,
      boxSizing: "border-box",
      ...style,
    }}
  >
    {children}
  </div>
);

/** App-style card header: icon tile, name, sub label and a "Free" badge. */
export const CardHeader: React.FC<{
  icon: IconName;
  name: string;
  sub?: string;
  badge?: string | null;
  start?: number;
}> = ({ icon, name, sub = "EvaluLabs candidate portal", badge = "Free", start = 14 }) => {
  const frame = useCurrentFrame();
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 24, marginBottom: 32 }}>
      <div
        style={{
          width: 84,
          height: 84,
          borderRadius: 24,
          background: C.ink,
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          flexShrink: 0,
        }}
      >
        <Icon name={icon} size={46} color={C.page} />
      </div>
      <div style={{ flex: 1 }}>
        <div style={{ fontFamily: display, fontWeight: 700, fontSize: 44, color: C.ink, lineHeight: 1.1 }}>
          {name}
        </div>
        <div
          style={{
            fontFamily: body,
            fontSize: 28,
            color: C.olive,
            fontWeight: 600,
            display: "flex",
            alignItems: "center",
            gap: 10,
            marginTop: 4,
          }}
        >
          <span style={{ width: 12, height: 12, borderRadius: 6, background: C.olive }} />
          {sub}
        </div>
      </div>
      {badge ? (
        <div
          style={{
            ...pop(frame, start, 14, 10),
            rotate: `${interpolate(prog(frame, start, 14), [0, 1], [-14, 6])}deg`,
            background: C.green,
            color: "white",
            fontFamily: body,
            fontWeight: 700,
            fontSize: 30,
            padding: "10px 22px",
            borderRadius: 999,
            display: "flex",
            alignItems: "center",
            gap: 8,
            boxShadow: "0 8px 20px rgba(47,158,90,0.35)",
          }}
        >
          <Icon name="check" size={28} color="white" stroke={3} />
          {badge}
        </div>
      ) : null}
    </div>
  );
};

export const Chip: React.FC<{
  children: React.ReactNode;
  tone?: "neutral" | "olive" | "warn" | "ink";
  style?: React.CSSProperties;
  size?: number;
}> = ({ children, tone = "neutral", style, size = 30 }) => {
  const tones = {
    neutral: { background: C.surfaceAlt, color: C.inkDim, border: `2px solid ${C.line}` },
    olive: { background: C.oliveSoft, color: C.olive, border: `2px solid rgba(111,122,31,0.25)` },
    warn: { background: C.warnSoft, color: C.warn, border: `2px solid rgba(180,115,30,0.3)` },
    ink: { background: C.ink, color: C.page, border: `2px solid ${C.ink}` },
  }[tone];
  return (
    <div
      style={{
        ...tones,
        fontFamily: body,
        fontWeight: 600,
        fontSize: size,
        padding: `${size * 0.3}px ${size * 0.7}px`,
        borderRadius: 999,
        display: "inline-flex",
        alignItems: "center",
        gap: 10,
        whiteSpace: "nowrap",
        ...style,
      }}
    >
      {children}
    </div>
  );
};

/** A grey placeholder line, like skeleton text. */
export const Line: React.FC<{ w: number | string; h?: number; color?: string; style?: React.CSSProperties }> = ({
  w,
  h = 18,
  color = "#ECE9E0",
  style,
}) => <div style={{ width: w, height: h, borderRadius: h, background: color, ...style }} />;

/** Mouse pointer moving through keyframes [frame, x, y]. */
export const Cursor: React.FC<{ keys: [number, number, number][]; clickAt?: number[] }> = ({
  keys,
  clickAt = [],
}) => {
  const frame = useCurrentFrame();
  const fr = keys.map((k) => k[0]);
  const opt = { extrapolateLeft: "clamp" as const, extrapolateRight: "clamp" as const };
  const x = interpolate(frame, fr, keys.map((k) => k[1]), opt);
  const y = interpolate(frame, fr, keys.map((k) => k[2]), opt);
  const pressed = clickAt.some((c) => frame >= c && frame < c + 6);
  const ring = clickAt.map((c) => prog(frame, c, 14)).find((p) => p > 0 && p < 1);
  return (
    <div
      style={{
        position: "absolute",
        left: x,
        top: y,
        opacity: prog(frame, fr[0], 8),
        zIndex: 50,
        pointerEvents: "none",
      }}
    >
      {ring !== undefined ? (
        <div
          style={{
            position: "absolute",
            left: -30 * ring - 6,
            top: -30 * ring - 6,
            width: 12 + 60 * ring,
            height: 12 + 60 * ring,
            borderRadius: "50%",
            border: `4px solid ${C.olive}`,
            opacity: 1 - ring,
          }}
        />
      ) : null}
      <svg width={54} height={54} viewBox="0 0 24 24" style={{ scale: pressed ? "0.85" : "1" }}>
        <path
          d="M4 2l15 9.5-6.5 1.4L9.5 20z"
          fill={C.ink}
          stroke="white"
          strokeWidth={1.5}
          strokeLinejoin="round"
        />
      </svg>
    </div>
  );
};

/** Horizontal score bar. */
export const Bar: React.FC<{ p: number; color?: string; h?: number }> = ({ p, color = C.olive, h = 22 }) => (
  <div style={{ height: h, borderRadius: h, background: "#EEEBE2", overflow: "hidden", flex: 1 }}>
    <div style={{ width: `${Math.max(0, Math.min(1, p)) * 100}%`, height: "100%", borderRadius: h, background: color }} />
  </div>
);

export const Mono: React.FC<{ children: React.ReactNode; style?: React.CSSProperties }> = ({ children, style }) => (
  <span style={{ fontFamily: mono, ...style }}>{children}</span>
);

/** Warm page background with a faint dot grid and a soft glow behind the card. */
export const Backdrop: React.FC = () => (
  <AbsoluteFill style={{ backgroundColor: C.page }}>
    <AbsoluteFill
      style={{
        backgroundImage: "radial-gradient(rgba(12,12,11,0.07) 2px, transparent 2px)",
        backgroundSize: "36px 36px",
      }}
    />
    <AbsoluteFill
      style={{
        background:
          "radial-gradient(ellipse 70% 32% at 50% 48%, rgba(111,122,31,0.14), rgba(242,240,234,0) 70%)",
      }}
    />
  </AbsoluteFill>
);

export const TOTAL_FEATURES = 13;
export const CARD_SCALE = 0.8;

/** Row of progress dots; the current one is a long olive pill. */
export const Dots: React.FC<{ index: number }> = ({ index }) => {
  const frame = useCurrentFrame();
  const grow = prog(frame, 0, 16);
  return (
    <div style={{ display: "flex", gap: 12, justifyContent: "center", alignItems: "center" }}>
      {Array.from({ length: TOTAL_FEATURES }).map((_, i) => {
        const n = i + 1;
        const current = n === index;
        return (
          <div
            key={i}
            style={{
              height: 14,
              width: current ? 14 + 40 * grow : 14,
              borderRadius: 7,
              background: n <= index ? C.olive : "rgba(12,12,11,0.16)",
            }}
          />
        );
      })}
    </div>
  );
};

/**
 * Layout for one numbered feature: dots, "#N Title", a kicker line and the product mock.
 * Captions and the footer are drawn by the parent video on top.
 */
export const FeatureShell: React.FC<{
  index: number;
  title: string;
  kicker: string;
  children: React.ReactNode;
}> = ({ index, title, kicker, children }) => {
  const frame = useCurrentFrame();
  return (
    <AbsoluteFill>
      <Backdrop />
      <div style={{ position: "absolute", top: 120, left: 0, right: 0 }}>
        <Dots index={index} />
      </div>
      <div
        style={{
          position: "absolute",
          top: 180,
          left: 80,
          right: 80,
          textAlign: "center",
          ...pop(frame, 0, 16, 30),
        }}
      >
        <div
          style={{
            fontFamily: display,
            fontWeight: 800,
            // Long titles ("#11 Mock interviews") shrink to stay on one line.
            fontSize: title.length > 14 ? 86 : 100,
            color: C.ink,
            letterSpacing: -2,
            lineHeight: 1.02,
          }}
        >
          <span style={{ fontFamily: serif, fontWeight: 400, color: C.olive, marginRight: 22, letterSpacing: 0 }}>
            #{index}
          </span>
          {title}
        </div>
        <div
          style={{
            fontFamily: body,
            fontSize: 44,
            fontWeight: 500,
            color: C.inkDim,
            marginTop: 18,
            ...pop(frame, 6, 16, 20),
          }}
        >
          {kicker}
        </div>
      </div>
      {/* Product mock, designed at 920x960 and scaled down so the presenter fits below. */}
      <div
        style={{
          position: "absolute",
          top: 452,
          left: 80,
          right: 80,
          height: 960,
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          scale: String(CARD_SCALE),
          transformOrigin: "50% 0%",
        }}
      >
        {children}
      </div>
    </AbsoluteFill>
  );
};
