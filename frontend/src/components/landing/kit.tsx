"use client";

/**
 * Shared pieces of the marketing landing pages (`/` and `/enterprise`).
 * Styles live in `app/landing.css` (the `hm-` classes); every motion here
 * stops under `prefers-reduced-motion` and touch gets a flat card.
 */

import {
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  type RefObject,
} from "react";
import {
  animate,
  motion,
  useInView,
  useMotionValue,
  useReducedMotion,
  useScroll,
  useSpring,
  useTransform,
} from "framer-motion";

/** A card that leans toward the mouse in 3D. */
export function TiltCard({
  children,
  className,
  max = 10,
  style,
}: {
  children: ReactNode;
  className?: string;
  max?: number;
  style?: CSSProperties;
}) {
  const reduce = useReducedMotion();
  const x = useMotionValue(0);
  const y = useMotionValue(0);
  const rotateX = useSpring(useTransform(y, (v) => v * -max), { stiffness: 160, damping: 16 });
  const rotateY = useSpring(useTransform(x, (v) => v * max), { stiffness: 160, damping: 16 });

  const move = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (reduce || e.pointerType !== "mouse") return;
    const r = e.currentTarget.getBoundingClientRect();
    x.set((e.clientX - r.left) / r.width - 0.5);
    y.set((e.clientY - r.top) / r.height - 0.5);
  };
  const leave = () => {
    x.set(0);
    y.set(0);
  };

  return (
    <motion.div
      className={className}
      style={{ ...style, rotateX, rotateY, transformPerspective: 900 }}
      onPointerMove={move}
      onPointerLeave={leave}
    >
      {children}
    </motion.div>
  );
}

