"use client";

import { useRef, type CSSProperties } from "react";
import Link from "next/link";
import { motion } from "framer-motion";
import { FiCheck, FiClock, FiMail, FiShield } from "react-icons/fi";
import MarketingNav from "@/components/MarketingNav";
import MarketingFooter from "@/components/MarketingFooter";
import { DepthStage, Layer, Ring, TiltCard, useReveals, useRise } from "@/components/landing/kit";
import {
  OPERATOR_LEGAL_NAME,
  REGISTERED_ADDRESS,
  SUPPORT_EMAIL,
  TRADE_NAME,
} from "@/lib/legal";
import { EVALUATION_FAQ } from "./evaluation";
import "@/app/landing.css";

const VALUES = [
  { title: "Sourced, not scraped", tone: "lime", body: "Every question comes from someone who actually sat in that interview - a current employee or a recently interviewed candidate. Nothing is pulled off generic forums." },
  { title: "Verified, not anonymous", tone: "sky", body: "Contributors prove who they are with a company work email or offer letter before a single question of theirs goes live." },
  { title: "Pressure, not a quiz", tone: "coral", body: "Our AI interviewer doesn't wait patiently for you to finish thinking. It paces, follows up, and pushes back - the way a real panel does." },
];

const VERIFY_STEPS = [
  { title: "Contributor applies", tone: "sky", body: "A current employee or a candidate who recently interviewed submits their questions." },
  { title: "Proof is checked", tone: "sun", body: "We verify identity with a company work email or a valid offer letter - no exceptions." },
  { title: "Questions are reviewed", tone: "mint", body: "Verified submissions are checked for accuracy before they enter the live question bank." },
  { title: "You get the real thing", tone: "lime", body: "You practice with what was actually asked, not a generic guess at it." },
];

const FAN_META = ["From people who sat the interview", "Work email or offer letter", "Paces, follows up, pushes back"];

const RUBRIC = ["Communication", "Technical depth", "Problem solving", "Overall"];

const STATS = [
  { value: "100%", tone: "lime", label: "Questions from verified contributors" },
  { value: "2", tone: "sky", label: "Accepted proofs - work email or offer letter" },
  { value: "24/7", tone: "sun", label: "AI interviewer available whenever you're ready" },
];

function HeroScene({ target }: { target: React.RefObject<HTMLElement | null> }) {
  return (
    <DepthStage target={target} alt="How a contributed question is verified before it reaches practice">
      <Layer z={-160} delay={0.35} className="hm-l-tracker">
        <div className="hm-card hm-card-sky">
          <p className="hm-card-k">Accepted proof</p>
          <p className="hm-card-v">Work email or offer letter</p>
        </div>
      </Layer>
      <Layer z={0} delay={0.1} className="hm-l-board">
        <div className="hm-board">
          <div className="hm-board-head">
            <p className="hm-board-title">Verification</p>
            <p className="hm-board-sort">Every question</p>
          </div>
          <ul className="hm-checks">
            {VERIFY_STEPS.map((s) => (
              <li key={s.title}>
                <span className="hm-check" aria-hidden="true">
                  <FiCheck size={13} />
                </span>
                {s.title}
              </li>
            ))}
          </ul>
        </div>
      </Layer>
      <Layer z={130} delay={0.55} className="hm-l-ats">
        <div className="hm-card hm-card-coral hm-ats-card">
          <Ring value={7} max={10} label="Anchored 0 to 10 rubric" />
          <div>
            <p className="hm-card-k">Scored on</p>
            <p className="hm-card-v">A 0 to 10 scale</p>
          </div>
        </div>
      </Layer>
      <Layer z={190} delay={0.75} className="hm-l-voice">
        <div className="hm-card hm-card-sun hm-voice-card">
          <FiClock size={20} aria-hidden="true" />
          <span>AI interviewer, any hour</span>
        </div>
      </Layer>
      <Layer z={240} delay={0.95} className="hm-l-offer">
        <div className="hm-sticker">
          <FiShield size={18} aria-hidden="true" /> Verified contributor
        </div>
      </Layer>
    </DepthStage>
  );
}

