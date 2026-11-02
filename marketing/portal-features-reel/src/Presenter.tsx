import React from "react";
import { Easing, interpolate, useCurrentFrame } from "remotion";
import rawWords from "./words.raw.json";
import { C, FPS, display } from "./theme";
import { STARTS } from "./timing";

/**
 * An original cartoon presenter who stands at the bottom of the frame for the whole reel:
 * lip-synced to the voiceover's word timings, blinking, and gesturing at each feature card.
 */

type Hand = "open" | "point" | "thumb";
type Pose = { la: number; lb: number; ra: number; rb: number; lh: Hand; rh: Hand; look: number; name?: string };
type PoseName = keyof typeof POSES;

// Arm angles in degrees from hanging straight down; positive = away from the body.
// `a` is the upper arm, `b` the forearm (absolute, not relative to the upper arm).
// "l" is the arm on the viewer's left. `look` moves the pupils up (-) / down (+).
const POSES = {
  rest: { la: 10, lb: 6, ra: 10, rb: 6, lh: "open", rh: "open", look: 0 },
  palms: { la: 45, lb: 110, ra: 45, rb: 110, lh: "open", rh: "open", look: 0 },
  pointUpR: { la: 10, lb: 6, ra: 152, rb: 172, lh: "open", rh: "point", look: -7 },
  pointUpL: { la: 152, lb: 172, ra: 10, rb: 6, lh: "point", rh: "open", look: -7 },
  presentR: { la: 10, lb: 6, ra: 72, rb: 112, lh: "open", rh: "open", look: -3 },
  presentL: { la: 72, lb: 112, ra: 10, rb: 6, lh: "open", rh: "open", look: -3 },
  explain: { la: 12, lb: 8, ra: 22, rb: -128, lh: "open", rh: "open", look: 0 },
  wave: { la: 10, lb: 6, ra: 140, rb: 168, lh: "open", rh: "open", look: 0 },
  thumbs: { la: 62, lb: 168, ra: 62, rb: 168, lh: "thumb", rh: "thumb", look: 0 },
} satisfies Record<string, Pose>;

// Two gestures per scene: [seconds into the scene, pose]. Index matches STARTS.
const SCENE_GESTURES: [number, PoseName][][] = [
  [[0.2, "wave"], [4.2, "palms"]], // intro
  [[0.2, "pointUpR"], [4.0, "explain"]], // profile
  [[0.2, "palms"], [3.0, "pointUpL"]], // live jobs
  [[0.2, "pointUpR"], [3.6, "explain"]], // search
  [[0.2, "presentL"], [3.2, "pointUpR"]], // filters
  [[0.2, "pointUpL"], [3.6, "palms"]], // best match
  [[0.2, "pointUpR"], [3.4, "explain"]], // ATS
  [[0.2, "pointUpL"], [5.4, "thumbs"]], // match this JD ("never invents experience")
  [[0.2, "presentR"], [3.0, "pointUpL"]], // apply kit
  [[0.2, "palms"], [3.5, "pointUpR"]], // tracker
  [[0.2, "pointUpR"], [4.6, "explain"]], // practice
  [[0.2, "explain"], [4.6, "palms"]], // mock interviews ("speak your answers")
  [[0.2, "pointUpL"], [4.0, "explain"]], // scores
  [[0.2, "pointUpR"], [3.0, "thumbs"]], // progress
  [[0.2, "wave"], [3.6, "thumbs"]], // outro
];

const KEYS: { t: number; pose: PoseName }[] = [{ t: -1, pose: "rest" }];
SCENE_GESTURES.forEach((g, i) => g.forEach(([dt, pose]) => KEYS.push({ t: STARTS[i] + dt, pose })));

const BLEND = 0.38; // seconds to move between poses
const ease = Easing.bezier(0.34, 1.4, 0.64, 1); // slight overshoot, feels alive

