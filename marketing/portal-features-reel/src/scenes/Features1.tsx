import React from "react";
import { interpolate, useCurrentFrame } from "remotion";
import { C, body, count, display, pop, prog, slide, typed } from "../theme";
import { Bar, Card, CardHeader, Chip, Cursor, FeatureShell, Icon, Line } from "../ui/kit";

const label: React.CSSProperties = {
  fontFamily: body,
  fontSize: 26,
  fontWeight: 600,
  color: C.inkFaint,
  textTransform: "uppercase",
  letterSpacing: 2,
};
const text: React.CSSProperties = { fontFamily: body, fontSize: 34, color: C.ink, fontWeight: 600 };
const dim: React.CSSProperties = { fontFamily: body, fontSize: 28, color: C.inkDim, fontWeight: 500 };

/* ---------------- #1 Profile from resume ---------------- */
export const ProfileScene: React.FC = () => {
  const f = useCurrentFrame();
  const upload = prog(f, 30, 40);
  const rows: { k: string; v: string }[] = [
    { k: "Experience", v: "SDE I · Kite Labs · 2023 – now" },
    { k: "Education", v: "B.Tech, Computer Science · 2023" },
    { k: "Projects", v: "Job-match recommender (Python)" },
  ];
  const skills = ["React", "Node.js", "TypeScript", "SQL", "Python", "AWS"];
  return (
    <FeatureShell index={1} title="Instant profile" kicker="Built from your resume, once">
      <Card style={{ width: 920, ...pop(f, 4) }}>
        <CardHeader icon="doc" name="Your profile" sub="Auto-filled · edit anytime" />
        <div
          style={{
            border: `3px dashed ${upload < 1 ? C.olive : C.line}`,
            borderRadius: 24,
            padding: "22px 26px",
            display: "flex",
            alignItems: "center",
            gap: 20,
            background: C.surfaceAlt,
          }}
        >
          <Icon name="doc" size={48} color={C.olive} />
          <div style={{ flex: 1 }}>
            <div style={{ ...text, fontSize: 30 }}>Aarav_Sharma_Resume.pdf</div>
            <div style={{ display: "flex", alignItems: "center", gap: 16, marginTop: 10 }}>
              <Bar p={upload} h={14} />
              <span style={{ ...dim, fontSize: 24, width: 110, textAlign: "right" }}>
                {upload < 1 ? `${Math.round(upload * 100)}%` : "Parsed ✓"}
              </span>
            </div>
          </div>
        </div>

        <div style={{ display: "flex", gap: 24, alignItems: "center", marginTop: 34, ...pop(f, 84) }}>
          <div
            style={{
              width: 96,
              height: 96,
              borderRadius: 48,
              background: C.oliveSoft,
              color: C.olive,
              fontFamily: display,
              fontWeight: 800,
              fontSize: 40,
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            AS
          </div>
          <div>
            <div style={{ fontFamily: display, fontWeight: 700, fontSize: 46, color: C.ink }}>
              {typed(f, "Aarav Sharma", 88, 14)}
            </div>
            <div style={dim}>{typed(f, "Software Engineer · Bengaluru", 98, 16)}</div>
          </div>
        </div>

        <div style={{ ...label, marginTop: 34 }}>Skills</div>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 14, marginTop: 14 }}>
          {skills.map((s, i) => (
            <div key={s} style={pop(f, 144 + i * 5, 14, 16)}>
              <Chip tone="olive">{s}</Chip>
            </div>
          ))}
        </div>

        <div style={{ marginTop: 26, display: "flex", flexDirection: "column", gap: 18 }}>
          {rows.map((r, i) => (
            <div
              key={r.k}
              style={{
                display: "flex",
                alignItems: "center",
                gap: 18,
                padding: "18px 22px",
                borderRadius: 20,
                background: C.surfaceAlt,
                border: `2px solid ${C.line}`,
                ...slide(f, [176, 188, 210][i], 80),
              }}
            >
              <div
                style={{
                  width: 44,
                  height: 44,
                  borderRadius: 22,
                  background: C.olive,
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                }}
              >
                <Icon name="check" size={28} color="white" stroke={3} />
              </div>
              <div style={{ width: 200, ...label, fontSize: 24 }}>{r.k}</div>
              <div style={{ ...text, fontSize: 30, flex: 1 }}>{r.v}</div>
            </div>
          ))}
        </div>
      </Card>
    </FeatureShell>
  );
};

