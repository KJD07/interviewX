"use client";

import { useEffect, useRef, useState, type CSSProperties, type KeyboardEvent } from "react";
import Link from "next/link";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { FiCheck, FiVideo } from "react-icons/fi";
import MarketingNav from "@/components/MarketingNav";
import MarketingFooter from "@/components/MarketingFooter";
import PartnerReferralBanner from "@/components/PartnerReferralBanner";
import EnterpriseInterestForm from "@/components/EnterpriseInterestForm";
import { FaqAccordion } from "@/components/FaqSection";
import EnterprisePricingCard, { ENTERPRISE_PRICE_PER_SEAT_RUPEES } from "@/components/EnterprisePricingCard";
import { DepthStage, Layer, Ring, Strip, TiltCard, Wave, useReveals, useRise } from "@/components/landing/kit";
import { useCurrency, formatPrice } from "@/lib/currency";
import { ENTERPRISE_FAQS } from "./faqs";
import "@/app/landing.css";

/* ------------------------------------------------------------------ */
/* Hero: the hiring workspace as a 3D stack                            */
/* ------------------------------------------------------------------ */

const ROUNDS = ["Technical screen", "HR round", "System design"] as const;

/** Sample candidates. `score` is the sample 0 to 10 rubric score for each round above, in order. */
const CANDIDATES = [
  { id: "mk", name: "Meera K.", note: "Finished 2 hours ago", score: [9, 7, 6] },
  { id: "pn", name: "Priya N.", note: "Finished yesterday", score: [8, 6, 7] },
  { id: "am", name: "Aarav M.", note: "Finished yesterday", score: [7, 9, 5] },
  { id: "ds", name: "Dev S.", note: "Finished 3 days ago", score: [6, 8, 9] },
  { id: "rt", name: "Rohan T.", note: "Finished 3 days ago", score: [5, 5, 8] },
];

function Shortlist() {
  const [round, setRound] = useState(0);
  const reduce = useReducedMotion();
  const name = "hm-round";
  const ranked = [...CANDIDATES].sort((a, b) => b.score[round] - a.score[round]).slice(0, 4);
  const spring = reduce ? { duration: 0 } : { type: "spring" as const, stiffness: 420, damping: 32 };

  return (
    <div className="hm-board">
      <div className="hm-board-head">
        <p className="hm-board-title">Shortlist</p>
        <p className="hm-board-sort">Highest score first</p>
      </div>
      <fieldset className="hm-seg">
        <legend className="visually-hidden">Show scores for</legend>
        {ROUNDS.map((r, i) => (
          <span key={r}>
            <input type="radio" name={name} id={`${name}-${i}`} value={r} checked={round === i} onChange={() => setRound(i)} />
            <label htmlFor={`${name}-${i}`}>{r}</label>
          </span>
        ))}
      </fieldset>
      <ol className="hm-jobs" aria-live="polite">
        <AnimatePresence initial={false} mode="popLayout">
          {ranked.map((c, i) => (
            <motion.li
              key={c.id}
              layout
              initial={{ opacity: 0, scale: 0.9 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.9 }}
              transition={spring}
              className="hm-job"
              data-top={i === 0 ? "" : undefined}
            >
              <span className="hm-job-mark" aria-hidden="true">{c.name[0]}</span>
              <span className="hm-job-text">
                <span className="hm-job-title">{c.name}</span>
                <span className="hm-job-meta">{c.note}</span>
              </span>
              <span className="hm-job-fit">{c.score[round]}/10</span>
            </motion.li>
          ))}
        </AnimatePresence>
      </ol>
    </div>
  );
}

const INVITE_SERIES = [1, 2, 1, 3, 2, 4, 3, 5, 4, 6, 5, 7];

function Sparkline() {
  const w = 240;
  const h = 64;
  const pad = 4;
  const max = Math.max(...INVITE_SERIES);
  const pts = INVITE_SERIES.map((v, i) => [
    pad + (i / (INVITE_SERIES.length - 1)) * (w - pad * 2),
    pad + (1 - v / max) * (h - pad * 2),
  ]);
  const line = pts.map(([x, y]) => `${x},${y}`).join(" ");
  const [lx, ly] = pts[pts.length - 1];
  return (
    <svg className="hm-spark" viewBox={`0 0 ${w} ${h}`} aria-hidden="true">
      <polyline points={line} pathLength={1} className="hm-spark-line" />
      <circle cx={lx} cy={ly} r="5" className="hm-spark-dot" />
    </svg>
  );
}

