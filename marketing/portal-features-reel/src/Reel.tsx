import React from "react";
import { AbsoluteFill, Sequence, interpolate, staticFile } from "remotion";
import { Audio } from "@remotion/media";
import { Captions } from "./Captions";
import { Presenter } from "./Presenter";
import { SCENES } from "./scenes";
import { FPS } from "./theme";
import { OUTRO_START, sceneFrames } from "./timing";

// Background music (scripts/make_music.py) sits ~15 LU under the voice, and swells
// once the narration ends so the final chord carries the outro.
const MUSIC_UNDER_VOICE = 0.15;
const MUSIC_OUTRO = 0.42;
const VOICE_END = 111.1; // seconds, last spoken word
const musicVolume = (f: number) =>
  interpolate(f / FPS, [0, 0.6, VOICE_END - 0.2, VOICE_END + 0.5], [0.3, MUSIC_UNDER_VOICE, MUSIC_UNDER_VOICE, MUSIC_OUTRO], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });

export const PortalFeaturesReel: React.FC = () => {
  return (
    <AbsoluteFill style={{ backgroundColor: "#F2F0EA" }}>
      {SCENES.map((s, i) => {
        const { from, durationInFrames } = sceneFrames(i);
        const Comp = s.component;
        return (
          <Sequence key={s.id} name={s.id} from={from} durationInFrames={durationInFrames}>
            <Comp />
          </Sequence>
        );
      })}
      <Presenter />
      <Captions hideAfter={OUTRO_START} />
      <Audio src={staticFile("vo/voiceover.mp3")} volume={0.9} />
      <Audio src={staticFile("music/bed.mp3")} volume={musicVolume} />
    </AbsoluteFill>
  );
};