/* ---------------- shared job row ---------------- */
type Job = { title: string; company: string; place: string; mode: string; age: string; match?: number };

export const JobRow: React.FC<{ job: Job; style?: React.CSSProperties; highlight?: string; matchP?: number }> = ({
  job,
  style,
  highlight,
  matchP = 1,
}) => {
  let titleNode: React.ReactNode = job.title;
  if (highlight) {
    const i = job.title.toLowerCase().indexOf(highlight.toLowerCase());
    if (i >= 0) {
      titleNode = (
        <>
          {job.title.slice(0, i)}
          <span style={{ background: "rgba(142,155,42,0.28)", borderRadius: 8, padding: "0 4px" }}>
            {job.title.slice(i, i + highlight.length)}
          </span>
          {job.title.slice(i + highlight.length)}
        </>
      );
    }
  }
  return (
    <div
      style={{
        display: "flex",
        alignItems: "center",
        gap: 22,
        padding: "22px 24px",
        borderRadius: 24,
        border: `2px solid ${C.line}`,
        background: C.surface,
        ...style,
      }}
    >
      <div
        style={{
          width: 72,
          height: 72,
          borderRadius: 20,
          background: C.ink,
          color: C.page,
          fontFamily: display,
          fontWeight: 800,
          fontSize: 34,
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          flexShrink: 0,
        }}
      >
        {job.company[0]}
      </div>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ ...text, fontSize: 32, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
          {titleNode}
        </div>
        <div style={{ ...dim, fontSize: 25, marginTop: 4 }}>
          {job.company} · {job.place} · {job.mode} · {job.age}
        </div>
      </div>
      {job.match !== undefined ? (
        <div
          style={{
            fontFamily: display,
            fontWeight: 800,
            fontSize: 34,
            color: job.match >= 80 ? C.olive : job.match >= 60 ? C.warn : C.inkFaint,
            background: job.match >= 80 ? C.oliveSoft : job.match >= 60 ? C.warnSoft : "#EEEBE2",
            padding: "10px 18px",
            borderRadius: 18,
            opacity: matchP,
            scale: String(0.6 + 0.4 * matchP),
          }}
        >
          {Math.round(job.match * matchP)}%
        </div>
      ) : null}
    </div>
  );
};

/* ---------------- #2 Live jobs ---------------- */
export const LiveJobsScene: React.FC = () => {
  const f = useCurrentFrame();
  const jobs: Job[] = [
    { title: "Backend Engineer, Payments", company: "Cloudnine", place: "Hyderabad", mode: "Hybrid", age: "5h ago" },
    { title: "Software Engineer II", company: "Nimbus Pay", place: "Bengaluru", mode: "Hybrid", age: "1d ago" },
    { title: "Frontend Developer", company: "Kite Labs", place: "Remote, India", mode: "Remote", age: "2d ago" },
    { title: "Data Analyst", company: "Orbit Analytics", place: "Pune", mode: "Onsite", age: "3d ago" },
  ];
  return (
    <FeatureShell index={2} title="Live jobs" kicker="Straight from company career boards">
      <Card style={{ width: 920, ...pop(f, 4) }}>
        <CardHeader icon="briefcase" name="Live jobs" sub="India first · Worldwide toggle" />
        <div style={{ display: "flex", alignItems: "baseline", gap: 18 }}>
          <div style={{ fontFamily: display, fontWeight: 800, fontSize: 120, color: C.ink, letterSpacing: -3 }}>
            {count(f, 1100, 40, 50).toLocaleString("en-IN")}+
          </div>
          <div style={{ ...dim, fontSize: 34 }}>company career boards</div>
        </div>
        <div style={{ display: "flex", gap: 14, marginTop: 8, marginBottom: 30 }}>
          <div style={pop(f, 150, 14, 12)}>
            <Chip tone="ink">
              <Icon name="pin" size={28} color={C.page} /> India first
            </Chip>
          </div>
          <div style={pop(f, 186, 14, 12)}>
            <Chip tone="olive">↻ Refreshed every 5 hours</Chip>
          </div>
        </div>
        <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
          {jobs.map((j, i) => (
            <JobRow key={j.title} job={j} style={slide(f, 92 + i * 10, 140)} />
          ))}
        </div>
      </Card>
    </FeatureShell>
  );
};