function HeroScene({ target }: { target: React.RefObject<HTMLElement | null> }) {
  return (
    <DepthStage target={target} alt="Screenshot of the enterprise dashboard with scored candidates">
      <Layer z={-160} delay={0.35} className="hm-l-tracker">
        <div className="hm-card hm-card-sky">
          <p className="hm-card-k">Invites sent, last 12 weeks</p>
          <Sparkline />
          <p className="hm-card-v">8 of 10 seats used</p>
        </div>
      </Layer>
      <Layer z={0} delay={0.1} className="hm-l-board">
        <Shortlist />
      </Layer>
      <Layer z={130} delay={0.55} className="hm-l-ats">
        <div className="hm-card hm-card-coral hm-ats-card">
          <Ring value={9} max={10} label="Score 9 out of 10" />
          <div>
            <p className="hm-card-k">Report ready</p>
            <p className="hm-card-v">Technical screen</p>
          </div>
        </div>
      </Layer>
      <Layer z={190} delay={0.75} className="hm-l-voice">
        <div className="hm-card hm-card-sun hm-voice-card">
          <FiVideo size={20} aria-hidden="true" />
          <Wave />
          <span>Live now</span>
        </div>
      </Layer>
      <Layer z={240} delay={0.95} className="hm-l-offer">
        <div className="hm-sticker">
          <FiCheck size={18} aria-hidden="true" /> Onsite invite sent
        </div>
      </Layer>
    </DepthStage>
  );
}

/* ------------------------------------------------------------------ */
/* Point of view: the same round from the desk and from the seat       */
/* ------------------------------------------------------------------ */

const POVS = [
  {
    id: "manager",
    tab: "From the desk",
    who: "Hiring manager",
    body: "The workspace you run: a job opening and its applicants, the bank, the invites, who is live, and the scored report you select or reject from.",
    src: "/enterprise/desk.mp4",
    poster: "/enterprise/desk.jpg",
    tone: "lime",
  },
  {
    id: "candidate",
    tab: "From the seat",
    who: "Candidate",
    body: "What they open: your job page and a prefilled application, the invite, consent, a spoken answer, the code editor, and the proctoring flags.",
    src: "/enterprise/seat.mp4",
    poster: "/enterprise/seat.jpg",
    tone: "sky",
  },
] as const;

function PointOfView() {
  const [active, setActive] = useState(0);
  const [visible, setVisible] = useState(false);
  const stage = useRef<HTMLDivElement>(null);
  const tabs = useRef<(HTMLButtonElement | null)[]>([]);
  const warmed = useRef(new Set<string>());
  const reduce = useReducedMotion();
  const pov = POVS[active];
  const base = "hm-pov";

  // Films load only once the section is near the screen.
  useEffect(() => {
    const node = stage.current;
    if (!node) return;
    const io = new IntersectionObserver(
      ([entry]) => {
        if (!entry.isIntersecting) return;
        setVisible(true);
        io.disconnect();
      },
      { rootMargin: "240px" },
    );
    io.observe(node);
    return () => io.disconnect();
  }, []);

  // The other film is fetched only after the one on screen can play.
  const warmTheOther = () => {
    const other = POVS[(active + 1) % POVS.length];
    if (warmed.current.has(other.src)) return;
    warmed.current.add(other.src);
    const link = document.createElement("link");
    link.rel = "prefetch";
    link.as = "video";
    link.href = other.src;
    document.head.appendChild(link);
  };

  const onKey = (e: KeyboardEvent<HTMLButtonElement>, i: number) => {
    const n = POVS.length;
    const next =
      e.key === "ArrowDown" || e.key === "ArrowRight" ? (i + 1) % n
      : e.key === "ArrowUp" || e.key === "ArrowLeft" ? (i + n - 1) % n
      : null;
    if (next === null) return;
    e.preventDefault();
    setActive(next);
    tabs.current[next]?.focus();
  };

  return (
    <section id="product" className="hm-section hm-moves" data-tone={pov.tone} aria-labelledby={`${base}-h`}>
      <div className="container hm-moves-grid">
        <div className="hm-moves-h hm-head-split" data-reveal="">
          <h2 id={`${base}-h`}>Watch it from the desk, then from the seat</h2>
          <p className="lead">Two films of the same round. Switch between the hiring manager and the candidate.</p>
        </div>
        <div data-reveal="">
        <div className="hm-tabs" role="tablist" aria-orientation="vertical" aria-label="Point of view">
          {POVS.map((p, i) => (
            <button
              key={p.id}
              ref={(el) => {
                tabs.current[i] = el;
              }}
              type="button"
              role="tab"
              id={`${base}-t${i}`}
              aria-controls={`${base}-p`}
              aria-selected={active === i}
              tabIndex={active === i ? 0 : -1}
              onClick={() => setActive(i)}
              onKeyDown={(e) => onKey(e, i)}
              className="hm-tab"
              data-tone={p.tone}
            >
              <span className="hm-tab-n num" aria-hidden="true">{i + 1}</span>
              {p.tab}
            </button>
          ))}
        </div>
        <p className="hm-pov-body">{pov.body}</p>
        </div>
        <div role="tabpanel" id={`${base}-p`} aria-labelledby={`${base}-t${active}`} className="hm-panel">
          <div className="hm-flip" ref={stage}>
            <motion.div
              key={pov.id}
              initial={reduce ? false : { rotateY: -40, opacity: 0, x: 60 }}
              animate={{ rotateY: 0, opacity: 1, x: 0 }}
              transition={reduce ? { duration: 0 } : { type: "spring", stiffness: 120, damping: 18 }}
            >
              <TiltCard className="hm-scene hm-scene-video" max={4}>
                <span className="hm-video-tag">{pov.who}</span>
                <video
                  key={pov.src}
                  className="hm-film"
                  poster={pov.poster}
                  src={visible ? pov.src : undefined}
                  autoPlay
                  muted
                  playsInline
                  preload="none"
                  onCanPlay={warmTheOther}
                  onEnded={() => setActive((a) => (a + 1) % POVS.length)}
                  aria-label={`Film of the round, ${pov.tab.toLowerCase()}`}
                />
              </TiltCard>
            </motion.div>
          </div>
        </div>
      </div>
    </section>
  );
}

