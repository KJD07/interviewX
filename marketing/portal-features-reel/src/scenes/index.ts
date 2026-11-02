import React from "react";
import { IntroScene, OutroScene } from "./Bookends";
import {
  AtsScene,
  BestMatchScene,
  FiltersScene,
  LiveJobsScene,
  ProfileScene,
  SearchScene,
  TailorScene,
} from "./Features1";
import {
  ApplyKitScene,
  MockInterviewScene,
  PracticeScene,
  ProgressScene,
  ScoresScene,
  TrackerScene,
} from "./Features2";

/** In playback order; timing.ts STARTS has one entry per scene. */
export const SCENES: { id: string; component: React.FC }[] = [
  { id: "Intro", component: IntroScene },
  { id: "F01-Profile", component: ProfileScene },
  { id: "F02-LiveJobs", component: LiveJobsScene },
  { id: "F03-Search", component: SearchScene },
  { id: "F04-Filters", component: FiltersScene },
  { id: "F05-BestMatch", component: BestMatchScene },
  { id: "F06-ATS", component: AtsScene },
  { id: "F07-MatchThisJD", component: TailorScene },
  { id: "F08-ApplyKit", component: ApplyKitScene },
  { id: "F09-Tracker", component: TrackerScene },
  { id: "F10-Practice", component: PracticeScene },
  { id: "F11-MockInterview", component: MockInterviewScene },
  { id: "F12-Scores", component: ScoresScene },
  { id: "F13-Progress", component: ProgressScene },
  { id: "Outro", component: OutroScene },
];
