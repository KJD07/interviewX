import { Composition, Folder } from "remotion";
import { PortalFeaturesReel } from "./Reel";
import { SCENES } from "./scenes";
import { FPS, H, W } from "./theme";
import { TOTAL_FRAMES, sceneFrames } from "./timing";

export const RemotionRoot: React.FC = () => {
  return (
    <>
      <Composition
        id="PortalFeaturesReel"
        component={PortalFeaturesReel}
        width={W}
        height={H}
        fps={FPS}
        durationInFrames={TOTAL_FRAMES}
      />
      <Folder name="Scenes">
        {SCENES.map((s, i) => (
          <Composition
            key={s.id}
            id={s.id}
            component={s.component}
            width={W}
            height={H}
            fps={FPS}
            durationInFrames={sceneFrames(i).durationInFrames}
          />
        ))}
      </Folder>
    </>
  );
};