/* ------------------------------------------------------------------ */
/* What it is: the hiring stages the platform covers (answer-first)    */
/* ------------------------------------------------------------------ */

const STAGES = [
  { title: "Job posting", body: "A public job page with location, experience, skills and your own screening questions. It also appears in the EvaluLabs jobs search.", tone: "lime" },
  { title: "Applicant matching", body: "Candidates apply with a prefilled profile, and each applicant gets a match score against your description.", tone: "sky" },
  { title: "Talent search", body: "Paste a job description to rank candidate profiles who have not applied, with their contact details.", tone: "mint" },
  { title: "AI interviews", body: "Structured rounds in voice or text from your question bank, including coding and system design in an editor.", tone: "coral" },
  { title: "Proctoring", body: "Optional camera checks for no face, multiple faces, a phone in frame and tab switches, with short clips and a live view.", tone: "sun" },
  { title: "Decisions", body: "Rubric scores, the transcript and a by-topic breakdown. Select or reject, then download the shortlist CSV.", tone: "peach" },
] as const;

function WhatItIs() {
  return (
    <section id="hiring-management" className="hm-section" aria-labelledby="hm-what-h">
      <div className="container">
        <div className="hm-head-split" data-reveal="">
          <h2 id="hm-what-h">One hiring management platform, from job post to shortlist</h2>
          <p className="lead">
            EvaluLabs Enterprise is a hiring management service for screening. It runs every step between a job
            opening and a shortlist in one place: post the job, match applicants, interview them with AI on your own
            questions, and decide from scored reports.
          </p>
        </div>
        <ul className="hm-bento hm-stages">
          {STAGES.map((s, i) => (
            <li key={s.title} className="hm-tile-wrap hm-span-4" data-reveal="" style={{ "--i": i } as CSSProperties}>
              <div className="hm-tile hm-tile-short" style={{ "--tone": `var(--c-${s.tone})` } as CSSProperties}>
                <h3>{s.title}</h3>
                <p>{s.body}</p>
              </div>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

/* ------------------------------------------------------------------ */
/* Steps                                                               */
/* ------------------------------------------------------------------ */

const STEPS = [
  { title: "Post the opening", body: "A public job page with your own screening questions, plus the question bank your rounds draw from.", tone: "lime" },
  { title: "Invite applicants", body: "Tick the applicants who fit, or paste emails. One seat per candidate, as many rounds as each needs.", tone: "sky" },
  { title: "They sit the round", body: "Same pressure as a panel. Voice or text. You do not have to be in the room.", tone: "coral" },
  { title: "Decide from the report", body: "Scores, transcript and gaps. Select or reject, then download the shortlist.", tone: "sun" },
];

function Steps() {
  return (
    <section id="how-it-works" className="hm-band hm-figures-band" aria-labelledby="hm-steps-h">
      <div className="container">
        <h2 id="hm-steps-h" className="hm-band-h" data-reveal="">Four steps, one decision</h2>
        <ol className="hm-steps">
          {STEPS.map((s, i) => (
            <li key={s.title} data-reveal="" style={{ "--i": i } as CSSProperties}>
              <TiltCard className="hm-step" max={12} style={{ "--tone": `var(--c-${s.tone})` } as CSSProperties}>
                <span className="hm-step-n num" aria-hidden="true">{i + 1}</span>
                <h3>{s.title}</h3>
                <p>{s.body}</p>
              </TiltCard>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}

/** College sponsorship offer, shown under the two plan cards in Pricing. */
function CampusStrip() {
  return (
    <div className="hm-campus">
      <div className="hm-campus-text">
        <p className="hm-campus-k">For colleges</p>
        <h3>Sponsor a whole batch in one campaign</h3>
        <p>Everyone on your email domain gets a full plan, capped at the interview limit you set. Students sign up with their college address.</p>
      </div>
      <div className="hm-campus-side">
        <p className="hm-domain" aria-hidden="true">
          <span>@yourcollege.edu</span>
          <span>Full plan, every student</span>
        </p>
        <Link href="/contact" className="hm-btn hm-btn-ink">Talk about campus</Link>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Page                                                                */
/* ------------------------------------------------------------------ */

export default function EnterpriseLanding() {
  const currency = useCurrency();
  const price = formatPrice(ENTERPRISE_PRICE_PER_SEAT_RUPEES, currency);
  const root = useRef<HTMLDivElement>(null);
  const hero = useRef<HTMLElement>(null);
  const rise = useRise();
  useReveals(root);

  return (
    <div className="hm" ref={root}>
      <MarketingNav />

      <main id="main">
        <section className="hm-hero" ref={hero} aria-labelledby="hm-hero-h">
          <div className="hm-hero-panel">
            <div className="container hm-hero-grid">
              <div className="hm-hero-text">
                <PartnerReferralBanner />
                <h1 id="hm-hero-h">
                  <span className="hm-kicker">AI hiring management platform</span>
                  <motion.span className="hm-line" {...rise(0)}>Give every candidate</motion.span>
                  <motion.span className="hm-line hm-line-2" {...rise(0.12)}>the same first round.</motion.span>
                </h1>
                <motion.p className="lead" {...rise(0.24)}>
                  Post an opening, screen applicants with AI interviews on your own questions, and get scored reports back.
                </motion.p>
                <motion.div className="hm-actions" {...rise(0.36)}>
                  <Link href="/enterprise/dashboard" className="hm-btn">Explore workspace</Link>
                  <Link href="/contact" className="hm-btn hm-btn-quiet">Talk to sales</Link>
                </motion.div>
                <motion.p className="hm-terms" {...rise(0.48)}>
                  {price} per seat a month, or unlimited. <Link href="#pricing">See pricing</Link>
                </motion.p>
              </div>
              <HeroScene target={hero} />
            </div>
          </div>
        </section>

        <div className="hm-strips">
          <Strip
            label="Every round has"
            names={["Voice or text answers", "A code editor", "Camera proctoring", "Rubric scores", "Full transcripts", "Expiring invite links", "Select or reject", "A shortlist CSV"]}
            tone="lime"
          />
          <Strip
            label="Built for"
            names={["Hiring teams", "Recruiters", "Your job openings", "College placement cells", "Campus batches", "Your own question bank"]}
            tone="coral"
            reverse
          />
        </div>

        <PointOfView />
        <Steps />
        <WhatItIs />
        <section id="pricing" className="hm-section hm-pricing" aria-labelledby="hm-price-h">
          <div className="container">
            <div className="hm-head-split" data-reveal="">
              <h2 id="hm-price-h">Seat-based, unlimited, or a whole campus</h2>
              <p className="lead">Start with seats, go unlimited when the pipeline outgrows a calendar, or sponsor a graduating batch.</p>
            </div>
            <div data-reveal="">
              <EnterprisePricingCard />
            </div>
            <div data-reveal="">
              <CampusStrip />
            </div>
          </div>
        </section>

        <div className="hm-faq">
          <FaqAccordion items={ENTERPRISE_FAQS} heading="Hiring questions, answered." idPrefix="ent-faq" />
        </div>

        <EnterpriseInterestForm />
      </main>

      <MarketingFooter />
    </div>
  );
}
