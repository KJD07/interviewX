import React from "react";
import { Img, staticFile, useCurrentFrame } from "remotion";
import captions from "./captions.json";
import { C, FPS, body, display, prog } from "./theme";

type Word = { s: number; e: number; w: string };
type Chunk = { start: number; end: number; words: Word[] };
const CHUNKS = captions as Chunk[];

/** Word-by-word captions from the voiceover timings (scripts/build_captions.py). */
export const Captions: React.FC<{ hideAfter: number }> = ({ hideAfter }) => {
  const frame = useCurrentFrame();
  const t = frame / FPS;
  if (t >= hideAfter) return null;
  const i = CHUNKS.findIndex((c, k) => t >= c.start - 0.05 && t < (CHUNKS[k + 1]?.start ?? c.end + 0.6) - 0.05);
  if (i < 0) return null;
  const chunk = CHUNKS[i];
  if (t > chunk.end + 0.8) return null;
  const local = frame - Math.round(chunk.start * FPS);
  const enter = prog(local, 0, 6);
  return (
    <div
      style={{
        position: "absolute",
        left: 60,
        right: 60,
        top: 1762,
        display: "flex",
        justifyContent: "center",
      }}
    >
      <div
        style={{
          fontFamily: display,
          fontWeight: 800,
          fontSize: 50,
          lineHeight: 1.18,
          textAlign: "center",
          letterSpacing: -0.5,
          opacity: enter,
          translate: `0px ${(1 - enter) * 16}px`,
          background: "rgba(255,255,255,0.95)",
          border: `3px solid ${C.ink}`,
          borderRadius: 30,
          padding: "12px 28px",
          boxShadow: "0 18px 40px rgba(12,12,11,0.18)",
          maxWidth: 960,
        }}
      >
        {chunk.words.map((w, k) => {
          const spoken = t >= w.s - 0.03;
          const current = spoken && (k === chunk.words.length - 1 || t < chunk.words[k + 1].s - 0.03);
          return (
            <span
              key={k}
              style={{
                color: current ? C.page : spoken ? C.ink : "rgba(12,12,11,0.28)",
                background: current ? C.olive : "transparent",
                borderRadius: 14,
                padding: "0 8px",
                margin: "0 -5px",
                boxDecorationBreak: "clone",
              }}
            >
              {w.w}{" "}
            </span>
          );
        })}
      </div>
    </div>
  );
};

export const Footer: React.FC = () => (
  <div
    style={{
      position: "absolute",
      bottom: 90,
      left: 0,
      right: 0,
      display: "flex",
      justifyContent: "center",
      alignItems: "center",
      gap: 14,
      fontFamily: body,
      fontWeight: 600,
      fontSize: 34,
      color: C.inkDim,
    }}
  >
    <Img src={staticFile("icon.png")} style={{ width: 48, height: 48, borderRadius: 12 }} />
    evalulabs.com
  </div>
);