/* ---------------- #3 Smart search ---------------- */
export const SearchScene: React.FC = () => {
  const f = useCurrentFrame();
  const phaseB = f >= 128;
  const query = phaseB ? typed(f, "front end", 130, 12) : typed(f, "sde", 86, 10);
  const expands = phaseB ? ["frontend", "front-end", "React · UI skills"] : ["software development engineer", "software engineer", "developer"];
  const base = phaseB ? 146 : 100;
  const results: { job: Job; hl: string }[] = phaseB
    ? [
        { job: { title: "Senior Front-End Engineer", company: "Nimbus Pay", place: "Bengaluru", mode: "Hybrid", age: "1d" }, hl: "Front-End" },
        { job: { title: "Frontend Developer (React)", company: "Kite Labs", place: "Remote", mode: "Remote", age: "2d" }, hl: "Frontend" },
        { job: { title: "UI Engineer", company: "Cloudnine", place: "Hyderabad", mode: "Hybrid", age: "4d" }, hl: "UI" },
      ]
    : [
        { job: { title: "Software Development Engineer II", company: "Cloudnine", place: "Hyderabad", mode: "Hybrid", age: "6h" }, hl: "Software Development Engineer" },
        { job: { title: "SDE-1, Platform", company: "Kite Labs", place: "Bengaluru", mode: "Onsite", age: "1d" }, hl: "SDE" },
        { job: { title: "Senior Software Engineer", company: "Nimbus Pay", place: "Remote", mode: "Remote", age: "2d" }, hl: "Software Engineer" },
      ];
  return (
    <FeatureShell index={3} title="Smart search" kicker="Understands how you actually search">
      <Card style={{ width: 920, ...pop(f, 4) }}>
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 20,
            padding: "26px 30px",
            borderRadius: 28,
            border: `3px solid ${C.ink}`,
            background: C.surface,
          }}
        >
          <Icon name="search" size={48} color={C.ink} />
          <div style={{ fontFamily: body, fontSize: 48, fontWeight: 600, color: C.ink, flex: 1 }}>
            {query || (f < 86 ? <span style={{ color: C.inkFaint, fontWeight: 500 }}>Roles, skills, companies</span> : null)}
            <span style={{ opacity: Math.floor(f / 12) % 2 ? 0 : 1, color: C.olive }}>|</span>
          </div>
        </div>
        <div style={{ ...dim, fontSize: 26, marginTop: 26, marginBottom: 12, opacity: prog(f, base - 4, 10) }}>
          Also searching for
        </div>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 12, minHeight: 64 }}>
          {expands.map((e, i) => (
            <div key={e} style={pop(f, base + i * 5, 12, 12)}>
              <Chip tone="olive" size={28}>
                {e}
              </Chip>
            </div>
          ))}
        </div>
        <div style={{ display: "flex", flexDirection: "column", gap: 16, marginTop: 30 }}>
          {results.map((r, i) => (
            <JobRow key={r.job.title} job={r.job} highlight={r.hl} style={slide(f, base + 18 + i * 8, 120)} />
          ))}
        </div>
      </Card>
    </FeatureShell>
  );
};

