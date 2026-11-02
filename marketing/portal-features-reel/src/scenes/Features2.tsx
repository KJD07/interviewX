import React from "react";
import { useCurrentFrame } from "remotion";
import { C, body, count, display, mono, pop, prog, slide, typed } from "../theme";
import { Bar, Card, CardHeader, Chip, Cursor, FeatureShell, Icon } from "../ui/kit";

const label: React.CSSProperties = {
  fontFamily: body,
  fontSize: 24,
  fontWeight: 600,
  color: C.inkFaint,
  textTransform: "uppercase",
  letterSpacing: 2,
};
const text: React.CSSProperties = { fontFamily: body, fontSize: 32, color: C.ink, fontWeight: 600 };
const dim: React.CSSProperties = { fontFamily: body, fontSize: 27, color: C.inkDim, fontWeight: 500 };

/* ---------------- #8 Apply kit ---------------- */
export const ApplyKitScene: React.FC = () => {
  const f = useCurrentFrame();
  const fields: { k: string; v: string; fillAt: number }[] = [
    { k: "First name", v: "Aarav", fillAt: 84 },
    { k: "Last name", v: "Sharma", fillAt: 108 },
    { k: "Email", v: "aarav.sharma@mail.com", fillAt: 132 },
    { k: "LinkedIn", v: "linkedin.com/in/aarav", fillAt: 9999 },
  ];
  return (
    <FeatureShell index={8} title="Apply kit" kicker="Your details, copy-ready, on top of any form">
      <div style={{ position: "relative", width: 920, height: 900 }}>
        {/* the company's own application form */}
        <Card style={{ position: "absolute", left: 0, top: 0, width: 640, height: 820, padding: 34, ...pop(f, 2) }}>
          <div style={{ ...dim, fontSize: 24 }}>careers.nimbuspay.com</div>
          <div style={{ fontFamily: display, fontWeight: 700, fontSize: 40, margin: "8px 0 26px" }}>
            Apply: Software Engineer II
          </div>
          {fields.map((fl) => (
            <div key={fl.k} style={{ marginBottom: 24 }}>
              <div style={{ ...dim, fontSize: 24, marginBottom: 8 }}>{fl.k} *</div>
              <div
                style={{
                  height: 70,
                  borderRadius: 16,
                  border: `2px solid ${f >= fl.fillAt && f < fl.fillAt + 14 ? C.olive : C.line}`,
                  display: "flex",
                  alignItems: "center",
                  padding: "0 20px",
                  ...text,
                  fontSize: 24,
                  width: 340,
                  whiteSpace: "nowrap",
                  overflow: "hidden",
                }}
              >
                {f >= fl.fillAt ? fl.v : ""}
              </div>
            </div>
          ))}
        </Card>
        {/* floating apply kit */}
        <Card
          style={{
            position: "absolute",
            right: 0,
            top: 120,
            width: 520,
            padding: 30,
            border: `3px solid ${C.ink}`,
            ...pop(f, 18, 20, 80),
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 14, marginBottom: 20 }}>
            <Icon name="clipboard" size={40} />
            <div style={{ fontFamily: display, fontWeight: 700, fontSize: 36, flex: 1 }}>Apply kit</div>
            <Chip tone="olive" size={22}>
              Floating
            </Chip>
          </div>
          {fields.map((fl, i) => {
            const copied = f >= fl.fillAt - 8 && f < fl.fillAt + 22;
            return (
              <div
                key={fl.k}
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 14,
                  padding: "14px 0",
                  borderBottom: i < fields.length - 1 ? `2px solid ${C.line}` : "none",
                }}
              >
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ ...label, fontSize: 19 }}>{fl.k}</div>
                  <div style={{ ...text, fontSize: 26, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                    {fl.v}
                  </div>
                </div>
                <div
                  style={{
                    width: 64,
                    height: 64,
                    borderRadius: 16,
                    background: copied ? C.olive : C.surfaceAlt,
                    border: `2px solid ${copied ? C.olive : C.line}`,
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                  }}
                >
                  <Icon name={copied ? "check" : "copy"} size={32} color={copied ? "white" : C.ink} />
                </div>
              </div>
            );
          })}
          <div
            style={{
              marginTop: 20,
              padding: "16px 0",
              borderRadius: 18,
              background: C.ink,
              color: C.page,
              textAlign: "center",
              fontFamily: body,
              fontWeight: 700,
              fontSize: 26,
            }}
          >
            Open application form ↗
          </div>
        </Card>
      </div>
      <Cursor
        keys={[
          [50, 600, 900],
          [68, 800, 340],
          [80, 800, 340],
          [92, 800, 440],
          [104, 800, 440],
          [116, 800, 540],
          [128, 800, 540],
          [160, 500, 760],
        ]}
        clickAt={[76, 100, 124]}
      />
    </FeatureShell>
  );
};