const poseAt = (t: number): Pose => {
  let i = 0;
  while (i + 1 < KEYS.length && KEYS[i + 1].t <= t) i++;
  const cur = POSES[KEYS[i].pose];
  const prev = POSES[KEYS[Math.max(0, i - 1)].pose];
  const p = interpolate(t, [KEYS[i].t, KEYS[i].t + BLEND], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
    easing: ease,
  });
  const mix = (k: "la" | "lb" | "ra" | "rb" | "look") => prev[k] + (cur[k] - prev[k]) * p;
  return {
    la: mix("la"),
    lb: mix("lb"),
    ra: mix("ra"),
    rb: mix("rb"),
    look: mix("look"),
    lh: p < 0.5 ? prev.lh : cur.lh,
    rh: p < 0.5 ? prev.rh : cur.rh,
    name: KEYS[i].pose,
  };
};

const WORDS = rawWords as [number, number, string][];

/** 0 (closed) … 1 (wide open), roughly one open/close per syllable. */
const mouthAt = (t: number) => {
  const w = WORDS.find(([s, e]) => t >= s && t < Math.max(e, s + 0.12));
  if (!w) return 0;
  const [s, e] = w;
  const dur = Math.max(e - s, 0.12);
  const syllables = Math.max(1, Math.round(dur / 0.17));
  return Math.abs(Math.sin((Math.PI * syllables * (t - s)) / dur)) * (0.55 + 0.45 * Math.abs(Math.sin(s * 7.3)));
};
const talkingAt = (t: number) => WORDS.some(([s, e]) => t >= s - 0.05 && t < e + 0.15);

const BLINKS = Array.from({ length: 40 }, (_, i) => 1.4 + i * 3.1 + ((i * 37) % 11) / 10);
const blinkAt = (t: number) => BLINKS.some((b) => t >= b && t < b + 0.13);

const SHOULDER_L = { x: 192, y: 398 };
const SHOULDER_R = { x: 408, y: 398 };
const UPPER = 150;
const FORE = 135;
const SKIN = "#C98B5E";
const HOODIE = C.olive;
const OUT = C.ink;
const SW = 6; // outline width

const rad = (d: number) => (d * Math.PI) / 180;

const ArmAndHand: React.FC<{ side: "l" | "r"; a: number; b: number; hand: Hand }> = ({ side, a, b, hand }) => {
  const sgn = side === "l" ? -1 : 1;
  const S = side === "l" ? SHOULDER_L : SHOULDER_R;
  const d1 = { x: sgn * Math.sin(rad(a)), y: Math.cos(rad(a)) };
  const E = { x: S.x + UPPER * d1.x, y: S.y + UPPER * d1.y };
  const d2 = { x: sgn * Math.sin(rad(b)), y: Math.cos(rad(b)) };
  const Hd = { x: E.x + FORE * d2.x, y: E.y + FORE * d2.y };
  const arm = `M${S.x},${S.y} L${E.x},${E.y} L${Hd.x},${Hd.y}`;
  return (
    <g>
      <path d={arm} fill="none" stroke={OUT} strokeWidth={62 + SW * 2} strokeLinecap="round" strokeLinejoin="round" />
      <path d={arm} fill="none" stroke={HOODIE} strokeWidth={62} strokeLinecap="round" strokeLinejoin="round" />
      {/* cuff */}
      <circle cx={E.x + FORE * 0.82 * d2.x} cy={E.y + FORE * 0.82 * d2.y} r={33} fill="#5C6619" stroke={OUT} strokeWidth={SW} />
      {hand === "point" ? (
        <line
          x1={Hd.x}
          y1={Hd.y}
          x2={Hd.x + 46 * d2.x}
          y2={Hd.y + 46 * d2.y}
          stroke={OUT}
          strokeWidth={20 + SW * 2}
          strokeLinecap="round"
        />
      ) : null}
      {hand === "thumb" ? (
        <line x1={Hd.x} y1={Hd.y - 10} x2={Hd.x} y2={Hd.y - 52} stroke={OUT} strokeWidth={20 + SW * 2} strokeLinecap="round" />
      ) : null}
      <circle cx={Hd.x} cy={Hd.y} r={hand === "open" ? 31 : 28} fill={SKIN} stroke={OUT} strokeWidth={SW} />
      {hand === "point" ? (
        <line x1={Hd.x} y1={Hd.y} x2={Hd.x + 46 * d2.x} y2={Hd.y + 46 * d2.y} stroke={SKIN} strokeWidth={20} strokeLinecap="round" />
      ) : null}
      {hand === "thumb" ? (
        <line x1={Hd.x} y1={Hd.y - 10} x2={Hd.x} y2={Hd.y - 52} stroke={SKIN} strokeWidth={20} strokeLinecap="round" />
      ) : null}
      {hand === "open" ? (
        <path
          d={`M${Hd.x - 12},${Hd.y + 4} q12,10 24,0`}
          fill="none"
          stroke={OUT}
          strokeWidth={4}
          strokeLinecap="round"
          opacity={0.5}
        />
      ) : null}
    </g>
  );
};

