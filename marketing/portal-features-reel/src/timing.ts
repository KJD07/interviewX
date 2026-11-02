import { FPS } from "./theme";

/**
 * Scene start times in seconds, taken from the voiceover's word timings
 * (each feature starts ~0.25s before the narrator says its number).
 * Re-derive these if public/vo/voiceover.mp3 is regenerated.
 */
export const STARTS = [
  0, // intro
  6.25, // 1 profile
  14.23, // 2 live jobs
  22.25, // 3 search
  29.75, // 4 filters
  37.11, // 5 best match
  43.93, // 6 ATS
  51.73, // 7 match this JD
  60.97, // 8 apply kit
  67.81, // 9 tracker
  75.37, // 10 practice
  84.67, // 11 mock interview
  91.95, // 12 scores
  100.65, // 13 progress
  106.0, // outro
];
export const END = 112.8;
export const OUTRO_START = STARTS[STARTS.length - 1];

export const sceneFrames = (i: number) => {
  const from = Math.round(STARTS[i] * FPS);
  const to = Math.round((STARTS[i + 1] ?? END) * FPS);
  return { from, durationInFrames: to - from };
};
export const TOTAL_FRAMES = Math.round(END * FPS);