/* ---------------- #9 Tracker ---------------- */
const statusTone: Record<string, "neutral" | "olive" | "warn" | "ink"> = {
  Saved: "neutral",
  Applied: "warn",
  Interview: "olive",
  Offer: "ink",
};

export const TrackerScene: React.FC = () => {
  const f = useCurrentFrame();
  const rows = [
    { co: "Nimbus Pay", role: "Software Engineer II", status: f < 132 ? "Applied" : "Interview", note: "HR call Thu, 4 pm" },
    { co: "Kite Labs", role: "Frontend Developer", status: "Applied", note: "Referral from Riya" },
    { co: "Cloudnine", role: "Backend Engineer", status: "Saved", note: "" },
    { co: "Zentro", role: "SDE I (found on LinkedIn)", status: "Applied", note: "Added manually", manual: true },
  ];
  return (
    <FeatureShell index={9} title="Job tracker" kicker="Save, share and track every application">
      <Card style={{ width: 920, ...pop(f, 4) }}>
        <div style={{ display: "flex", gap: 12, marginBottom: 26 }}>
          <Chip tone="ink">Applications · 4</Chip>
          <Chip>Saved jobs · 12</Chip>
          <div style={{ flex: 1 }} />
          <div style={{ position: "relative" }}>
            <Chip>↗ Share</Chip>
            <div
              style={{
                position: "absolute",
                top: -66,
                right: 0,
                whiteSpace: "nowrap",
                ...pop(f, 64, 10, 10),
                opacity: f >= 64 && f < 120 ? prog(f, 64, 10) : 0,
              }}
            >
              <Chip tone="olive" size={24}>
                Link copied
              </Chip>
            </div>
          </div>
        </div>
        <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
          {rows.map((r, i) => (
            <div
              key={r.co}
              style={{
                padding: "22px 24px",
                borderRadius: 24,
                border: `2px solid ${r.manual ? C.olive : C.line}`,
                background: r.manual ? "rgba(111,122,31,0.05)" : C.surface,
                ...(r.manual ? pop(f, 196, 16, 30) : slide(f, 14 + i * 8, 120)),
              }}
            >
              <div style={{ display: "flex", alignItems: "center", gap: 18 }}>
                <div
                  style={{
                    width: 64,
                    height: 64,
                    borderRadius: 18,
                    background: C.ink,
                    color: C.page,
                    fontFamily: display,
                    fontWeight: 800,
                    fontSize: 30,
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                  }}
                >
                  {r.co[0]}
                </div>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ ...text, fontSize: 30 }}>{r.role}</div>
                  <div style={{ ...dim, fontSize: 24 }}>{r.co}</div>
                </div>
                <div style={{ scale: i === 0 ? String(1 + 0.15 * Math.sin(prog(f, 132, 14) * Math.PI)) : "1" }}>
                  <Chip tone={statusTone[r.status]} size={26}>
                    {r.status}
                  </Chip>
                </div>
              </div>
              {r.note ? (
                <div style={{ ...dim, fontSize: 24, marginTop: 12, marginLeft: 82, display: "flex", gap: 10, alignItems: "center" }}>
                  <Icon name="list" size={24} color={C.inkFaint} /> {r.note}
                </div>
              ) : null}
            </div>
          ))}
        </div>
        <div style={{ display: "flex", gap: 10, marginTop: 26, justifyContent: "center", ...pop(f, 84, 14, 10) }}>
          {["Saved", "Applied", "Interview", "Offer"].map((s, i) => (
            <React.Fragment key={s}>
              <Chip tone={statusTone[s]} size={24}>
                {s}
              </Chip>
              {i < 3 ? <span style={{ ...dim, alignSelf: "center" }}>→</span> : null}
            </React.Fragment>
          ))}
        </div>
      </Card>
      <Cursor keys={[[30, 600, 800], [50, 830, 70], [66, 830, 70], [118, 780, 190], [134, 780, 190], [170, 700, 520]]} clickAt={[58, 128]} />
    </FeatureShell>
  );
};

/* ---------------- #10 Role practice ---------------- */
const CODE = `function twoSum(nums, target) {
  const seen = new Map();
  for (let i = 0; i < nums.length; i++) {
    const need = target - nums[i];
    if (seen.has(need)) return [seen.get(need), i];
    seen.set(nums[i], i);
  }
}`;