/** Top-level overlay: pass nothing, it reads the absolute frame. */
export const Presenter: React.FC<{ enterAt?: number }> = ({ enterAt = 0 }) => {
  const frame = useCurrentFrame();
  const t = frame / FPS;
  const pose = poseAt(t);
  const talking = talkingAt(t);
  const open = mouthAt(t);
  const blink = blinkAt(t);
  const osc = talking ? Math.sin(t * 8.5) * 4 : 0;
  const wave = pose.name === "wave" ? Math.sin(t * 11) * 24 : 0;
  const bob = (talking ? Math.sin(t * 9) * 3 : 0) + Math.sin(t * 1.6) * 3;
  const tilt = Math.sin(t * 1.1) * 2.5 + (talking ? Math.sin(t * 4.3) * 1.2 : 0);
  const sway = Math.sin(t * 0.9) * 1.2;
  const enter = interpolate(frame, [enterAt, enterAt + 16], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
    easing: Easing.bezier(0.16, 1, 0.3, 1),
  });
  // Eyebrows lift briefly whenever a new gesture starts.
  const sinceKey = t - Math.max(...KEYS.filter((k) => k.t <= t).map((k) => k.t));
  const brow = sinceKey < 0.6 ? Math.sin((sinceKey / 0.6) * Math.PI) * 9 : 0;
  const px = Math.sin(t * 0.7) * 3;
  const py = pose.look;
  const mouthH = 6 + 34 * open;

  return (
    <div
      style={{
        position: "absolute",
        left: (1080 - 800) / 2,
        bottom: -40,
        width: 800,
        height: 818,
        translate: `0px ${(1 - enter) * 300}px`,
        rotate: `${sway}deg`,
        transformOrigin: "50% 100%",
      }}
    >
      <svg width={800} height={818} viewBox="-150 -180 900 920">
        {/* soft floor shadow */}
        <ellipse cx={300} cy={735} rx={260} ry={30} fill="rgba(12,12,11,0.08)" />
        {/* torso (hoodie) */}
        <path
          d="M140 760 L160 430 Q170 368 232 354 L368 354 Q430 368 440 430 L460 760 Z"
          fill={HOODIE}
          stroke={OUT}
          strokeWidth={SW}
          strokeLinejoin="round"
        />
        <path d="M232 356 Q300 425 368 356" fill="#5C6619" stroke={OUT} strokeWidth={SW} strokeLinejoin="round" />
        <line x1={282} y1={392} x2={276} y2={470} stroke={C.page} strokeWidth={7} strokeLinecap="round" />
        <line x1={318} y1={392} x2={324} y2={470} stroke={C.page} strokeWidth={7} strokeLinecap="round" />
        <circle cx={372} cy={520} r={30} fill={C.page} stroke={OUT} strokeWidth={4} />
        <text x={372} y={531} textAnchor="middle" fontFamily={display} fontWeight={800} fontSize={28} fill={OUT}>
          eL
        </text>

        {/* head group: bob + tilt around the neck */}
        <g transform={`translate(0 ${bob}) rotate(${tilt} 300 340)`}>
          <rect x={268} y={300} width={64} height={70} rx={14} fill={SKIN} stroke={OUT} strokeWidth={SW} />
          {/* ears */}
          <circle cx={178} cy={215} r={26} fill={SKIN} stroke={OUT} strokeWidth={SW} />
          <circle cx={422} cy={215} r={26} fill={SKIN} stroke={OUT} strokeWidth={SW} />
          {/* face */}
          <ellipse cx={300} cy={205} rx={124} ry={130} fill={SKIN} stroke={OUT} strokeWidth={SW} />
          {/* curly hair */}
          <g fill="#211C18" stroke={OUT} strokeWidth={SW}>
            <path d="M178 205 Q160 92 252 66 Q300 50 352 66 Q440 92 422 205 Q410 140 352 130 Q300 150 250 128 Q192 140 178 205 Z" />
            {[
              [196, 128, 34],
              [232, 92, 36],
              [278, 72, 36],
              [326, 72, 36],
              [370, 92, 36],
              [404, 128, 34],
            ].map(([x, y, r]) => (
              <circle key={x} cx={x} cy={y} r={r} />
            ))}
          </g>
          <path d="M200 150 Q300 118 400 150 L404 170 Q300 140 196 170 Z" fill="#211C18" />
          {/* eyebrows */}
          <path d={`M218 ${152 - brow} q30 -14 60 0`} fill="none" stroke={OUT} strokeWidth={9} strokeLinecap="round" />
          <path d={`M322 ${152 - brow} q30 -14 60 0`} fill="none" stroke={OUT} strokeWidth={9} strokeLinecap="round" />
          {/* eyes */}
          {blink ? (
            <>
              <path d="M232 205 q18 8 36 0" fill="none" stroke={OUT} strokeWidth={6} strokeLinecap="round" />
              <path d="M332 205 q18 8 36 0" fill="none" stroke={OUT} strokeWidth={6} strokeLinecap="round" />
            </>
          ) : (
            <>
              <ellipse cx={250} cy={203} rx={19} ry={22} fill="white" />
              <ellipse cx={350} cy={203} rx={19} ry={22} fill="white" />
              <circle cx={250 + px} cy={206 + py} r={11} fill={OUT} />
              <circle cx={350 + px} cy={206 + py} r={11} fill={OUT} />
              <circle cx={254 + px} cy={201 + py} r={3.5} fill="white" />
              <circle cx={354 + px} cy={201 + py} r={3.5} fill="white" />
            </>
          )}
          {/* glasses */}
          <g fill="rgba(255,255,255,0.18)" stroke={OUT} strokeWidth={6}>
            <circle cx={250} cy={204} r={38} />
            <circle cx={350} cy={204} r={38} />
          </g>
          <path d="M288 200 q12 -8 24 0" fill="none" stroke={OUT} strokeWidth={6} />
          {/* nose + cheeks */}
          <path d="M300 222 q-10 22 -2 28 q6 3 12 -1" fill="none" stroke={OUT} strokeWidth={5} strokeLinecap="round" />
          <ellipse cx={222} cy={262} rx={20} ry={11} fill="rgba(214,92,70,0.28)" />
          <ellipse cx={378} cy={262} rx={20} ry={11} fill="rgba(214,92,70,0.28)" />
          {/* mouth: smile when closed, open shape while speaking */}
          {open < 0.08 ? (
            <path d="M268 284 q32 24 64 0" fill="none" stroke={OUT} strokeWidth={7} strokeLinecap="round" />
          ) : (
            <g>
              <path
                d={`M270 280 Q300 ${280 + mouthH * 1.25} 330 280 Q300 ${284 - 4} 270 280 Z`}
                fill="#5A1E1A"
                stroke={OUT}
                strokeWidth={6}
                strokeLinejoin="round"
              />
              <ellipse cx={300} cy={281 + mouthH * 0.7} rx={14} ry={Math.max(2, mouthH * 0.22)} fill="#D9706A" />
              <path d="M276 281 L324 281" stroke="white" strokeWidth={5} strokeLinecap="round" opacity={0.9} />
            </g>
          )}
        </g>

        {/* arms on top of the torso */}
        <ArmAndHand side="l" a={pose.la} b={pose.lb + osc} hand={pose.lh} />
        <ArmAndHand side="r" a={pose.ra} b={pose.rb - osc + wave} hand={pose.rh} />
      </svg>
    </div>
  );
};
