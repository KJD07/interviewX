"use client";

import { useEffect, useRef, useState, type CSSProperties, type FocusEvent, type KeyboardEvent } from "react";
import Link from "next/link";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { FiCheck, FiCopy, FiMic, FiPause, FiPlay, FiPlayCircle, FiX } from "react-icons/fi";
import { useAuth } from "@/context/AuthContext";
import MarketingNav from "@/components/MarketingNav";
import MarketingFooter from "@/components/MarketingFooter";
import FaqSection from "@/components/FaqSection";
import { INTERVIEW_COMPANIES, JOB_COMPANIES } from "@/components/CompanyMarquee";
import { CountUp, DepthStage, Layer, Ring, Strip, TiltCard, Wave, useReveals, useRise } from "@/components/landing/kit";
import { INTERVIEW_FEATURES, PORTAL_FEATURES } from "@/app/home-content";
import { ATS_FREE_DAILY_LIMIT, PLANS } from "@/lib/plans";
import "./landing.css";

/* ------------------------------------------------------------------ */
/* Hero: a 3D stack of portal cards                                    */
/* ------------------------------------------------------------------ */

const ROLES = ["Frontend developer", "Data analyst", "Product manager", "Backend engineer"] as const;

/** Sample postings. `fit` is the sample match score for each role above, in order. */
const POOL = [
  { id: "fe", title: "Frontend Engineer", co: "Nimbus Pay", place: "Bengaluru", mode: "Hybrid", fit: [94, 41, 55, 62] },
  { id: "da", title: "Data Analyst", co: "Orbit Analytics", place: "Pune", mode: "On-site", fit: [38, 92, 60, 45] },
  { id: "apm", title: "Associate Product Manager", co: "Kite Labs", place: "Hyderabad", mode: "Hybrid", fit: [52, 66, 91, 40] },
  { id: "go", title: "Backend Engineer, Go", co: "Cloudnine", place: "India", mode: "Remote", fit: [58, 48, 37, 95] },
  { id: "fs", title: "Full-Stack Developer", co: "Example Labs", place: "Gurugram", mode: "Remote", fit: [86, 44, 50, 81] },
  { id: "ba", title: "Business Analyst", co: "Paperplane", place: "Mumbai", mode: "On-site", fit: [35, 79, 74, 33] },
];

function JobBoard() {
  const [role, setRole] = useState(0);
  const reduce = useReducedMotion();
  const name = "hm-role";
  const ranked = [...POOL].sort((a, b) => b.fit[role] - a.fit[role]).slice(0, 4);
  const spring = reduce ? { duration: 0 } : { type: "spring" as const, stiffness: 420, damping: 32 };

  return (
    <div className="hm-board">
      <div className="hm-board-head">
        <p className="hm-board-title">Live jobs</p>
        <p className="hm-board-sort">Best match first</p>
      </div>
      <fieldset className="hm-seg">
        <legend className="visually-hidden">Show jobs for</legend>
        {ROLES.map((r, i) => (
          <span key={r}>
            <input type="radio" name={name} id={`${name}-${i}`} value={r} checked={role === i} onChange={() => setRole(i)} />
            <label htmlFor={`${name}-${i}`}>{r}</label>
          </span>
        ))}
      </fieldset>
      <ol className="hm-jobs" aria-live="polite">
        <AnimatePresence initial={false} mode="popLayout">
          {ranked.map((j, i) => (
            <motion.li
              key={j.id}
              layout
              initial={{ opacity: 0, scale: 0.9 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.9 }}
              transition={spring}
              className="hm-job"
              data-top={i === 0 ? "" : undefined}
            >
              <span className="hm-job-mark" aria-hidden="true">{j.co[0]}</span>
              <span className="hm-job-text">
                <span className="hm-job-title">{j.title}</span>
                <span className="hm-job-meta">{j.co}, {j.place}</span>
              </span>
              <span className="hm-job-fit">{j.fit[role]}%</span>
            </motion.li>
          ))}
        </AnimatePresence>
      </ol>
    </div>
  );
}