export const PracticeScene: React.FC = () => {
  const f = useCurrentFrame();
  const tracks = [
    { k: "Nimbus Pay question bank", n: 14, icon: "star" as const },
    { k: "JavaScript & React", n: 18, icon: "code" as const },
    { k: "Coding problems", n: 6, icon: "code" as const },
    { k: "HR & Behavioral", n: 10, icon: "mic" as const },
  ];
  const code = typed(f, CODE, 80, 130);
  const active = (i: number) => f >= [140, 180, 214, 226][i] && f < [180, 214, 279, 279][i];
  return (
    <FeatureShell index={10} title="Role practice" kicker="The questions this job is likely to ask">
      <Card style={{ width: 920, ...pop(f, 4) }}>
        <div style={{ ...dim, fontSize: 26 }}>Practising for</div>
        <div style={{ fontFamily: display, fontWeight: 700, fontSize: 40, marginBottom: 22 }}>
          Software Engineer II · Nimbus Pay
        </div>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 14 }}>
          {tracks.map((t, i) => (
            <div
              key={t.k}
              style={{
                padding: "18px 20px",
                borderRadius: 20,
                border: `2px solid ${active(i) ? C.olive : C.line}`,
                background: active(i) ? C.oliveSoft : C.surfaceAlt,
                display: "flex",
                alignItems: "center",
                gap: 14,
                ...pop(f, 14 + i * 7, 14, 16),
              }}
            >
              <Icon name={t.icon} size={34} color={C.olive} />
              <div style={{ flex: 1 }}>
                <div style={{ ...text, fontSize: 25, lineHeight: 1.2 }}>{t.k}</div>
                <div style={{ ...dim, fontSize: 22 }}>{t.n} questions</div>
              </div>
            </div>
          ))}
        </div>
        <div
          style={{
            marginTop: 26,
            borderRadius: 22,
            background: "#1B1B18",
            padding: "24px 26px",
            height: 340,
            ...pop(f, 62, 16, 30),
          }}
        >
          <div style={{ display: "flex", gap: 10, marginBottom: 14 }}>
            {["#E06C5B", "#E2B54A", "#7DB35A"].map((c) => (
              <span key={c} style={{ width: 16, height: 16, borderRadius: 8, background: c }} />
            ))}
            <span style={{ fontFamily: mono, fontSize: 20, color: "#8B8A81", marginLeft: 12 }}>two_sum.js · JavaScript</span>
          </div>
          <pre style={{ margin: 0, fontFamily: mono, fontSize: 23, lineHeight: 1.5, color: "#E9E6DA", whiteSpace: "pre" }}>
            {code}
            <span style={{ color: C.oliveBright, opacity: Math.floor(f / 10) % 2 ? 0 : 1 }}>▍</span>
          </pre>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 18, marginTop: 24, ...pop(f, 246, 16, 20) }}>
          <div style={{ fontFamily: display, fontWeight: 800, fontSize: 64, color: C.olive }}>8.5</div>
          <div style={{ ...dim, fontSize: 28 }}>/ 10 · scored instantly against the ideal answer</div>
        </div>
      </Card>
    </FeatureShell>
  );
};

