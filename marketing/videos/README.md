# Site videos

Three films, drawn in the live site's style (`frontend/src/app/landing.css`: the
paper and night palette, the six tones, DM Sans and Fraunces italic from
`frontend/public/brand`, 2px-style ink edges with hard offset shadows, the
numbered tone tabs). Each film is a plain HTML page whose `seek(t)` sets every
element for time `t`, so a render is frame-exact and repeatable.

| Film | Source | Served from | Used on |
| --- | --- | --- | --- |
| Candidate portal tour, 38s, voiceover | `candidate-portal.html` | `frontend/public/videos/candidate-portal.{mp4,webm,vtt}`, `candidate-portal-poster.jpg` | the tour dialog on `/`, VideoObject in `app/page.tsx` |
| From the desk, 30.5s, silent | `desk.html` | `frontend/public/enterprise/desk.{mp4,jpg}` | "From the desk" on `/enterprise` |
| From the seat, 27.5s, silent | `seat.html` | `frontend/public/enterprise/seat.{mp4,jpg}` | "From the seat" on `/enterprise` |

Shared pieces: `kit.css` (tokens and components), `kit.js` (easing, springs and
the `rise`, `pop`, `flip`, `typeIn`, `count`, `fill`, `ring`, `wave`, `cursor`
helpers), `render.js` (frames to video), `encode.sh` (web files).

Sample names (Nimbus Pay, Kite Labs, Example Labs, Acme, Meera K. and the rest)
and every score are placeholders, the same ones the landing pages use.

## Voiceover (ElevenLabs, voice "Kyle", eleven_v4): `candidate-portal-vo.mp3`

> Job hunting shouldn't feel like guesswork. Meet the EvaluLabs candidate portal.
> Upload your resume once, and your profile builds itself. Explore forty-five
> thousand live jobs from over eleven hundred company boards, India first, ranked
> by how well you match. Run a free ATS check on any role, and see exactly which
> keywords you're missing. Apply faster with a copy-ready apply kit, and track
> every application in one place. Then practice the exact questions that role is
> likely to ask, and sharpen up with AI mock interviews. EvaluLabs. Get prepared.
> Get hired.

The voiceover starts 0.4s in. The tour's scene times in `candidate-portal.html`
follow it, and so do the captions in `frontend/public/videos/candidate-portal.vtt`:
change the voiceover and both need new times.

## Re-rendering

Needs ffmpeg and either `playwright` or `puppeteer-core` with Google Chrome
(`CHROME=/path/to/chrome` to point elsewhere). From this directory:

```bash
node render.js candidate-portal.html stills /tmp/frames 5 15 20   # check single frames
node render.js candidate-portal.html video /tmp/tour-master.mp4 38
node render.js desk.html video /tmp/desk-master.mp4 30.5
node render.js seat.html video /tmp/seat-master.mp4 27.5
./encode.sh tour /tmp/tour-master.mp4 ../../frontend/public/videos candidate-portal
POSTER_AT=27 ./encode.sh film /tmp/desk-master.mp4 ../../frontend/public/enterprise desk
POSTER_AT=1.5 ./encode.sh film /tmp/seat-master.mp4 ../../frontend/public/enterprise seat
```

`render.js` writes a near-lossless 1080p30 master. `encode.sh` makes the files the
site serves: the tour at 1920x1080 as H.264/AAC (CRF 25) and VP9/Opus (CRF 42), the
films at 1600x900 as H.264 only (VP9 was no smaller for these flat, silent films),
plus a JPEG poster each.