function HeroScene({ target }: { target: React.RefObject<HTMLElement | null> }) {
  return (
    <DepthStage target={target} alt="Screenshot of the live jobs page with match scores">
      <Layer z={-160} delay={0.35} className="hm-l-tracker">
        <div className="hm-card hm-card-sky">
          <p className="hm-card-k">Tracker</p>
          <ul className="hm-mini-track">
            <li><span>Frontend Engineer</span><b data-tone="sun">Interviewing</b></li>
            <li><span>Full-Stack Developer</span><b>Applied</b></li>
            <li><span>React Developer</span><b data-tone="lime">Offer</b></li>
          </ul>
        </div>
      </Layer>
      <Layer z={0} delay={0.1} className="hm-l-board">
        <JobBoard />
      </Layer>
      <Layer z={130} delay={0.55} className="hm-l-ats">
        <div className="hm-card hm-card-coral hm-ats-card">
          <Ring value={78} label="ATS score 78 out of 100" />
          <div>
            <p className="hm-card-k">ATS check</p>
            <p className="hm-card-v">Add Next.js and Jest</p>
          </div>
        </div>
      </Layer>
      <Layer z={190} delay={0.75} className="hm-l-voice">
        <div className="hm-card hm-card-sun hm-voice-card">
          <FiMic size={20} aria-hidden="true" />
          <Wave />
          <span>Listening</span>
        </div>
      </Layer>
      <Layer z={240} delay={0.95} className="hm-l-offer">
        <div className="hm-sticker">
          <FiCheck size={18} aria-hidden="true" /> Offer received
        </div>
      </Layer>
    </DepthStage>
  );
}

/* ------------------------------------------------------------------ */
/* The six portal moves, each with a built sample of its screen        */
/* ------------------------------------------------------------------ */

const MOVE_LINKS = [
  { href: "/profile", label: "Open your profile" },
  { href: "/jobs", label: "Browse live jobs" },
  { href: "/jobs", label: "Check your resume" },
  { href: "/jobs", label: "Open the apply kit" },
  { href: "/profile?tab=applications", label: "Open the tracker" },
  { href: "/practice", label: "Start practising" },
];
const TAB_LABELS = ["Profile", "Live jobs", "ATS check", "Apply kit", "Tracker", "Practice"];
const TONES = ["lime", "sky", "coral", "sun", "mint", "peach"];

function ProfileScene() {
  return (
    <dl className="hm-fields">
      <div><dt>Name</dt><dd>Example Candidate</dd></div>
      <div><dt>Experience</dt><dd>Frontend Engineer, 2 years</dd></div>
      <div><dt>Education</dt><dd>B.Tech, Computer Science</dd></div>
      <div>
        <dt>Skills</dt>
        <dd className="hm-chips"><span>React</span><span>TypeScript</span><span>Node.js</span><span>SQL</span><span>Figma</span></dd>
      </div>
      <p className="hm-scene-note">Filled in from resume.pdf. Edit anything.</p>
    </dl>
  );
}

function JobsScene() {
  return (
    <ol className="hm-jobs">
      {POOL.slice(0, 4).map((j, i) => (
        <li key={j.id} className="hm-job" data-top={i === 0 ? "" : undefined}>
          <span className="hm-job-mark" aria-hidden="true">{j.co[0]}</span>
          <span className="hm-job-text">
            <span className="hm-job-title">{j.title}</span>
            <span className="hm-job-meta">{j.co}, {j.place}</span>
          </span>
          <span className="hm-job-fit">{j.fit[0] - i * 3}%</span>
        </li>
      ))}
    </ol>
  );
}

function AtsScene() {
  const parts = [{ label: "Keywords", v: 82 }, { label: "Experience", v: 70 }, { label: "Skills", v: 88 }];
  return (
    <div className="hm-ats">
      <Ring value={78} label="ATS score 78 out of 100" />
      <ul className="hm-bars">
        {parts.map((p) => (
          <li key={p.label}>
            <span>{p.label}</span>
            <span className="hm-bar" aria-hidden="true"><i style={{ "--v": p.v / 100 } as CSSProperties} /></span>
            <span className="num">{p.v}</span>
          </li>
        ))}
      </ul>
      <div className="hm-kw">
        <p>You match</p>
        <p className="hm-chips"><span data-ok="">React</span><span data-ok="">TypeScript</span><span data-ok="">REST</span></p>
        <p>Add these</p>
        <p className="hm-chips"><span data-miss="">Next.js</span><span data-miss="">Jest</span><span data-miss="">CI/CD</span></p>
      </div>
    </div>
  );
}