/* ---------------- #11 AI mock interview ---------------- */
export const MockInterviewScene: React.FC = () => {
  const f = useCurrentFrame();
  const q = "Walk me through how you'd design a URL shortener.";
  const a = "I'd start with the write path: hash the long URL, store it, then cache hot links…";
  const listening = f >= 128 && f < 196;
  return (
    <FeatureShell index={11} title="Mock interviews" kicker="AI interviewer, modelled on real companies">
      <Card style={{ width: 920, ...pop(f, 4) }}>
        <div style={{ display: "flex", alignItems: "center", gap: 16, marginBottom: 30 }}>
          <span style={{ width: 20, height: 20, borderRadius: 10, background: "#D2463A", opacity: Math.floor(f / 15) % 2 ? 0.4 : 1 }} />
          <div style={{ ...text, fontSize: 30, flex: 1 }}>Kite Labs · SDE II · Technical round</div>
          <span style={{ fontFamily: mono, fontSize: 28, color: C.inkDim }}>
            {`12:${String(40 + Math.floor(f / 30)).padStart(2, "0")}`}
          </span>
        </div>
        <div style={{ display: "flex", gap: 18, ...slide(f, 12, -80) }}>
          <div
            style={{
              width: 76,
              height: 76,
              borderRadius: 38,
              background: C.ink,
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              flexShrink: 0,
            }}
          >
            <Icon name="sparkle" size={40} color={C.page} />
          </div>
          <div
            style={{
              background: C.surfaceAlt,
              border: `2px solid ${C.line}`,
              borderRadius: "8px 30px 30px 30px",
              padding: "22px 26px",
              ...text,
              fontSize: 32,
              lineHeight: 1.35,
              minHeight: 90,
            }}
          >
            {typed(f, q, 18, 50)}
          </div>
        </div>
        <div style={{ display: "flex", gap: 18, marginTop: 30, justifyContent: "flex-end", ...slide(f, 118, 80) }}>
          <div
            style={{
              background: C.ink,
              color: C.page,
              borderRadius: "30px 8px 30px 30px",
              padding: "22px 26px",
              maxWidth: 640,
              fontFamily: body,
              fontSize: 30,
              fontWeight: 500,
              lineHeight: 1.35,
            }}
          >
            {listening ? (
              <div style={{ display: "flex", alignItems: "center", gap: 7, height: 70 }}>
                {Array.from({ length: 22 }).map((_, i) => (
                  <div
                    key={i}
                    style={{
                      width: 9,
                      borderRadius: 5,
                      background: C.oliveBright,
                      height: 14 + 50 * Math.abs(Math.sin(f / 4 + i * 0.9) * Math.sin(f / 9 + i * 0.4)),
                    }}
                  />
                ))}
              </div>
            ) : (
              typed(f, a, 196, 30)
            )}
          </div>
        </div>
        <div
          style={{
            marginTop: 40,
            display: "flex",
            alignItems: "center",
            gap: 24,
            padding: "22px 26px",
            borderRadius: 26,
            background: listening ? C.oliveSoft : C.surfaceAlt,
            border: `2px solid ${listening ? "rgba(111,122,31,0.35)" : C.line}`,
            ...pop(f, 110, 14, 16),
          }}
        >
          <div
            style={{
              width: 92,
              height: 92,
              borderRadius: 46,
              background: listening ? C.olive : C.ink,
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              boxShadow: listening ? `0 0 0 ${10 + 8 * Math.sin(f / 5)}px rgba(111,122,31,0.18)` : "none",
            }}
          >
            <Icon name="mic" size={48} color="white" />
          </div>
          <div style={{ flex: 1 }}>
            <div style={{ ...text, fontSize: 32 }}>Voice mode</div>
            <div style={{ ...dim, fontSize: 26 }}>{listening ? "Listening… speak naturally" : "Speak or type your answer"}</div>
          </div>
        </div>
        <div style={{ display: "flex", gap: 12, marginTop: 26, flexWrap: "wrap", ...pop(f, 84, 14, 10) }}>
          <Chip size={24}>Company-specific tone</Chip>
          <Chip size={24}>45–60 min rounds</Chip>
          <Chip size={24} tone="olive">
            Up to 50 a month, free
          </Chip>
        </div>
      </Card>
    </FeatureShell>
  );
};

/* ---------------- #12 Honest scores ---------------- */
export const ScoresScene: React.FC = () => {
  const f = useCurrentFrame();
  const scores = [
    { k: "Communication", v: 7 },
    { k: "Technical depth", v: 6 },
    { k: "Problem solving", v: 8 },
    { k: "Overall", v: 7 },
  ];
  const feedback = [
    { good: true, t: "Clear structure: requirements first, then design" },
    { good: false, t: "Mention caching and rate limits earlier" },
    { good: false, t: "Back trade-offs with numbers (QPS, storage)" },
  ];
  return (
    <FeatureShell index={12} title="Honest scores" kicker="A strict 0–10 rubric, with what to fix">
      <Card style={{ width: 920, ...pop(f, 4) }}>
        <CardHeader icon="gauge" name="Interview report" sub="Kite Labs · SDE II" badge={null} />
        <div style={{ display: "flex", flexDirection: "column", gap: 24 }}>
          {scores.map((s, i) => {
            const p = prog(f, 80 + i * 10, 30);
            const overall = s.k === "Overall";
            return (
              <div key={s.k} style={{ display: "flex", alignItems: "center", gap: 22, ...slide(f, 20 + i * 8, 60) }}>
                <div style={{ width: 270, ...text, fontSize: overall ? 34 : 30, fontWeight: overall ? 800 : 600 }}>{s.k}</div>
                <Bar p={(s.v / 10) * p} h={overall ? 30 : 22} color={overall ? C.ink : C.olive} />
                <div style={{ width: 120, textAlign: "right", fontFamily: display, fontWeight: 800, fontSize: overall ? 52 : 44 }}>
                  {(s.v * p).toFixed(0)}
                  <span style={{ fontSize: 26, color: C.inkFaint }}>/10</span>
                </div>
              </div>
            );
          })}
        </div>
        <div style={{ ...label, marginTop: 40, marginBottom: 14 }}>Feedback</div>
        <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
          {feedback.map((fb, i) => (
            <div
              key={fb.t}
              style={{
                display: "flex",
                alignItems: "center",
                gap: 16,
                padding: "18px 22px",
                borderRadius: 20,
                background: fb.good ? C.oliveSoft : C.warnSoft,
                ...slide(f, 166 + i * 9, 80),
              }}
            >
              <div
                style={{
                  width: 40,
                  height: 40,
                  borderRadius: 20,
                  background: fb.good ? C.olive : C.warn,
                  color: "white",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  fontFamily: body,
                  fontWeight: 800,
                  fontSize: 26,
                  flexShrink: 0,
                }}
              >
                {fb.good ? "✓" : "!"}
              </div>
              <div style={{ ...text, fontSize: 28, fontWeight: 500 }}>{fb.t}</div>
            </div>
          ))}
        </div>
      </Card>
    </FeatureShell>
  );
};

