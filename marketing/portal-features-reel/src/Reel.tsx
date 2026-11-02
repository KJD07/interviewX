import React from "react";
import { AbsoluteFill, Sequence, staticFile } from "remotion";
import { Audio } from "@remotion/media";
import { Captions } from "./Captions";
import { Presenter } from "./Presenter";
import { SCENES } from "./scenes";
import { OUTRO_START, sceneFrames } from "./timing";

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
      <Audio src={staticFile("vo/voiceover.mp3")} />
    </AbsoluteFill>
  );
};