/* ---------------- #4 Filters ---------------- */
export const FiltersScene: React.FC = () => {
  const f = useCurrentFrame();
  const modeSel = interpolate(prog(f, 90, 16), [0, 1], [0, 1]);
  const lo = interpolate(prog(f, 120, 26), [0, 1], [0, 2]);
  const hi = interpolate(prog(f, 120, 26), [0, 1], [15, 5]);
  const days = ["1 day", "3 days", "7 days", "30 days"];
  const daySel = f >= 160;
  const segW = 840 / 3;
  return (
    <FeatureShell index={4} title="Sharp filters" kicker="Narrow thousands of jobs in seconds">
      <Card style={{ width: 920, ...pop(f, 4) }}>
        <div style={{ ...label }}>Location</div>
        <div style={{ display: "flex", gap: 14, marginTop: 14 }}>
          {["Bengaluru", "Pune", "Remote"].map((l, i) => (
            <div key={l} style={pop(f, 56 + i * 6, 14, 12)}>
              <Chip tone="ink">
                <Icon name="pin" size={26} color={C.page} /> {l} ×
              </Chip>
            </div>
          ))}
        </div>

        <div style={{ ...label, marginTop: 40 }}>Work mode</div>
        <div
          style={{
            position: "relative",
            display: "flex",
            marginTop: 14,
            borderRadius: 22,
            background: "#EEEBE2",
            padding: 8,
            width: 840,
            boxSizing: "content-box",
          }}
        >
          <div
            style={{
              position: "absolute",
              top: 8,
              left: 8 + segW * modeSel,
              width: segW,
              height: 72,
              borderRadius: 16,
              background: C.surface,
              boxShadow: "0 4px 12px rgba(0,0,0,0.08)",
            }}
          />
          {["Remote", "Hybrid", "Onsite"].map((m, i) => (
            <div
              key={m}
              style={{
                position: "relative",
                width: segW,
                height: 72,
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                ...text,
                fontSize: 30,
                color: Math.round(modeSel) === i ? C.ink : C.inkFaint,
              }}
            >
              {m}
            </div>
          ))}
        </div>

        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", marginTop: 40 }}>
          <div style={label}>Experience</div>
          <div style={{ ...text, color: C.olive }}>
            {Math.round(lo)} – {Math.round(hi) >= 15 ? "15+" : Math.round(hi)} years
          </div>
        </div>
        <div style={{ position: "relative", height: 60, marginTop: 10 }}>
          <div style={{ position: "absolute", top: 24, left: 0, right: 0, height: 12, borderRadius: 6, background: "#EEEBE2" }} />
          <div
            style={{
              position: "absolute",
              top: 24,
              left: `${(lo / 15) * 100}%`,
              width: `${((hi - lo) / 15) * 100}%`,
              height: 12,
              borderRadius: 6,
              background: C.olive,
            }}
          />
          {[lo, hi].map((v, i) => (
            <div
              key={i}
              style={{
                position: "absolute",
                top: 6,
                left: `calc(${(v / 15) * 100}% - 24px)`,
                width: 48,
                height: 48,
                borderRadius: 24,
                background: C.surface,
                border: `5px solid ${C.olive}`,
                boxSizing: "border-box",
              }}
            />
          ))}
        </div>

        <div style={{ ...label, marginTop: 34 }}>Posted within</div>
        <div style={{ display: "flex", gap: 14, marginTop: 14 }}>
          {days.map((d) => (
            <Chip key={d} tone={daySel && d === "7 days" ? "ink" : "neutral"}>
              {d}
            </Chip>
          ))}
        </div>

        <div
          style={{
            marginTop: 40,
            padding: "24px 28px",
            borderRadius: 24,
            background: C.ink,
            color: C.page,
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
          }}
        >
          <span style={{ fontFamily: body, fontSize: 32, fontWeight: 600 }}>Show jobs</span>
          <span style={{ fontFamily: display, fontSize: 44, fontWeight: 800 }}>
            {count(f, 184, 56, 130, 12480).toLocaleString("en-IN")}
          </span>
        </div>
      </Card>
      <Cursor
        keys={[
          [70, 760, 700],
          [86, 450, 610],
          [104, 450, 610],
          [118, 20, 790],
          [146, 140, 790],
          [154, 420, 960],
          [166, 420, 960],
          [200, 600, 1100],
        ]}
        clickAt={[88, 158]}
      />
    </FeatureShell>
  );
};