/** Counts up to `to` the first time it scrolls into view. Renders the final value on the server. */
export function CountUp({ to, prefix = "", suffix = "" }: { to: number; prefix?: string; suffix?: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  const inView = useInView(ref, { once: true, margin: "0px 0px -15% 0px" });
  const reduce = useReducedMotion();
  const [n, setN] = useState(to);
  const armed = useRef(false);

  useEffect(() => {
    if (reduce || inView) return;
    armed.current = true;
    setN(0);
  }, [reduce, inView]);

  useEffect(() => {
    if (!inView || !armed.current) return;
    const c = animate(0, to, { duration: 1.4, ease: [0.16, 1, 0.3, 1], onUpdate: (v) => setN(Math.round(v)) });
    return () => c.stop();
  }, [inView, to]);

  return (
    <span ref={ref} className="num">
      {prefix}
      {n.toLocaleString("en-IN")}
      {suffix}
    </span>
  );
}

/** Adds `hm-js` to the page root and marks every `[data-reveal]` `is-in` once it scrolls in. Without script, all stays put. */
export function useReveals(root: RefObject<HTMLElement | null>) {
  useEffect(() => {
    const el = root.current;
    if (!el) return;
    el.classList.add("hm-js");
    const io = new IntersectionObserver(
      (es) =>
        es.forEach((e) => {
          if (e.isIntersecting) {
            e.target.classList.add("is-in");
            io.unobserve(e.target);
          }
        }),
      { rootMargin: "0px 0px -12% 0px" },
    );
    el.querySelectorAll("[data-reveal]").forEach((n) => io.observe(n));
    return () => io.disconnect();
  }, [root]);
}

/** Spring-in props for the hero's text, staggered by `delay`. Empty under reduced motion. */
export function useRise() {
  const reduce = useReducedMotion();
  return (delay: number) =>
    reduce
      ? {}
      : {
          initial: { opacity: 0, y: 40 },
          animate: { opacity: 1, y: 0 },
          transition: { type: "spring" as const, stiffness: 90, damping: 16, delay },
        };
}

/** A score ring. `value` out of `max`, drawn as a stroke. */
export function Ring({ value, max = 100, label }: { value: number; max?: number; label: string }) {
  const r = 34;
  const c = 2 * Math.PI * r;
  return (
    <svg className="hm-ring" viewBox="0 0 80 80" role="img" aria-label={label}>
      <circle cx="40" cy="40" r={r} className="hm-ring-track" />
      <circle
        cx="40"
        cy="40"
        r={r}
        className="hm-ring-fill"
        style={{ strokeDasharray: c, strokeDashoffset: c * (1 - value / max) } as CSSProperties}
      />
      <text x="40" y="47" textAnchor="middle" className="hm-ring-n">{value}</text>
    </svg>
  );
}

/** A small animated voice waveform. */
export function Wave() {
  return (
    <span className="hm-wave" aria-hidden="true">
      {[0.5, 0.9, 0.6, 1, 0.7, 0.4, 0.8, 0.55].map((h, i) => (
        <i key={i} style={{ "--h": h, "--i": i } as CSSProperties} />
      ))}
    </span>
  );
}

/** One floating layer of a hero stage, flying in from depth. */
export function Layer({
  z,
  delay,
  className,
  children,
}: {
  z: number;
  delay: number;
  className: string;
  children: ReactNode;
}) {
  const reduce = useReducedMotion();
  return (
    <motion.div
      className={`hm-layer ${className}`}
      initial={reduce ? false : { opacity: 0, z: z - 420, y: 60 }}
      animate={{ opacity: 1, z, y: 0 }}
      transition={{ type: "spring", stiffness: 70, damping: 16, delay }}
    >
      <div className="hm-float">{children}</div>
    </motion.div>
  );
}

/**
 * The hero's 3D stage: a perspective box whose scene tilts toward the mouse,
 * leans back as `target` scrolls away, and sits flatter on phones.
 */
export function DepthStage({
  target,
  slot = "hero",
  alt,
  children,
}: {
  target: RefObject<HTMLElement | null>;
  slot?: string;
  alt: string;
  children: ReactNode;
}) {
  const reduce = useReducedMotion();
  const mx = useMotionValue(0);
  const my = useMotionValue(0);
  const tiltX = useSpring(useTransform(my, [-0.5, 0.5], [9, -9]), { stiffness: 50, damping: 18 });
  const tiltY = useSpring(useTransform(mx, [-0.5, 0.5], [-14, 14]), { stiffness: 50, damping: 18 });
  const { scrollYProgress } = useScroll({ target, offset: ["start start", "end start"] });
  const lean = useTransform(scrollYProgress, [0, 1], [0, 28]);
  const sink = useTransform(scrollYProgress, [0, 1], [0, 120]);
  const [compact, setCompact] = useState(false);
  const baseX = compact ? 4 : 8;
  const baseY = compact ? -6 : -16;
  const rotateX = useTransform([tiltX, lean], ([a, b]: number[]) => baseX + a + (compact ? 0 : b));
  const rotateY = useTransform(tiltY, (v) => baseY + v);

  useEffect(() => {
    const mq = window.matchMedia("(max-width: 40rem)");
    const sync = () => setCompact(mq.matches);
    sync();
    mq.addEventListener("change", sync);
    return () => mq.removeEventListener("change", sync);
  }, []);

  useEffect(() => {
    if (reduce) return;
    const on = (e: PointerEvent) => {
      if (e.pointerType !== "mouse") return;
      mx.set(e.clientX / window.innerWidth - 0.5);
      my.set(e.clientY / window.innerHeight - 0.5);
    };
    window.addEventListener("pointermove", on, { passive: true });
    return () => window.removeEventListener("pointermove", on);
  }, [reduce, mx, my]);

  return (
    <div className="hm-stage" data-slot={slot} data-kind="product" data-alt={alt}>
      <span className="hm-orbit" aria-hidden="true" />
      <motion.div
        className="hm-scene3d"
        style={reduce ? { rotateX: baseX, rotateY: baseY } : { rotateX, rotateY, y: compact ? 0 : sink }}
      >
        {children}
      </motion.div>
    </div>
  );
}

/** A tilted ticker strip. The names are also listed for screen readers. */
export function Strip({ label, names, tone, reverse }: { label: string; names: string[]; tone: string; reverse?: boolean }) {
  return (
    <div className="hm-strip" data-tone={tone} data-reverse={reverse ? "" : undefined}>
      <ul className="visually-hidden" aria-label={label}>
        {names.map((n) => <li key={n}>{n}</li>)}
      </ul>
      <div className="hm-strip-track" aria-hidden="true">
        {[0, 1].map((copy) => (
          <div key={copy} className="hm-strip-group">
            <span className="hm-strip-label">{label}</span>
            {names.map((n) => <span key={n} className="hm-strip-name">{n}</span>)}
          </div>
        ))}
      </div>
    </div>
  );
}