/* ---------------- #13 Progress ---------------- */
export const ProgressScene: React.FC = () => {
  const f = useCurrentFrame();
  const pts = [4.2, 4.8, 4.5, 5.6, 6.1, 5.9, 6.8, 7.4, 7.8];
  const w = 820;
  const h = 300;
  const xy = pts.map((v, i) => [(i / (pts.length - 1)) * w, h - ((v - 3) / 6) * h]);
  const d = xy.map(([x, y], i) => `${i ? "L" : "M"}${x.toFixed(1)},${y.toFixed(1)}`).join(" ");
  const draw = prog(f, 30, 60);
  const len = 1100;
  const last = xy[Math.min(pts.length - 1, Math.floor(draw * (pts.length - 1)))];
  return (
    <FeatureShell index={13} title="Progress" kicker="Watch your scores climb">
      <Card style={{ width: 920, ...pop(f, 4) }}>
        <div style={{ display: "flex", gap: 16, marginBottom: 30 }}>
          {[
            { k: "Sessions", v: `${count(f, 9, 10, 40)}` },
            { k: "Latest", v: `${(count(f, 78, 10, 50, 42) / 10).toFixed(1)}` },
            { k: "Change", v: `+${(count(f, 36, 10, 50) / 10).toFixed(1)}` },
          ].map((s) => (
            <div key={s.k} style={{ flex: 1, padding: "20px 22px", borderRadius: 22, background: C.surfaceAlt, border: `2px solid ${C.line}` }}>
              <div style={{ ...label, fontSize: 20 }}>{s.k}</div>
              <div style={{ fontFamily: display, fontWeight: 800, fontSize: 56, color: s.k === "Change" ? C.olive : C.ink }}>{s.v}</div>
            </div>
          ))}
        </div>
        <div style={{ ...dim, marginBottom: 14 }}>Overall score, last 9 interviews</div>
        <svg width={w + 40} height={h + 30} style={{ overflow: "visible" }}>
          {[0, 1, 2, 3].map((i) => (
            <line key={i} x1={0} x2={w} y1={(i / 3) * h} y2={(i / 3) * h} stroke={C.line} strokeWidth={2} />
          ))}
          <path
            d={`${d} L${w},${h} L0,${h} Z`}
            fill="rgba(111,122,31,0.12)"
            style={{ clipPath: `inset(0 ${(1 - draw) * 100}% 0 0)` }}
          />
          <path d={d} fill="none" stroke={C.olive} strokeWidth={8} strokeLinecap="round" strokeLinejoin="round" strokeDasharray={len} strokeDashoffset={len * (1 - draw)} />
          <circle cx={last[0]} cy={last[1]} r={14} fill={C.surface} stroke={C.olive} strokeWidth={7} opacity={draw > 0 ? 1 : 0} />
        </svg>
        <div
          style={{
            marginTop: 36,
            display: "flex",
            alignItems: "center",
            gap: 20,
            padding: "22px 24px",
            borderRadius: 24,
            border: `3px solid ${C.olive}`,
            background: "rgba(111,122,31,0.05)",
            ...pop(f, 92, 18, 40),
          }}
        >
          <Icon name="briefcase" size={48} color={C.olive} />
          <div style={{ flex: 1 }}>
            <div style={{ ...text, fontSize: 30 }}>Real interview logged</div>
            <div style={{ ...dim, fontSize: 25 }}>Nimbus Pay · Round 2 · Questions asked + how it went</div>
          </div>
          <Chip tone="olive" size={24}>
            Saved
          </Chip>
        </div>
      </Card>
    </FeatureShell>
  );
};