/* ---------------- #5 Best match ---------------- */
export const BestMatchScene: React.FC = () => {
  const f = useCurrentFrame();
  const on = prog(f, 34, 12);
  const sortP = prog(f, 54, 26);
  const jobs: (Job & { from: number; to: number })[] = [
    { title: "Data Analyst", company: "Orbit Analytics", place: "Pune", mode: "Onsite", age: "3d", match: 38, from: 0, to: 3 },
    { title: "Frontend Developer", company: "Kite Labs", place: "Remote", mode: "Remote", age: "2d", match: 84, from: 1, to: 1 },
    { title: "QA Engineer", company: "Cloudnine", place: "Hyderabad", mode: "Hybrid", age: "1d", match: 61, from: 2, to: 2 },
    { title: "Software Engineer II", company: "Nimbus Pay", place: "Bengaluru", mode: "Hybrid", age: "1d", match: 92, from: 3, to: 0 },
  ];
  const rowH = 132;
  return (
    <FeatureShell index={5} title="Best match" kicker="Every job scored against your profile">
      <Card style={{ width: 920, ...pop(f, 4) }}>
        <div style={{ display: "flex", alignItems: "center", gap: 22, marginBottom: 20 }}>
          <div
            style={{
              width: 112,
              height: 62,
              borderRadius: 31,
              background: on > 0.5 ? C.olive : "#D9D6CC",
              position: "relative",
            }}
          >
            <div
              style={{
                position: "absolute",
                top: 7,
                left: 7 + 50 * on,
                width: 48,
                height: 48,
                borderRadius: 24,
                background: "white",
                boxShadow: "0 3px 8px rgba(0,0,0,0.2)",
              }}
            />
          </div>
          <div style={{ fontFamily: display, fontWeight: 700, fontSize: 46 }}>Best match</div>
          <div style={{ flex: 1 }} />
          <Chip tone={on > 0.5 ? "olive" : "neutral"} size={26}>
            Sort: {on > 0.5 ? "Highest match %" : "Most recent"}
          </Chip>
        </div>
        <div style={{ display: "flex", gap: 12, flexWrap: "wrap", marginBottom: 28, ...pop(f, 10, 14, 10) }}>
          {["Skills", "Target role", "Experience fit", "Location", "Work mode"].map((s) => (
            <Chip key={s} size={24}>
              {s}
            </Chip>
          ))}
        </div>
        <div style={{ position: "relative", height: rowH * 4 }}>
          {jobs.map((j) => {
            const y = interpolate(sortP, [0, 1], [j.from * rowH, j.to * rowH]);
            const faded = j.match! < 45 ? interpolate(sortP, [0, 1], [1, 0.35]) : 1;
            return (
              <div key={j.title} style={{ position: "absolute", top: y, left: 0, right: 0, opacity: faded }}>
                <JobRow job={j} matchP={prog(f, 40, 30)} />
              </div>
            );
          })}
        </div>
        <div style={{ ...dim, marginTop: 18, textAlign: "center", opacity: prog(f, 96, 14) }}>
          Strong matches first · weak ones filtered out
        </div>
      </Card>
      <Cursor keys={[[14, 700, 760], [30, 70, 100], [44, 70, 100], [70, 760, 900]]} clickAt={[34]} />
    </FeatureShell>
  );
};

