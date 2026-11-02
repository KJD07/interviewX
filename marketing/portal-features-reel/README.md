# "13 ways" candidate-portal reel (Remotion, 1080×1920, ~113 s)

A vertical motion-graphics reel for Instagram Reels / YouTube Shorts in the "N tools that…" countdown
format: each of 13 numbered scenes shows one candidate-portal feature as an animated product mock,
with the narrator, word-by-word captions and a progress-dot row up top. Colors and fonts match the
site (`frontend/src/app/globals.css`: warm page, ink, olive accent; Bricolage Grotesque, Instrument
Sans/Serif, JetBrains Mono, bundled in `public/fonts`).

**Presenter** (`src/Presenter.tsx`): an original cartoon character in an olive EvaluLabs hoodie stands
at the bottom of every scene, drawn in SVG. The mouth is lip-synced from the voiceover word timings
(`words.raw.json`, one open/close per ~syllable). The character blinks, bobs and tilts while talking,
raises the eyebrows on each new gesture, and blends between poses (`POSES`: point up left/right,
open palms, present, explain, wave, thumbs-up), two per scene, scheduled in `SCENE_GESTURES` and
placed on the narration. To leave room for the character, feature cards render at
`CARD_SCALE` (0.8), and captions sit as a lower-third banner over the character's chest.

| # | Scene | Feature |
|---|---|---|
| — | Intro | "13 ways to land your perfect job", free candidate portal |
| 1 | Instant profile | Resume upload fills skills, experience, education, projects |
| 2 | Live jobs | 1,100+ company career boards, India first, refreshed every 5 h |
| 3 | Smart search | Keyword search with synonyms/abbreviations (`sde`, `front end`) |
| 4 | Sharp filters | Location chips, work mode, experience range, posted within |
| 5 | Best match | Match % against profile/preferences, sort by highest match |
| 6 | Free ATS check | Score breakdown, matched/missing keywords, 5 jobs/day free, ₹199/mo unlimited |
| 7 | Match this JD | Tailored resume copy, respellings + "Additional" skills, same page count, never invents |
| 8 | Apply kit | Copy-ready fields in a floating panel over the company's form |
| 9 | Job tracker | Applications/saved jobs, status + notes, share, manual entries |
| 10 | Role practice | Company bank, skill tracks, coding (editor) and HR questions, instant score |
| 11 | Mock interviews | AI interviewer per company, voice mode, 45–60 min, up to 50/month free |
| 12 | Honest scores | Communication / technical / problem solving / overall on a strict 0–10 rubric + feedback |
| 13 | Progress | Score trend over sessions, real-interview reports |
| — | Outro | evalulabs.com — Find the job. Beat the ATS. Ace the interview. |

Company names (Nimbus Pay, Kite Labs, Cloudnine, Orbit Analytics, Zentro) and the candidate
(Aarav Sharma) are placeholders, as in `../candidate-portal-video`.

## Voiceover

ElevenLabs, voice "Raunak M – Trending Gen Z Reel Narrator" (`VXaLcMNoz4m5hut9MmOd`), model
`eleven_v4` → `public/vo/voiceover.mp3`. Script:

> [excited] Thirteen ways EvaluLabs helps you land your perfect job, all in one free candidate portal.
> One. Upload your resume once, and your profile builds itself: skills, experience, education and projects.
> Two. Live jobs from over eleven hundred companies' own career boards. India first, and refreshed every few hours.
> Three. Search that gets you. Type S D E, or front end, and it finds every matching title and skill.
> Four. Filter by location, work mode, years of experience, and how recently the job was posted.
> Five. Best match ranks every job by how well it fits your skills, your target roles and your preferences.
> Six. Run a free ATS check on any job. See your score breakdown, the keywords you match, and the ones you're missing.
> Seven. Match this J D tailors a copy of your resume to the posting. It never invents experience, and it keeps the same page count.
> Eight. The apply kit puts your details in copy-ready fields, in a panel that floats right over the application form.
> Nine. Save jobs, share them, and track every application with status and notes. Even the ones you found elsewhere.
> Ten. Practice the exact questions each role is likely to ask: the company's own bank, skill tracks, coding and HR rounds, scored instantly.
> Eleven. Take full AI mock interviews modelled on real companies, and speak your answers in voice mode.
> Twelve. Get honest, rubric-based scores on communication, technical depth and problem solving, with feedback on exactly what to fix.
> Thirteen. Watch your scores improve over time, and log the real interviews you give.
> [confident] EvaluLabs dot com. Find the job. Beat the ATS. Ace the interview.

## Timing and captions

`src/words.raw.json` holds faster-whisper (`small.en`, `word_timestamps=True`) word timings of the
voiceover. `python scripts/build_captions.py` turns them into `src/captions.json` (caption chunks,
spellings fixed: EvaluLabs, 1,100, “SDE”…). Scene start times in `src/timing.ts` sit ~0.25 s before
each spoken number, and the animation beats inside each scene (`src/scenes/*.tsx`, frame numbers
local to the scene) are placed on the words they illustrate. **If the voiceover is regenerated,
re-run the transcription, rebuild captions and update `STARTS` and the beats.**

## Commands

```bash
npm i
npx remotion studio                      # preview; each scene is also its own composition under "Scenes"
node scripts/stills.mjs /tmp/stills 10 45 90   # preview frames (seconds) as JPEGs
npx remotion render PortalFeaturesReel out/evalulabs-portal-reel.mp4 --codec=h264 --crf=20 --audio-bitrate=192k
```

`out/` is git-ignored; the rendered reel is committed as `evalulabs-portal-reel.mp4` next to this file.
