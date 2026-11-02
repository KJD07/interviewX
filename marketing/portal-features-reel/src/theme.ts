import { Easing, interpolate } from "remotion";
import { loadFont } from "@remotion/fonts";
import { staticFile } from "remotion";

// Fonts and colors match the EvaluLabs site (frontend/src/app/globals.css).
// Variable fonts (OFL, from Google Fonts) are bundled in public/fonts so renders work offline.
const load = (family: string, file: string, weight: string, style = "normal") =>
  loadFont({ family, url: staticFile(`fonts/${file}`), weight, style, display: "block" });

load("Bricolage Grotesque", "BricolageGrotesque.woff2", "200 800");
load("Instrument Sans", "InstrumentSans.woff2", "400 700");
load("Instrument Serif", "InstrumentSerif-Italic.woff2", "400", "italic");
load("JetBrains Mono", "JetBrainsMono.woff2", "100 800");

export const display = "'Bricolage Grotesque', sans-serif";
export const body = "'Instrument Sans', sans-serif";
export const serif = "'Instrument Serif', serif";
export const mono = "'JetBrains Mono', monospace";

export const C = {
  page: "#F2F0EA",
  surface: "#FFFFFF",
  surfaceAlt: "#FBFAF7",
  ink: "#0C0C0B",
  inkDim: "#54534B",
  inkFaint: "#8B8A81",
  line: "#E4E1D7",
  olive: "#6F7A1F",
  oliveSoft: "rgba(111,122,31,0.13)",
  oliveBright: "#8E9B2A",
  warn: "#B4731E",
  warnSoft: "rgba(180,115,30,0.13)",
  green: "#2F9E5A",
};

export const FPS = 30;
export const W = 1080;
export const H = 1920;

const ease = Easing.bezier(0.16, 1, 0.3, 1);

/** 0→1 progress starting at `start` frames, lasting `dur` frames, eased out. */
export const prog = (frame: number, start: number, dur = 18) =>
  interpolate(frame, [start, start + dur], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
    easing: ease,
  });

/** Opacity + lift + slight scale entrance. */
export const pop = (frame: number, start: number, dur = 18, lift = 40) => {
  const p = prog(frame, start, dur);
  return {
    opacity: p,
    translate: `0px ${(1 - p) * lift}px`,
    scale: String(0.94 + 0.06 * p),
  };
};

/** Slide in from the side. */
export const slide = (frame: number, start: number, dx = 120, dur = 18) => {
  const p = prog(frame, start, dur);
  return { opacity: p, translate: `${(1 - p) * dx}px 0px` };
};

/** Typewriter: the visible part of `text` between start and start+dur. */
export const typed = (frame: number, text: string, start: number, dur: number) =>
  text.slice(
    0,
    Math.round(
      interpolate(frame, [start, start + dur], [0, text.length], {
        extrapolateLeft: "clamp",
        extrapolateRight: "clamp",
      }),
    ),
  );

/** Count up a number. */
export const count = (frame: number, to: number, start: number, dur: number, from = 0) =>
  Math.round(
    interpolate(frame, [start, start + dur], [from, to], {
      extrapolateLeft: "clamp",
      extrapolateRight: "clamp",
      easing: ease,
    }),
  );