/* ---------------- #6 ATS check ---------------- */
export const AtsScene: React.FC = () => {
  const f = useCurrentFrame();
  const score = count(f, 78, 40, 50);
  const ring = prog(f, 40, 50);
  const r = 120;
  const circ = 2 * Math.PI * r;
  const parts = [
    { k: "Skills & keywords", got: 46, of: 60 },
    { k: "Experience", got: 15, of: 15 },
    { k: "Job title", got: 8, of: 10 },
    { k: "Education", got: 5, of: 5 },
    { k: "Resume structure", got: 4, of: 10 },
  ];
  const matched = ["React", "TypeScript", "REST APIs", "Node.js"];
  const missing = ["Docker", "GraphQL", "CI/CD"];
  return (
    <FeatureShell index={6} title="Free ATS check" kicker="See your resume the way an ATS does">
      <Card style={{ width: 920, ...pop(f, 4) }}>
        <div style={{ display: "flex", gap: 36, alignItems: "center" }}>
          <div style={{ position: "relative", width: 280, height: 280, flexShrink: 0 }}>
            <svg width={280} height={280} style={{ rotate: "-90deg" }}>
              <circle cx={140} cy={140} r={r} fill="none" stroke="#EEEBE2" strokeWidth={26} />
              <circle
                cx={140}
                cy={140}
                r={r}
                fill="none"
                stroke={C.olive}
                strokeWidth={26}
                strokeLinecap="round"
                strokeDasharray={circ}
                strokeDashoffset={circ * (1 - 0.78 * ring)}
              />
            </svg>
            <div
              style={{
                position: "absolute",
                inset: 0,
                display: "flex",
                flexDirection: "column",
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <div style={{ fontFamily: display, fontWeight: 800, fontSize: 96, lineHeight: 1 }}>{score}</div>
              <div style={{ ...dim, fontSize: 26 }}>ATS score</div>
            </div>
          </div>
          <div style={{ flex: 1, display: "flex", flexDirection: "column", gap: 16 }}>
            {parts.map((p, i) => (
              <div key={p.k} style={slide(f, 110 + i * 6, 60)}>
                <div style={{ display: "flex", justifyContent: "space-between", ...dim, fontSize: 25, marginBottom: 6 }}>
                  <span>{p.k}</span>
                  <span style={{ color: C.ink, fontWeight: 700 }}>
                    {p.got}/{p.of}
                  </span>
                </div>
                <Bar p={(p.got / p.of) * prog(f, 114 + i * 6, 30)} h={14} color={p.got / p.of < 0.6 ? C.warn : C.olive} />
              </div>
            ))}
          </div>
        </div>
        <div style={{ ...label, marginTop: 36 }}>Keywords you match</div>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 12, marginTop: 14 }}>
          {matched.map((k, i) => (
            <div key={k} style={pop(f, 156 + i * 5, 12, 12)}>
              <Chip tone="olive">
                <Icon name="check" size={26} color={C.olive} stroke={3} /> {k}
              </Chip>
            </div>
          ))}
        </div>
        <div style={{ ...label, marginTop: 30 }}>Missing — add these</div>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 12, marginTop: 14 }}>
          {missing.map((k, i) => (
            <div key={k} style={pop(f, 200 + i * 6, 12, 12)}>
              <Chip tone="warn">+ {k}</Chip>
            </div>
          ))}
        </div>
        <div
          style={{
            marginTop: 34,
            padding: "18px 24px",
            borderRadius: 20,
            background: C.oliveSoft,
            color: C.olive,
            fontFamily: body,
            fontWeight: 700,
            fontSize: 30,
            textAlign: "center",
            ...pop(f, 56, 14, 10),
          }}
        >
          5 jobs a day free · ₹199/mo for unlimited
        </div>
      </Card>
    </FeatureShell>
  );
};