export default function About() {
  const root = useRef<HTMLDivElement>(null);
  const hero = useRef<HTMLElement>(null);
  const rise = useRise();
  useReveals(root);

  return (
    <div className="hm" ref={root}>
      <MarketingNav />

      <main id="main">
        <section className="hm-hero hm-hero-short" ref={hero} aria-labelledby="hm-hero-h">
          <div className="hm-hero-panel">
            <div className="container hm-hero-grid">
              <div className="hm-hero-text">
                <h1 id="hm-hero-h">
                  <motion.span className="hm-line" {...rise(0)}>Real questions.</motion.span>
                  <motion.span className="hm-line hm-line-2" {...rise(0.12)}>Better practice.</motion.span>
                </h1>
                <motion.p className="lead" {...rise(0.24)}>
                  Practise questions shared by people who worked at the company or interviewed there. Each contributor
                  verifies their experience with a work email or offer letter.
                </motion.p>
                <motion.div className="hm-actions" {...rise(0.36)}>
                  <Link href="/practice" className="hm-btn">Explore practice</Link>
                  <Link href="/contact" className="hm-btn hm-btn-quiet">Get in touch</Link>
                </motion.div>
              </div>
              <HeroScene target={hero} />
            </div>
          </div>
        </section>

        <section className="hm-band hm-figures-band" aria-labelledby="hm-fig-h">
          <div className="container">
            <h2 id="hm-fig-h" className="hm-band-h" data-reveal="">Where the questions come from</h2>
            <dl className="hm-figures" data-count="3">
              {STATS.map((s, i) => (
                <div key={s.label} data-reveal="" style={{ "--i": i } as CSSProperties}>
                  <TiltCard className="hm-fig" max={14} style={{ "--tone": `var(--c-${s.tone})` } as CSSProperties}>
                    <dt className="hm-fig-n num">{s.value}</dt>
                    <dd>{s.label}</dd>
                  </TiltCard>
                </div>
              ))}
            </dl>
          </div>
        </section>

        <section className="hm-section" aria-labelledby="hm-values-h">
          <div className="container">
            <div className="hm-head-split" data-reveal="">
              <h2 id="hm-values-h">Three ideas that shape every part of the product</h2>
              <p className="lead">What we care about, in the order it shapes the product.</p>
            </div>
            <div className="hm-bento">
              {VALUES.map((v, i) => (
                <div key={v.title} className="hm-tile-wrap hm-span-4" data-reveal="" style={{ "--i": i } as CSSProperties}>
                  <TiltCard className="hm-tile hm-tile-text" max={5} style={{ "--tone": `var(--c-${v.tone})` } as CSSProperties}>
                    <span className="hm-tile-n num" aria-hidden="true">{i + 1}</span>
                    <h3>{v.title}</h3>
                    <p>{v.body}</p>
                  </TiltCard>
                </div>
              ))}
            </div>
          </div>
        </section>

        <section className="hm-section hm-tint-sky" aria-labelledby="hm-verify-h">
          <div className="container">
            <div className="hm-head-split" data-reveal="">
              <h2 id="hm-verify-h">How we verify every question</h2>
              <p className="lead">No question reaches our bank without a real person and real proof behind it.</p>
            </div>
            <ol className="hm-steps hm-steps-light">
              {VERIFY_STEPS.map((s, i) => (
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

        <section className="hm-section" aria-labelledby="hm-score-h">
          <div className="container hm-split">
            <div className="hm-prose" data-reveal="">
              <h2 id="hm-score-h">{EVALUATION_FAQ.question}</h2>
              <p>{EVALUATION_FAQ.answer}</p>
              <p>
                Coding and system-design answers are part of that transcript. The interviewer reads what was submitted
                in the editor; there is no separate test-runner score. Enterprise invites can add camera proctoring on
                top of the rubric. The proctoring flags are integrity signals, not a fifth score.
              </p>
            </div>
            <div data-reveal="" style={{ "--i": 1 } as CSSProperties}>
              <TiltCard className="hm-plan hm-rubric" max={4}>
                <div className="hm-plan-head">
                  <span className="hm-plan-name">The rubric</span>
                  <span className="hm-plan-note">Anchored, 0 to 10</span>
                </div>
                <ul className="hm-rubric-list">
                  {RUBRIC.map((d) => (
                    <li key={d}>
                      <span className="hm-rubric-row">
                        <span>{d}</span>
                        <span>0 to 10</span>
                      </span>
                      <span className="hm-scale" aria-hidden="true">
                        {Array.from({ length: 11 }, (_, n) => (
                          <i key={n} />
                        ))}
                      </span>
                    </li>
                  ))}
                </ul>
                <p className="hm-rubric-key">
                  <i aria-hidden="true" /> Blank or &ldquo;I don&rsquo;t know&rdquo; answers land between 0 and 2.
                </p>
              </TiltCard>
            </div>
          </div>
        </section>

        <section className="hm-section" aria-labelledby="hm-legal-h">
          <div className="container" data-reveal="">
            <div className="hm-legal">
              <h2 id="hm-legal-h">Who operates {TRADE_NAME}</h2>
              <div className="hm-legal-body">
                <p>
                  {TRADE_NAME} is operated by <strong>{OPERATOR_LEGAL_NAME}</strong>.
                </p>
                <p>
                  <strong>Registered address:</strong> {REGISTERED_ADDRESS}
                </p>
                <p>
                  <strong>Contact:</strong> <a href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a>
                </p>
              </div>
            </div>
          </div>
        </section>

        <section className="hm-close" aria-labelledby="hm-close-h">
          <div className="container hm-close-grid">
            <div className="hm-close-text" data-reveal="">
              <h2 id="hm-close-h">Our story is still being written.</h2>
              <p className="lead">
                We&apos;re an early-stage team building EvaluLabs one interview at a time. If you have feedback or want
                to work with us, we&apos;d genuinely love to hear from you.
              </p>
              <div className="hm-actions">
                <Link href="/contact" className="hm-btn hm-btn-ink">Get in touch</Link>
                <a href={`mailto:${SUPPORT_EMAIL}`} className="hm-btn hm-btn-paper">
                  <FiMail size={18} aria-hidden="true" /> Email us
                </a>
              </div>
            </div>
            <div className="hm-fan" aria-hidden="true">
              {VALUES.map((v, i) => (
                <div key={v.title} className="hm-fan-card" style={{ "--i": i } as CSSProperties}>
                  <span className="hm-job-mark">{i + 1}</span>
                  <span className="hm-job-title">{v.title}</span>
                  <span className="hm-job-meta">{FAN_META[i]}</span>
                </div>
              ))}
            </div>
          </div>
        </section>
      </main>

      <MarketingFooter />
    </div>
  );
}