function KitScene() {
  const rows = [["Full name", "Example Candidate"], ["Email", "candidate@example.com"], ["LinkedIn", "linkedin.com/in/example"], ["Notice period", "30 days"]];
  return (
    <ul className="hm-kit">
      {rows.map(([k, v], i) => (
        <li key={k}>
          <span className="hm-kit-k">{k}</span>
          <span className="hm-kit-v">{v}</span>
          <span className="hm-kit-copy" data-done={i === 1 ? "" : undefined} aria-hidden="true">
            {i === 1 ? <FiCheck size={16} /> : <FiCopy size={16} />}
            {i === 1 ? "Copied" : "Copy"}
          </span>
        </li>
      ))}
    </ul>
  );
}

function TrackerScene() {
  const rows = [
    { t: "Frontend Engineer", c: "Nimbus Pay", s: "Interviewing", tone: "sun" },
    { t: "Full-Stack Developer", c: "Example Labs", s: "Applied", tone: "" },
    { t: "UI Engineer", c: "Found on LinkedIn", s: "Saved", tone: "soft" },
    { t: "React Developer", c: "Kite Labs", s: "Offer", tone: "lime" },
  ];
  return (
    <table className="hm-track">
      <thead><tr><th scope="col">Role</th><th scope="col">Status</th></tr></thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.t}>
            <td><span className="hm-job-title">{r.t}</span><span className="hm-job-meta">{r.c}</span></td>
            <td><span className="hm-status" data-tone={r.tone}>{r.s}</span></td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function PracticeScene() {
  return (
    <div className="hm-practice">
      <p className="hm-practice-src">Kite Labs question bank, frontend round</p>
      <p className="hm-practice-q">How would you stop a search box from calling the API on every keystroke?</p>
      <p className="hm-practice-a">I&rsquo;d debounce the input by about 300 ms and cancel the request that&rsquo;s still in flight&hellip;</p>
      <p className="hm-practice-score"><span className="hm-big-n">8</span><span>out of 10. Mention caching the last result.</span></p>
    </div>
  );
}

const SCENES = [ProfileScene, JobsScene, AtsScene, KitScene, TrackerScene, PracticeScene];

// How long each move stays open while the section autoplays.
const MOVE_MS = 6000;

function Moves({ gated }: { gated: (href: string) => string }) {
  const [active, setActive] = useState(0);
  const [ready, setReady] = useState(false);
  const reduce = useReducedMotion();
  const tabs = useRef<(HTMLButtonElement | null)[]>([]);
  const tablist = useRef<HTMLDivElement>(null);
  const section = useRef<HTMLElement>(null);
  const base = "hm-moves";
  useEffect(() => setReady(true), []);

  // Autoplay: the active tab's progress bar is a CSS animation; when it ends
  // the next move opens. It holds while the section is off screen, while the
  // pointer is on the scene or focus is in the tabs/panel, and stops for good
  // once the visitor picks a move or presses Pause. Never under reduced motion.
  const autoplay = !reduce;
  const [playing, setPlaying] = useState(true);
  const [inView, setInView] = useState(false);
  const [hovering, setHovering] = useState(false);
  const [focused, setFocused] = useState(false);
  const paused = !playing || !inView || hovering || focused;

  useEffect(() => {
    const el = section.current;
    if (!el) return;
    const io = new IntersectionObserver(([e]) => setInView(e.isIntersecting), { threshold: 0.35 });
    io.observe(el);
    return () => io.disconnect();
  }, []);

  // On narrow screens the tabs scroll sideways: keep the open one in view
  // without moving the page.
  useEffect(() => {
    const list = tablist.current;
    const tab = tabs.current[active];
    if (!list || !tab || list.scrollWidth <= list.clientWidth) return;
    const left = list.scrollLeft + tab.getBoundingClientRect().left - list.getBoundingClientRect().left - 8;
    list.scrollTo({ left, behavior: reduce ? "auto" : "smooth" });
  }, [active, reduce]);

  const choose = (i: number) => {
    setPlaying(false);
    setActive(i);
  };
  const advance = () => setActive((a) => (a + 1) % PORTAL_FEATURES.length);
  const holdFocus = {
    onFocus: () => setFocused(true),
    onBlur: (e: FocusEvent<HTMLElement>) => {
      if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setFocused(false);
    },
  };

  const onKey = (e: KeyboardEvent<HTMLButtonElement>, i: number) => {
    const n = PORTAL_FEATURES.length;
    const next =
      e.key === "ArrowDown" || e.key === "ArrowRight" ? (i + 1) % n
      : e.key === "ArrowUp" || e.key === "ArrowLeft" ? (i + n - 1) % n
      : e.key === "Home" ? 0
      : e.key === "End" ? n - 1
      : null;
    if (next === null) return;
    e.preventDefault();
    choose(next);
    tabs.current[next]?.focus();
  };

  return (
    <section
      ref={section}
      id="product"
      className="hm-section hm-moves"
      data-tone={TONES[active]}
      data-paused={paused ? "" : undefined}
      aria-labelledby={`${base}-h`}
    >
      <div className="container hm-moves-grid">
        <h2 id={`${base}-h`} className="hm-moves-h" data-reveal="">Resume to offer, in six moves</h2>
        <div className="hm-tabs-col" data-reveal="">
          <div ref={tablist} className="hm-tabs" role="tablist" aria-orientation="vertical" aria-label="Candidate portal" {...holdFocus}>
            {PORTAL_FEATURES.map((f, i) => (
              <button
                key={f.n}
                ref={(el) => {
                  tabs.current[i] = el;
                }}
                type="button"
                role="tab"
                id={`${base}-t${i}`}
                aria-controls={`${base}-p${i}`}
                aria-selected={active === i}
                tabIndex={active === i ? 0 : -1}
                onClick={() => choose(i)}
                onKeyDown={(e) => onKey(e, i)}
                className="hm-tab"
                data-tone={TONES[i]}
              >
                <span className="hm-tab-n num" aria-hidden="true">{i + 1}</span>
                {TAB_LABELS[i]}
                {autoplay && playing && active === i && (
                  <span
                    key={active}
                    className="hm-tab-progress"
                    style={{ "--move-ms": `${MOVE_MS}ms` } as CSSProperties}
                    aria-hidden="true"
                    onAnimationEnd={(e) => {
                      if (e.target === e.currentTarget) advance();
                    }}
                  />
                )}
              </button>
            ))}
          </div>
          {autoplay && (
            <button
              type="button"
              className="hm-autoplay"
              aria-pressed={!playing}
              onClick={() => setPlaying((p) => !p)}
            >
              {playing ? <FiPause size={16} aria-hidden="true" /> : <FiPlay size={16} aria-hidden="true" />}
              {playing ? "Pause the moves" : "Play the moves"}
            </button>
          )}
        </div>
        {PORTAL_FEATURES.map((f, i) => {
          const Scene = SCENES[i];
          const on = active === i;
          return (
            <div
              key={f.n}
              role="tabpanel"
              id={`${base}-p${i}`}
              aria-labelledby={`${base}-t${i}`}
              hidden={ready && !on}
              className="hm-panel"
              onPointerEnter={(e) => e.pointerType === "mouse" && setHovering(true)}
              onPointerLeave={() => setHovering(false)}
              {...holdFocus}
            >
              <div className="hm-flip">
                <motion.div
                  initial={false}
                  animate={on ? { rotateY: 0, opacity: 1, x: 0 } : { rotateY: -55, opacity: 0, x: 80 }}
                  transition={reduce ? { duration: 0 } : { type: "spring", stiffness: 120, damping: 18 }}
                >
                  <TiltCard className="hm-scene" max={6}>
                    <div data-slot={`move-${i + 1}`} data-kind="product" data-alt={`Screenshot of ${TAB_LABELS[i].toLowerCase()} in the candidate portal`}>
                      <Scene />
                    </div>
                  </TiltCard>
                </motion.div>
              </div>
              <div className="hm-panel-text">
                <h3>{f.title}</h3>
                <p>{f.body}</p>
                <Link href={gated(MOVE_LINKS[i].href)} className="hm-link">{MOVE_LINKS[i].label}</Link>
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}

/* ------------------------------------------------------------------ */
/* Figures                                                             */
/* ------------------------------------------------------------------ */

function Figures() {
  const items = [
    { node: <CountUp to={1100} suffix="+" />, what: "company career boards, swept for live jobs", tone: "lime" },
    { node: <CountUp to={ATS_FREE_DAILY_LIMIT} />, what: "free ATS resume checks every day", tone: "coral" },
    { node: <CountUp to={PLANS.max.monthlyLimit ?? 0} />, what: "AI mock interviews a month", tone: "sky" },
    { node: <span className="num">₹0</span>, what: "for candidates, with no card needed", tone: "sun" },
  ];
  return (
    <section className="hm-band hm-figures-band" aria-labelledby="hm-fig-h">
      <div className="container">
        <h2 id="hm-fig-h" className="hm-band-h" data-reveal="">All of it, free for candidates</h2>
        <dl className="hm-figures">
          {items.map((f, i) => (
            <div key={f.what} data-reveal="" style={{ "--i": i } as CSSProperties}>
              <TiltCard className="hm-fig" max={14} style={{ "--tone": `var(--c-${f.tone})` } as CSSProperties}>
                <dt className="hm-fig-n">{f.node}</dt>
                <dd>{f.what}</dd>
              </TiltCard>
            </div>
          ))}
        </dl>
      </div>
    </section>
  );
}

/* ------------------------------------------------------------------ */
/* Mock interviews                                                     */
/* ------------------------------------------------------------------ */

function Interviews({ gated }: { gated: (href: string) => string }) {
  const [insiders, verified, voice, scores] = INTERVIEW_FEATURES;
  const rubric = [{ label: "Communication", v: 7 }, { label: "Technical depth", v: 6 }, { label: "Problem solving", v: 8 }];
  return (
    <section id="interviews" className="hm-section hm-interviews" aria-labelledby="hm-int-h">
      <div className="container">
        <div className="hm-head-split" data-reveal="">
          <h2 id="hm-int-h">Then rehearse the real interview</h2>
          <p className="lead">An AI interviewer asks the company&rsquo;s own questions, follows up, and grades you strictly.</p>
        </div>
        <div className="hm-bento">
          <div className="hm-tile-wrap hm-span-7" data-reveal="" style={{ "--i": 0 } as CSSProperties}>
            <TiltCard className="hm-tile" max={5} style={{ "--tone": "var(--c-sun)" } as CSSProperties}>
              <div className="hm-chat" aria-hidden="true">
                <p className="hm-bubble" style={{ "--i": 1 } as CSSProperties}>Walk me through how you&rsquo;d cache this API.</p>
                <p className="hm-bubble" data-me="" style={{ "--i": 2 } as CSSProperties}>I&rsquo;d put a read-through cache in front of it, keyed by the query&hellip;</p>
                <p className="hm-bubble" style={{ "--i": 3 } as CSSProperties}>And when the cache goes stale?</p>
                <p className="hm-listening" style={{ "--i": 4 } as CSSProperties}><FiMic size={16} /> <Wave /> Listening</p>
              </div>
              <h3>{voice.title}</h3>
              <p>{voice.body}</p>
            </TiltCard>
          </div>
          <div className="hm-tile-wrap hm-span-5" data-reveal="" style={{ "--i": 1 } as CSSProperties}>
            <TiltCard className="hm-tile" max={5} style={{ "--tone": "var(--c-sky)" } as CSSProperties}>
              <ul className="hm-bars hm-bars-ten" aria-hidden="true">
                {rubric.map((r) => (
                  <li key={r.label}>
                    <span>{r.label}</span>
                    <span className="hm-bar"><i style={{ "--v": r.v / 10 } as CSSProperties} /></span>
                    <span className="num">{r.v}/10</span>
                  </li>
                ))}
              </ul>
              <h3>{scores.title}</h3>
              <p>{scores.body}</p>
            </TiltCard>
          </div>
          <div className="hm-tile-wrap hm-span-6" data-reveal="" style={{ "--i": 2 } as CSSProperties}>
            <TiltCard className="hm-tile hm-tile-text" max={5} style={{ "--tone": "var(--c-coral)" } as CSSProperties}>
              <h3>{insiders.title}</h3>
              <p>{insiders.body}</p>
            </TiltCard>
          </div>
          <div className="hm-tile-wrap hm-span-6" data-reveal="" style={{ "--i": 3 } as CSSProperties}>
            <TiltCard className="hm-tile hm-tile-text" max={5} style={{ "--tone": "var(--c-mint)" } as CSSProperties}>
              <h3>{verified.title}</h3>
              <p>{verified.body}</p>
              <Link href={gated("/companies")} className="hm-link">Browse companies</Link>
            </TiltCard>
          </div>
        </div>
      </div>
    </section>
  );
}

/* ------------------------------------------------------------------ */
/* Page                                                                */
/* ------------------------------------------------------------------ */

export default function HomeLanding() {
  const { user } = useAuth();
  const root = useRef<HTMLDivElement>(null);
  const hero = useRef<HTMLElement>(null);
  const tour = useRef<HTMLDialogElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const rise = useRise();
  const startHref = user ? "/dashboard" : "/register";
  const gated = (href: string) => (user ? href : `/login?next=${encodeURIComponent(href)}`);
  const cta = user ? "Go to dashboard" : "Get started for free";
  useReveals(root);

  return (
    <div className="hm" ref={root}>
      <MarketingNav />

      <main id="main">
        <section className="hm-hero" ref={hero} aria-labelledby="hm-hero-h">
          <div className="hm-hero-panel">
          <div className="container hm-hero-grid">
            <div className="hm-hero-text">
              <h1 id="hm-hero-h">
                <span className="hm-kicker">Free job portal and AI mock interviews</span>
                <motion.span className="hm-line" {...rise(0)}>Your whole job search,</motion.span>
                <motion.span className="hm-line hm-line-2" {...rise(0.12)}>on one screen.</motion.span>
              </h1>
              <motion.p className="lead" {...rise(0.24)}>
                Live jobs ranked for you, a free ATS check, AI mock interviews.
              </motion.p>
              <motion.div className="hm-actions" {...rise(0.36)}>
                <Link href={startHref} className="hm-btn">{cta}</Link>
                <button type="button" onClick={() => tour.current?.showModal()} className="hm-btn hm-btn-quiet" aria-haspopup="dialog">
                  <FiPlayCircle size={20} aria-hidden="true" /> Watch the tour
                </button>
              </motion.div>
              <motion.p className="hm-terms" {...rise(0.48)}>
                Free for candidates. No card needed. <Link href="/jobs">See every live job</Link>
              </motion.p>
            </div>
            <HeroScene target={hero} />
          </div>
          </div>
        </section>

        <div className="hm-strips">
          <Strip label="Practice interviews for" names={INTERVIEW_COMPANIES} tone="lime" />
          <Strip label="Live jobs from" names={JOB_COMPANIES} tone="coral" reverse />
        </div>

        <Moves gated={gated} />
        <Figures />
        <Interviews gated={gated} />

        <div className="hm-faq">
          <FaqSection />
        </div>

        <section className="hm-close" aria-labelledby="hm-close-h">
          <div className="container hm-close-grid">
            <div className="hm-close-text" data-reveal="">
              <h2 id="hm-close-h">Stop job hunting by guesswork.</h2>
              <p className="lead">Upload your resume and see jobs ranked for you in minutes.</p>
              <Link href={startHref} className="hm-btn hm-btn-ink">{cta}</Link>
              <Link href="/enterprise" className="hm-link" style={{ "--tone": "var(--color-ink)" } as CSSProperties}>
                Hiring? See our hiring management platform
              </Link>
            </div>
            <div className="hm-fan" aria-hidden="true">
              {POOL.slice(0, 3).map((j, i) => (
                <div key={j.id} className="hm-fan-card" style={{ "--i": i } as CSSProperties}>
                  <span className="hm-job-mark">{j.co[0]}</span>
                  <span className="hm-job-title">{j.title}</span>
                  <span className="hm-job-meta">{j.co}, {j.place}</span>
                  <span className="hm-job-fit">{j.fit[0] - i * 4}% match</span>
                </div>
              ))}
            </div>
          </div>
        </section>
      </main>

      <MarketingFooter />

      <dialog ref={tour} className="hm-dialog" aria-labelledby="hm-tour-title" onClose={() => video.current?.pause()}>
        <div className="hm-dialog-head">
          <h2 id="hm-tour-title">Candidate portal tour</h2>
          <button type="button" className="hm-icon-btn" aria-label="Close tour" onClick={() => tour.current?.close()}>
            <FiX size={20} aria-hidden="true" />
          </button>
        </div>
        <video
          ref={video}
          className="hm-video"
          controls
          playsInline
          preload="none"
          poster="/videos/candidate-portal-poster.jpg"
          aria-label="38-second tour of the EvaluLabs candidate portal"
        >
          <source src="/videos/candidate-portal.webm" type="video/webm" />
          <source src="/videos/candidate-portal.mp4" type="video/mp4" />
          <track kind="captions" src="/videos/candidate-portal.vtt" srcLang="en" label="English" />
        </video>
      </dialog>
    </div>
  );
}