/* ---------------- #7 Match this JD ---------------- */
export const TailorScene: React.FC = () => {
  const f = useCurrentFrame();
  const after = prog(f, 72, 30);
  const scoreA = 62;
  const scoreB = count(f, 88, 72, 50, 62);
  const hl = (start: number) => ({
    background: `rgba(142,155,42,${0.3 * prog(f, start, 12)})`,
    borderRadius: 8,
    padding: "2px 6px",
  });
  return (
    <FeatureShell index={7} title="Match this JD" kicker="A tailored copy of your resume, per job">
      <Card style={{ width: 920, ...pop(f, 4) }}>
        <div style={{ display: "flex", alignItems: "center", gap: 24, marginBottom: 30 }}>
          <div style={{ textAlign: "center" }}>
            <div style={{ ...label, fontSize: 22 }}>Original</div>
            <div style={{ fontFamily: display, fontWeight: 800, fontSize: 80, color: C.inkFaint }}>{scoreA}</div>
          </div>
          <div style={{ flex: 1, height: 6, background: C.line, borderRadius: 3, position: "relative" }}>
            <div style={{ width: `${after * 100}%`, height: 6, background: C.olive, borderRadius: 3 }} />
            <div style={{ position: "absolute", right: -6, top: -17, color: C.olive, fontSize: 34, fontFamily: body }}>▶</div>
          </div>
          <div style={{ textAlign: "center" }}>
            <div style={{ ...label, fontSize: 22, color: C.olive }}>Tailored</div>
            <div style={{ fontFamily: display, fontWeight: 800, fontSize: 80, color: C.olive }}>{scoreB}</div>
          </div>
        </div>
        <div
          style={{
            border: `2px solid ${C.line}`,
            borderRadius: 24,
            padding: 34,
            background: C.surfaceAlt,
            fontFamily: body,
            fontSize: 28,
            color: C.inkDim,
            lineHeight: 1.6,
          }}
        >
          <div style={{ fontFamily: display, fontWeight: 800, fontSize: 40, color: C.ink, textAlign: "center" }}>
            Aarav Sharma
          </div>
          <Line w="60%" h={12} style={{ margin: "10px auto 22px" }} />
          <div style={{ ...label, fontSize: 22, color: C.ink, borderBottom: `2px solid ${C.ink}`, marginBottom: 10 }}>
            Skills
          </div>
          <div>
            <b style={{ color: C.ink }}>Languages:</b> TypeScript, Python, SQL
          </div>
          <div>
            <b style={{ color: C.ink }}>Frameworks:</b>{" "}
            <span style={hl(92)}>{f < 96 ? "ReactJS" : "React"}</span>, Node.js,{" "}
            <span style={hl(104)}>{f < 108 ? "Postgres" : "PostgreSQL"}</span>
          </div>
          <div style={{ ...slide(f, 118, 60), ...hl(118), display: "block" }}>
            <b style={{ color: C.ink }}>Additional:</b> Docker, CI/CD
          </div>
          <div style={{ ...label, fontSize: 22, color: C.ink, borderBottom: `2px solid ${C.ink}`, margin: "18px 0 10px" }}>
            Experience
          </div>
          <Line w="92%" h={12} style={{ marginBottom: 14 }} />
          <Line w="78%" h={12} style={{ marginBottom: 14 }} />
          <Line w="85%" h={12} />
        </div>
        <div style={{ display: "flex", gap: 14, marginTop: 28, flexWrap: "wrap" }}>
          <div style={pop(f, 226, 12, 12)}>
            <Chip tone="ink">1 page → 1 page</Chip>
          </div>
          <div style={pop(f, 162, 12, 12)}>
            <Chip tone="olive">
              <Icon name="check" size={26} color={C.olive} stroke={3} /> Never invents experience
            </Chip>
          </div>
          <div style={pop(f, 240, 12, 12)}>
            <Chip>PDF + .tex</Chip>
          </div>
        </div>
      </Card>
    </FeatureShell>
  );
};
