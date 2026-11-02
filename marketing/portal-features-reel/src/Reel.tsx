import React from "react";
import { AbsoluteFill, Sequence, staticFile, useCurrentFrame } from "remotion";
import { Audio } from "@remotion/media";
import { Captions, Footer } from "./Captions";
import { SCENES } from "./scenes";
import { FPS } from "./theme";
import { OUTRO_START, sceneFrames } from "./timing";

export const PortalFeaturesReel: React.FC = () => {
  const frame = useCurrentFrame();
  const t = frame / FPS;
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
      {t > 6 && t < OUTRO_START ? <Footer /> : null}
      <Captions hideAfter={OUTRO_START} />
      <Audio src={staticFile("vo/voiceover.mp3")} />
    </AbsoluteFill>
  );
};
