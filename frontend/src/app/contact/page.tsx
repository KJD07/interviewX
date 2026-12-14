"use client";

import { useRef, type CSSProperties } from "react";
import { motion } from "framer-motion";
import { FiClock, FiMail, FiSmile } from "react-icons/fi";
import MarketingNav from "@/components/MarketingNav";
import MarketingFooter from "@/components/MarketingFooter";
import { DepthStage, Layer, TiltCard, useReveals, useRise } from "@/components/landing/kit";
import "@/app/landing.css";

const SUPPORT_EMAIL = "support@evalulabs.com";

const REASONS = [
  { title: "Technical issue", tone: "sky", body: "Interview sessions not loading, voice mode misbehaving, or anything else that looks like a bug.", cta: "Report a bug" },
  { title: "Billing & plans", tone: "lime", body: "Questions about your subscription, top-up packs, or a payment that didn't go through.", cta: "Ask about billing" },
  { title: "Everything else", tone: "coral", body: "Feedback, partnership ideas, or anything you'd like us to know.", cta: "Say hello" },
];

function HeroScene({ target }: { target: React.RefObject<HTMLElement | null> }) {
  return (
    <DepthStage target={target} alt="A draft email to the EvaluLabs support address">
      <Layer z={-160} delay={0.35} className="hm-l-tracker">
        <div className="hm-card hm-card-sky">
          <p className="hm-card-k">Reply time</p>
          <p className="hm-card-v">Usually within a working day</p>
        </div>
      </Layer>
      <Layer z={0} delay={0.1} className="hm-l-board">
        <div className="hm-board">
          <div className="hm-board-head">
            <p className="hm-board-title">New message</p>
            <p className="hm-board-sort">Draft</p>
          </div>
          <dl className="hm-mail">
            <div>
              <dt>To</dt>
              <dd>{SUPPORT_EMAIL}</dd>
            </div>
            <div>
              <dt>From</dt>
              <dd>you</dd>
            </div>
            <div>
              <dt>Subject</dt>
              <dd>Whatever you need</dd>
            </div>
          </dl>
          <p className="hm-mail-body">Hey EvaluLabs, [your message here]</p>
        </div>
      </Layer>
      <Layer z={130} delay={0.55} className="hm-l-ats">
        <div className="hm-card hm-card-coral hm-ats-card">
          <FiMail size={28} aria-hidden="true" />
          <div>
            <p className="hm-card-k">One address</p>
            <p className="hm-card-v">Every question</p>
          </div>
        </div>
      </Layer>
      <Layer z={190} delay={0.75} className="hm-l-voice">
        <div className="hm-card hm-card-sun hm-voice-card">
          <FiClock size={20} aria-hidden="true" />
          <span>Read by a person</span>
        </div>
      </Layer>
      <Layer z={240} delay={0.95} className="hm-l-offer">
        <div className="hm-sticker">
          <FiSmile size={18} aria-hidden="true" /> Real humans
        </div>
      </Layer>
    </DepthStage>
  );
}

export default function Contact() {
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
                  <motion.span className="hm-line" {...rise(0)}>How can we</motion.span>
                  <motion.span className="hm-line hm-line-2" {...rise(0.12)}>help?</motion.span>
                </h1>
                <motion.p className="lead" {...rise(0.24)}>
                  Hit a technical issue, have a billing question, or just want to reach out? Email us and we&apos;ll get
                  back to you as soon as we can.
                </motion.p>
                <motion.div className="hm-actions" {...rise(0.36)}>
                  <a href={`mailto:${SUPPORT_EMAIL}`} className="hm-btn">
                    <FiMail size={18} aria-hidden="true" /> {SUPPORT_EMAIL}
                  </a>
                </motion.div>
                <motion.p className="hm-terms" {...rise(0.44)}>
                  Usually reply within a working day. Real humans read every message.
                </motion.p>
              </div>
              <HeroScene target={hero} />
            </div>
          </div>
        </section>

        <section className="hm-section" aria-labelledby="hm-reasons-h">
          <div className="container">
            <div className="hm-head-split" data-reveal="">
              <h2 id="hm-reasons-h">Three inboxes, one address</h2>
              <p className="lead">Pick whichever fits. Every one lands with the same team.</p>
            </div>
            <div className="hm-bento">
              {REASONS.map((r, i) => (
                <div key={r.title} className="hm-tile-wrap hm-span-4" data-reveal="" style={{ "--i": i } as CSSProperties}>
                  <TiltCard className="hm-tile-wrap" max={5}>
                    <a
                      href={`mailto:${SUPPORT_EMAIL}`}
                      className="hm-tile hm-tile-text"
                      style={{ "--tone": `var(--c-${r.tone})` } as CSSProperties}
                    >
                      <span className="hm-tile-n num" aria-hidden="true">{i + 1}</span>
                      <h3>{r.title}</h3>
                      <p>{r.body}</p>
                      <span className="hm-tile-cta">{r.cta}</span>
                    </a>
                  </TiltCard>
                </div>
              ))}
            </div>
          </div>
        </section>

        <section className="hm-close" aria-labelledby="hm-close-h">
          <div className="container hm-close-grid">
            <div className="hm-close-text" data-reveal="">
              <h2 id="hm-close-h">Prefer email? So do we.</h2>
              <p className="lead">Send us a note at the address below and we&apos;ll take it from there.</p>
              <a href={`mailto:${SUPPORT_EMAIL}`} className="hm-btn hm-btn-ink">
                <FiMail size={18} aria-hidden="true" /> {SUPPORT_EMAIL}
              </a>
            </div>
            <div className="hm-fan" aria-hidden="true">
              {REASONS.map((r, i) => (
                <div key={r.title} className="hm-fan-card" style={{ "--i": i } as CSSProperties}>
                  <span className="hm-job-mark">{i + 1}</span>
                  <span className="hm-job-title">{r.title}</span>
                  <span className="hm-job-meta">To {SUPPORT_EMAIL}</span>
                  <span className="hm-job-fit">{r.cta}</span>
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
