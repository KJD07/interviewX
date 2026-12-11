# STATE.md
## Current phase
Past the original phase plan. Phase 7 (subscriptions + Razorpay) is done,
plus a basic version of Phase 8 (voice) and a lot of features that weren't
in the original spec at all (see "Since Phase 6" below). Work is now
tracked as GitHub issues on the repo rather than one phase per chat.

## Done

### Phase 0 ✅
- Repo structure matches Section 3 of spec exactly
- `docker-compose.yml` wiring Postgres 15 → Django backend → Next.js frontend
  (Postgres has a healthcheck; backend waits for it to be healthy before starting)
- Django 5.0.6 + DRF 3.15.2 project boots cleanly (manage.py check: 0 issues)
  - All four app stubs registered in INSTALLED_APPS: accounts, companies,
    interviews, subscriptions
  - JWT (simplejwt) + CORS (django-cors-headers) configured in settings, not
    wired to URLs yet
  - Root `/` returns JSON health check; `/admin/` exists
  - `core/openrouter_client.py` placeholder exists at the correct path
- Next.js 14.2.35 + TypeScript + Tailwind 3.x builds cleanly (npm run build: 0 errors)
  - `src/lib/api.ts` and `src/lib/auth.ts` placeholders exist, not implemented yet
- `.env.example` committed; `.env` gitignored

### Phase 1 ✅
- `AUTH_USER_MODEL = "accounts.User"` added to `backend/config/settings.py`
- `apps/accounts/models.py` — custom `User(AbstractUser)` with fields:
  `subscription_plan`, `interviews_this_month`, `subscription_end_date`
- `apps/companies/models.py` — `Company`, `Role`, `Round`, `InterviewQuestion`
- `apps/interviews/models.py` — `InterviewSession` with transcript/scores as JSONField
- `apps/subscriptions/models.py` — placeholder
- All admin files created with inline nesting
- Migrations generated and committed

### Phase 2 ✅
- `apps/accounts/serializers.py` — RegisterSerializer, LoginSerializer
- `apps/accounts/views.py` — RegisterView (POST → 201 + tokens), LoginView
- `apps/accounts/urls.py` — /api/auth/register/, /api/auth/login/
- `backend/config/urls.py` — auth URLs + simplejwt TokenRefreshView at
  /api/auth/token/refresh/

### Phase 3 ✅
- `apps/companies/serializers.py` — flat list + nested detail serializers
- `apps/companies/views.py` — CompanyListView, CompanyDetailView, RoleListView,
  RoundListView, RoundDetailView; all IsAuthenticated; prefetch_related throughout
- `apps/companies/urls.py` — /api/companies/, /api/companies/<id>/,
  /api/companies/<id>/roles/, /api/companies/<id>/roles/<id>/rounds/,
  /api/companies/<id>/roles/<id>/rounds/<id>/

### Phase 4 ✅
- `apps/interviews/serializers.py` — InterviewSessionSerializer +
  InterviewSessionListSerializer
- `apps/interviews/views.py` — InterviewSessionListCreateView,
  InterviewSessionDetailView; scoped to request.user
- `apps/interviews/urls.py` — /api/interviews/, /api/interviews/<id>/

### Phase 5 ✅
NOTE: Phase 5 was fully built before STATE.md was updated. All three AI engine
endpoints exist and are wired. STATE.md was incorrectly saying "not started."

- `core/openrouter_client.py` — `build_interview_system_prompt`,
  `build_feedback_prompt`, `chat_completion` (httpx, GPT-4o-mini via OpenRouter)
- `apps/interviews/views.py` — `StartInterviewView` (POST /api/interviews/start/),
  `ChatView` (POST /api/interviews/<id>/chat/),
  `EndInterviewView` (POST /api/interviews/<id>/end/)
- `apps/interviews/models.py` — `feedback` TextField added, `ended_at` field
- `apps/interviews/urls.py` — all three AI engine routes wired
- Plan limit enforcement: free users capped at 2 interviews/month
- Feedback scoring: communication, technical, problem_solving, overall (0–10)
  - Since 2026-12-10, grading is per question (`_grade_session` in `apps/interviews/views.py`): the server decides each planned question's status (answered / skipped / not_reached) from the transcript, the model scores only answered questions (with `covered`/`missed` notes and, for recruiter interviews, evidence turns from that question), and `overall` is computed in code as the mean of question scores. A skipped question counts as 0; a never-reached one counts as 0 only in recruiter assessments, while practice is averaged over the questions reached. Results are stored in `insights.questions` and shown as "Question by question" on the results page and recruiter report. Older sessions keep their model-given overall and have no `insights.questions`.

### Phase 6 ✅
Files changed (all in `frontend/src/`):

- `lib/api.ts` — Full fetch wrapper with:
  - JWT Bearer header injection
  - Auto-refresh on 401 (with concurrent-request queue to prevent token
    race conditions)
  - `ApiError` class (status + detail + optional code)
  - Typed endpoints: `auth.register`, `auth.login`, `companies.list`,
    `companies.detail`, `interviews.list`, `interviews.detail`,
    `interviews.start`, `interviews.chat`, `interviews.end`
  - `tokens` object for localStorage access/refresh storage (SSR-safe)

- `lib/auth.ts` — Re-exports `tokens` and types from api.ts (keeps old
  import path alive)

- `context/AuthContext.tsx` — React context providing `user`, `loading`,
  `login`, `register`, `logout`; user snapshot persisted to `ix_user` in
  localStorage for instant hydration on reload

- `hooks/useAuth.ts` — Re-export of `useAuth` for ergonomic imports

- `components/ProtectedRoute.tsx` — Client component that redirects to /login
  if unauthenticated; shows "LOADING" spinner during hydration

- `app/globals.css` — Design tokens (CSS vars), Inter font, `cursor-blink`
  keyframe (the signature element), `fade-up` animation

- `app/layout.tsx` — Wraps app in `<AuthProvider>`

- `app/page.tsx` — Redirects to /dashboard or /login depending on auth state

- `app/login/page.tsx` — Login form (email + password), error display,
  link to /register

- `app/register/page.tsx` — Register form (email + username + password +
  confirm), field-level error for password mismatch

- `app/dashboard/page.tsx` — Protected; shows session history table (status
  badge, per-skill scores, date), plan badge + monthly usage, empty state,
  "Start interview" CTA → /companies

### Since Phase 6 (not tracked phase-by-phase anymore)
A lot landed after Phase 6 without STATE.md being kept in sync — this
section is a catch-up, not a phase-by-phase log like the ones above.

**Phase 7, as originally planned:**
- Free/Pro/Premium/Max subscription tiers with different monthly interview
  limits (`apps/subscriptions/plans.py`)
- Razorpay checkout for paid plans (`/upgrade` page, `create-order` +
  `verify-payment` endpoints)

**Beyond the original spec:**
- Google Sign-In + email OTP verification before an account can log in
  (spec said JWT only, no OAuth — this was a deliberate deviation)
- 4 plan tiers instead of the spec's 2 (free/premium)
- Mid-month interview top-up packs (Spark/Boost/Power) — buy extra
  interviews with Razorpay without upgrading your plan; credits roll over
- Skill-based interviews (Premium/Max only) — practice a single skill
  (React, SQL, Docker, etc.) instead of a full company loop, via `/skills`.
  The catalog is a curated bank in `apps/companies/skill_bank.py`: 25 skills
  in 8 categories (Frontend, Backend, Databases, CS Fundamentals incl. DSA/OOP/
  OS/CN/DBMS, Architecture, DevOps, Data & AI, Career/HR) × 3 rounds × 3
  hand-written questions with ideal answers (225 total, also listed in
  `/practice`). Data migration `companies.0010_seed_skill_bank` loads it on
  deploy; `seed_skills` runs the same idempotent, additive sync (missing
  skills/rounds/questions only, admin edits untouched) and can still
  AI-source extra questions with `--with-questions`
- Voice — Web Speech API speech-to-text/text-to-speech during interviews
  (this is the spec's Phase 8, in early form). The two halves are separate
  switches: the interviewer **always speaks its turns out loud** (on by
  default, silenced only by the header's AI-voice mute or a browser with no
  `speechSynthesis`), while "Answer by voice" is opt-in and only controls
  the candidate's mic. Typing an answer still gets a spoken reply.
- Full-screen "focus mode" during interviews — auto-ends the interview if
  the candidate exits full screen or switches tabs
- Progress/analytics page (`/progress`) with score history charts
- AI question sourcing — admin-triggered pipeline that researches and
  extracts real candidate-reported questions from the web
  (`core/question_sourcing.py`)
- Optional real-interview-report form after a session ends (paid plans) —
  candidates can report a real interview they gave elsewhere
- Marketing site: landing page, About, Careers pages, full visual redesign

**Closed via GitHub issues:**
- #7 — free/paid users who ran out of interviews had no working way to buy
  more (the button was just a link to the full upgrade page, and one banner
  had no button at all). Added a working "buy more interviews" flow to the
  dashboard and companies page, and fixed the limit check to actually
  account for purchased top-up credits.
- #8 — companies and skills selection pages had no search or pagination,
  just one long list. Added real-time search and 5-per-page pagination to
  both (client-side, shared hook).
- SEO/AEO baseline. The site previously served no `robots.txt` and no
  `sitemap.xml` (both 404), and every one of the 19 routes shared a single
  title/description from the root layout — there was no per-page metadata
  anywhere, no canonicals, no OpenGraph/Twitter cards and no structured data.
  Added `app/robots.ts`, `app/sitemap.ts`, a generated `/og.png` share card,
  and `lib/seo.ts` as the single source of truth for metadata. Because every
  page is a client component (which cannot export `metadata`), per-route
  titles are supplied by thin server `layout.tsx` wrappers — one per route,
  with authenticated surfaces marked `noIndex`. For AEO: Organization /
  WebSite / SoftwareApplication JSON-LD, a homepage FAQ section with FAQPage
  markup (native `<details>`, so answers are in the SSR HTML without JS), and
  `public/llms.txt`. The schema carries an explicit `alternateName` and the
  FAQ disambiguates EvaluLabs from `evalulab.com`, an unrelated Montreal
  cosmetics lab that currently owns the "evalulabs" SERP.
- **SEO/GEO/AEO execution playbook:** `docs/SEO_GEO_AEO_PLAN.md` (phased plan
  for ongoing search and answer-engine work — update the decision log there
  when implementing).
- SEO/GEO/AEO pass against that playbook (2026-09-24). Robots now disallows
  enterprise workspace routes and `/analytics`, and names the major AI search
  crawlers with the same allow/disallow policy. Sitemap drops `/login` and adds
  `/blogs/ai-technical-interview`, `/blogs/ai-coding-interview`, and
  `/blogs/interview-proctoring`. `/companies` and `/skills` keep a public
  server intro (catalog names and CTAs only) and no longer redirect logged-out
  visitors to login; the picker still requires an account. Homepage metadata
  and FAQ JSON-LD live on the server page. Brand copy, `llms.txt`, and
  `llms-full.txt` cover practice and enterprise screening, coding, and
  proctoring without claiming a hidden test runner or gaze/low-light checks.
- Marketing analytics + attribution (2026-10-30). `lib/attribution.ts` keeps a
  first-touch (never overwritten) and last-touch snapshot of UTM params, ad
  click ids, external referrer and landing page in localStorage; it's sent with
  register and Google sign-in and stored on `User.signup_source` /
  `User.signup_attribution` (sanitized by `accounts/attribution.py`, filterable
  in Django admin). GA4 (`lib/gtag.ts`, `components/GoogleAnalytics.tsx`) loads
  only when `NEXT_PUBLIC_GA_MEASUREMENT_ID` is set, queues on `dataLayer`, and
  receives every `trackEvent()`/page view alongside PostHog. New events:
  `signup_started`, `signup_completed` (GA `sign_up`), `login_completed` (GA
  `login`), `ats_check_completed`, `job_saved`, `resume_uploaded`,
  `application_tracked`. Search Console/Bing verification meta tags come from
  env. Setup checklist and UTM naming rules: `docs/MARKETING_SETUP.md`.

## Next
Open GitHub issues:
- #5 — add more companies to `seed_companies.py` (only 6 exist right now)
- #6 — automatic documentation updates on code changes (needs scoping —
  this is a CI/tooling decision, not a small change)

Still not started from the original spec:
- Phase 9 — custom Next.js admin panel (still using Django's built-in admin)
- Phase 10 — production deploy setup (frontend/Dockerfile now defaults to a production `next build` + `next start` stage, compose uses its `dev` stage; no Railway config in the repo yet)

## Decisions / deviations from spec
- Next.js pinned to 14.2.35 (patched version for Dec 2025 RSC CVEs)
- All four app stubs registered in INSTALLED_APPS in Phase 0 (empty, no models)
  so the folder structure is fully in place from the start.
- `InterviewSession` uses `settings.AUTH_USER_MODEL` (not a direct import of
  `User`) — correct Django pattern to avoid circular imports.
- Login uses email lookup + authenticate(username=...) because Django's
  default backend authenticates by username; no custom backend needed.
- CompanyListView uses flat CompanyListSerializer (no nested roles) to keep list
  payloads small; full nesting only on /api/companies/<id>/ detail endpoint.
- Token refresh uses a queue to prevent race conditions when multiple requests
  fire simultaneously on a stale access token.
- User snapshot stored in `ix_user` localStorage to avoid a round-trip on
  every page load; cleared on logout.

## Known issues
- `interviews_this_month` never resets monthly and `subscription_end_date`
  is never checked anywhere — free users effectively get 2 interviews
  total (not 2/month), and paid plans don't expire or renew automatically.
- The round list UI expects a `round_type` field the backend doesn't send —
  round type badges render blank.
- Seeded company `tone_style` values (`formal_strict`, `casual_friendly`)
  don't match the interview prompt's tone keys (`formal`, `casual`,
  `aggressive`) — affected companies fall back to a generic tone instead
  of the intended one.
- No rate limiting on login/register/OTP endpoints.
- No automated frontend tests (the backend has a Django test suite; CI runs it plus frontend lint/type-check/build — see "Deploy & CI").
- Local dev needs real Razorpay test-mode keys in `.env` to complete a
  payment or top-up purchase — without them it fails with a clean
  "Authentication failed" error. Expected, not a bug.

## Candidate portal: free platform, live jobs, practice (apps/careers)
- `PLATFORM_FREE` (default true): `effective_plan()` returns `max` and `effective_monthly_limit()` the Max limit (50) for every candidate. Set `PLATFORM_FREE=false` to restore the tiers. Sponsorship campaigns still set their own interview limit.
- `/jobs` (Live jobs): ~1,100 companies' own public careers boards on Greenhouse, Lever, Ashby and SmartRecruiters (SmartRecruiters fetched with `country=in` — Swiggy, Bosch India, ServiceNow, NielsenIQ…; description fetched lazily like Greenhouse) (keyless JSON APIs; `JobBoard` rows seeded from `careers/data/job_boards.json`, every slug verified live when the list was built) plus the Remotive/Arbeitnow aggregator feeds — ~45k open roles. The platform targets Indian candidates: each job stores `in_india` (located in India, or remote and open to anywhere/APAC/Asia — `feeds.is_india_job`), and the page defaults to `region=india` with a "Worldwide" toggle. Postings older than `JOB_MAX_AGE_DAYS` (60) are skipped at ingest and deleted at the end of every sweep (saved jobs/applications keep their snapshot; their FK goes null). A sweep runs once per `JOB_REFRESH_HOURS` (5), driven by the **`job_sweeper` compose service** (`manage.py sweep_jobs`, checks every 10 min, `--once` for a one-shot) so it never runs inside daphne. Sweeps are claimed under a row lock (`feeds.claim_sweep`); one left "running" for over an hour (process died mid-sweep) is reclaimed. Without the sweeper (`JOB_SWEEPER_EXTERNAL` unset) the first request after expiry claims it and runs it on a background thread; with it, requests only step in once the feed is 2× stale (`JOB_REFRESH_SYNC=true` runs it inline, used by tests). `manage.py refresh_jobs` forces one. Re-sweeps only write rows whose fields changed (an unchanged board costs zero writes). Descriptions keep one line per paragraph and "- " bullets (`feeds._clean_description`); the jobs page renders them as headings/lists and recovers structure from older flat descriptions. Boards are fetched over a thread pool (`JOB_FETCH_CONCURRENCY`, default 16) with one low-concurrency retry pass; a full sweep takes ~1 min after the first (~4 min cold, mostly skill extraction). Closed roles disappear from a company's board, so they're deleted on the next sweep; a board failing 5 sweeps in a row deactivates itself (admin can re-enable). Greenhouse list payloads carry no description, so it's fetched lazily (`feeds.ensure_description`) when a job is opened or ATS-checked. Each job stores `work_mode` (remote/hybrid/onsite), `level` (entry/mid/senior, title keywords then "N years" in the description) and `skills` (skill graph) at ingest; newest 200 per board kept.
- **Indian company boards.** Indian startups mostly hire through ATSs the original fetchers didn't cover, so `feeds.py` also reads Keka (`<sub>.keka.com`; the jobs API is keyed by an org GUID scraped from the careers page each sweep), Freshteam (`<sub>.freshteam.com/hire/widgets/jobs.json`) and Workday (token `<tenant>/<wdN>/<site>`, POST `/wday/cxs/.../jobs` 20 per page, filtered to the tenant's own "India" location facet when it has one; the list only gives relative dates — "Posted 30+ Days Ago" is stored as 30 days, so such roles never age past the 60-day cutoff — and descriptions are fetched lazily like Greenhouse). `manage.py discover_job_boards` (`careers/discovery.py`) takes `careers/data/india_companies.json` (~300 Indian companies/startups with careers URLs), detects ATS links on each careers page (plus up to 3 same-site jobs links), guesses slugs from the name on Greenhouse/Lever/Ashby/Keka/Freshteam, verifies each candidate with the real fetcher (≥1 India role if linked from the company's page; ≥50% India if only guessed) and inserts new boards into `job_boards.json` alphabetically. First run added 31 boards, plus BrowserStack, Fractal and Sprinklr (Workday) by hand — Sprinklr's careers page 403s, and Workday was in a maintenance window (every tenant 303s to its maintenance page) during the file-writing run (Sarvam AI, BrowserStack and Fractal on Workday, Jupiter, Niyo, Dhan, GoKwik, Haptik, Ninjacart, Noise, Zenoti…). Not covered: Darwinbox (BigBasket, CleverTap, Unacademy, Spinny, PharmEasy — its API is behind a Cloudflare bot check + Turnstile), TurboHire (Flipkart, Ola Electric) and Zoho Recruit (no public jobs API); about a third of careers pages also 403 any non-browser client (Cloudflare), so those companies are only found via slug guessing. Re-run the command after adding companies to the JSON. The command also reads a spreadsheet directly (`--file list.xlsx`: every sheet with a "Company" header; a "careers" column is used unless it's a search-engine link; sheets not named for India are `india_only=False`, i.e. keep boards with any open roles, shown under Worldwide), tries `<name>.com/.ai/.io(/.in)/careers` when there's no URL, skips companies that already have a board, prints each company as it finishes, un-escapes `\/` in embedded JSON before matching links, and understands `wdN.myworkdaysite.com/recruiting/<tenant>/<site>`. Guessed Keka subdomains must match the org name Keka reports (a guess once picked "Group Bayport" for Caterpillar); Freshteam's placeholder "Sample Job Posting" is dropped. The 650-company target list (400 India tech companies + 250 US startups) added 53 boards after review (177 companies were already covered; most of the rest run their own portal, SuccessFactors, Darwinbox, Oracle HCM, Phenom, Eightfold, iCIMS or TurboHire). Workday's `wd5` data centre was in maintenance during that run, so Cisco, CrowdStrike, Palo Alto Networks, Red Hat, GE HealthCare, Thermo Fisher, Thomson Reuters, F5, Citi, Target, Carrier and Juniper (HPE) still need a re-run.
- Filters: roles/skills/companies and locations are multi-value chip inputs (repeated `q=` / `location=` params; OR within a group, AND across groups); work mode; **experience as a years range slider** (`exp_min`/`exp_max` params, 0–15, 15 = "15+"; matches jobs whose asked-for range overlaps — `Job.exp_min/exp_max` come from `feeds.infer_years`: fresher titles 0–1, else the first "N-M / N+ years … experience" in the description, else the level's typical range; the old `level` param still works); posted within 1/3/7/30 days. **"Best match" toggle** (`best_match=1`) keeps only jobs scoring ≥ `MIN_MATCH` (45) against the profile (`careers/matching.py`: skill overlap + target-role title overlap + level fit + work-mode/location nudges, over the newest 2,000 SQL-prefiltered candidates — a shared title word alone no longer qualifies). **Sort** orders what is shown: "Highest match %" (ties newest first) or "Most recent" (so with Best match on: the newest of the good matches). Turning Best match on selects Highest match %; off selects Most recent. **Same-role stacking:** postings with the same company + title (e.g. 100+ "AI Native Engineer" openings, differing only by location) collapse into the newest one; different roles at a company list separately. Each job carries `stack_more` and its card shows "+N more openings for this role", which sets `company` + `exact_title` (lifting the stacking). Migration 0005 backfilled `exp_*` from `level` only — rows refine on the next sweep (or when a lazily-described job is opened). Save / Share (`/jobs?job=<id>` pins that job) / Apply. Apply opens the "apply kit" (`components/ApplyKit.tsx`): the candidate profile as copy-ready fields (name split first/last, contact, links, latest job, latest education, skills, summary, resume download) plus "Open application form ↗", which opens the posting and records a `JobApplication`. Browsers can't fill another site's form, so copy-paste is the mechanism; "Float this panel" moves it into an always-on-top Document Picture-in-Picture window (Chrome/Edge) or a small popup window elsewhere, with the app's stylesheets copied in as text and clipboard writes going through that window's own `navigator`.
- `/profile`: `CandidateProfile` filled once from an uploaded resume (`careers/profile_parser.py`: one OpenRouter call when `OPENROUTER_API_KEY` is set, deterministic rules otherwise or on any failure), then edited by hand. Tabs: Profile (resume download/replace/remove, basics, skills, experience, education, projects, certifications), Applications (tracker with status + notes, manual entries for roles found elsewhere), Saved jobs, Job preferences (target roles, locations, work modes, level → Best match). Saved/applied rows snapshot the posting so they survive it closing. The profile resume is used automatically for ATS checks when nothing is uploaded/pasted.
- Per-job ATS check = local, deterministic scoring (`careers/ats.py` on the `careers/skillgraph.py` skill graph) — no LLM, zero cost. Score = skills & keywords 60 / experience 15 / job title 10 / education 5 / resume structure 10; a part the posting says nothing about (no years, no degree) is dropped and the rest re-weighted. Keywords: the JD is split into sections by its headings (Requirements/Must have → required ×3, responsibilities/untagged → ×2, Nice to have/"is a plus" → ×1, About us/Benefits/EEO → ignored), title/tag skills weigh +2, "Python or Java" is one either-or requirement, the employer's own name and "work with product/sales" team mentions aren't requirements. Resume credit: exact mention 1.0, only implied via the graph (React → JavaScript) 0.6 with a "write it out" tip. Experience = merged resume date ranges outside Education/Projects (or an explicit "N years of experience") vs. the JD's "N+ years"; title = the JD's core title words in the resume; education = required degree level; structure = email/phone, Experience/Education/Skills headings, quantified bullets, length. Response adds `keywords` (importance + matched/implied/missing), `breakdown`, `experience`, `suggestions`, `implied_keywords`; `matched_keywords`/`missing_keywords` keep their meaning. The skill graph (~250 skills, ~400 surface forms, one compiled regex — ~3× faster than the old per-skill scan) only counts plain-English words in their capitalised form (Go, REST, Excel, Swift, Spring…) and skips verb uses ("react to", "Excel at", "go-to-market"). Free accounts get the ATS check on `ATS_FREE_DAILY_LIMIT` (5) jobs/day and Match this JD on `TAILOR_FREE_DAILY_LIMIT` (5) jobs/day — the cap counts distinct jobs, re-running on a job already used today is free (`jobs_used_today()` in `careers/graphs.py`; `ResumeCheck`/today's `TailoredResume` rows are the ledger, so Match this JD only prunes rows from earlier days). The stored `pro` plan (sold as "ATS Unlimited", ₹199/month or ₹1,990/year) or any paid plan/sponsorship is unlimited (`has_unlimited_ats()`). Resume can be uploaded (PDF/DOCX/text, 5 MB; parsed locally with pypdf/python-docx — scanned-image PDFs and legacy .doc unsupported), pasted, or taken from the profile. Text/profile checks are sent as JSON, never as an empty multipart body: Twisted (under daphne) answers a part-less multipart POST with a bare 400 before Django/CORS runs, which the browser surfaced as "Something went wrong."
- **Keyword job search.** The jobs page search used to match each term as one exact substring of the title, so "frontend engineer" missed "Senior Front-End Software Engineer". `careers/search.py` now splits a term into keywords (filler words like "jobs"/"role" dropped, plurals stemmed, multi-word spellings folded: front end/front-end/frontend, machine learning→ml, node js→nodejs), expands synonyms/abbreviations (sde/swe→software engineer, engineer≈developer, sr→senior, 2≈II, qa, pm, hr…) and requires every keyword to match a word start in the title or company, or a canonical skill on the posting. Short words and skill names match whole words only ("java" ≠ JavaScript, "ai" ≠ "maintenance"). If nothing matches every keyword, one keyword may miss and the API returns `search_relaxed: true` (the page shows a notice). Results are ranked whole phrase in title > all keywords in title > other matches, then by the chosen sort. Regexes run as Postgres `~*`; no search index or LLM.
- **Candidate UI kit.** Every page in the candidate shell (dashboard, companies, skills, practice, live jobs, progress, profile) is built from `components/ui.tsx` (`PageContainer` 1120px, `PageHeader`, `Card`/`CardHeader`, `StatTile`, `EmptyState`, `Notice`, `Segmented`, `SearchField`, `ScoreBar`) plus the `.ui-card` / `.btn*` / `.chip` / `.tag*` / `.ui-input` / `.segmented` classes in the "Candidate app UI kit" block of `globals.css`. New candidate screens should use these rather than hand-rolled radius/border/padding. The dashboard is readiness card + four equal stat tiles, then four quick-action tiles (mock interview, practice, live jobs, report a real interview), the sessions table card, and the real-interview reports list (hidden until the user has one). Its snapshot stats now always cover every completed session — the table's status filter no longer changes them. `components/LineChart.tsx` is shared by the dashboard sparkline and the progress trendlines.
- The candidate sidebar no longer shows Partner (partners still reach `/partner` directly and via the partner shell); it shows Profile instead.
- **Match this JD — tailored LaTeX resume** (`careers/latex_resume.py`, zero API cost). The candidate saves their resume's LaTeX source on `/profile` (`CandidateProfile.resume_latex`, `POST/GET/DELETE /api/careers/profile/resume-latex/` — a `.tex` file or pasted JSON `{latex}`, ≤200 KB, must have `\documentclass` + `\begin{document}`; a compile is attempted on upload and any failure comes back as a non-blocking `warning`). On a job's details, `POST /api/careers/jobs/<id>/tailor-resume/ {confirmed_skills}` makes a **copy** (`TailoredResume` row, newest 20 per user kept; `resume_latex` is never modified): LaTeX → text (`latex_to_text`, preamble/comments/options/URLs dropped, headings on their own line) → `ats_check` before → (1) respell skills the resume already has into the posting's spelling, only in visible text, never in commands/URLs/comments/math (ReactJS→React, Postgres→PostgreSQL; short abbreviations become "Machine Learning (ML)"; all-lowercase words like "node" are left alone as they may be plain English); (2) add posting skills that are **implied** by the resume (React→JavaScript), found in the profile (skills, certifications, headline/summary, experience/project text, uploaded resume text) or **ticked by the candidate** from the `confirmable` list — nothing else — as a **copy of the template's own last skills row** relabelled "Additional" (`\textbf{Additional}{: …}` in Jake's template, "Additional: …" for plain rows), so fonts/spacing match; a free-text skills section gets them appended to its last list; with no Skills section they aren't added (note in `unchanged_reasons`); (3) if the title part is under 100 and the resume has a summary, a "Targeting <role> roles; hands-on with …" sentence is appended inside it (same font). **No section is ever added** unless the candidate ticks "Add a Summary section" (`add_summary_section: true`; the text is offered as `suggested_summary`). (4) `\input{glyphtounicode}\pdfgentounicode=1` is added to the preamble if missing (exact PDF text layer, no visual change). **Layout + readability check** (when `pdflatex` exists): original and tailored are compiled and read back with the same pypdf extractor the ATS check uses; the copy **never has more pages than the original** (a 1-page resume stays 1, a 4-page stays 4). Versions with progressively fewer changes are compiled until one fits: full tailoring → added skills appended to the last skills row instead of a new row → `\enlargethispage{\baselineskip}` → `\linespread{0.97}` + two extra lines on page 1 → no summary sentence/section → no "Machine Learning (ML)" expansions → the largest importance-ordered prefix of the added skills (binary search) → respellings only → text-layer fix only → the original untouched. Whatever was held back is listed in `unchanged_reasons`, and tighter spacing in `changes`. (Previously, if dropping the summary and expansions wasn't enough, the longer copy was returned with a warning, so a full 1-page resume could come back as 2 pages.), and every word of the visible text must come out of the PDF — if one doesn't (usually a hyphenated split like "Kuber-netes"), hyphenation is turned off (`\hyphenpenalty=10000`, `\emergencystretch=3em`) when that doesn't add a page. `layout` = {pages_before, pages_after, words_checked, unreadable}; before/after scores are then both computed from the PDFs' text (what an ATS really reads). The checked PDF is cached by source hash (`compile_cached`), so the download reuses it. Titles, employers, dates, degrees, bullets and numbers are never edited; `unchanged_reasons` tells the candidate what only they can fix. `GET /api/careers/tailored/<id>/pdf|tex/` downloads it; PDF = local `pdflatex` (TeX Live in `backend/Dockerfile`), sandboxed: `-no-shell-escape`, kpathsea `openin_any/openout_any=p` (no absolute/parent paths), throwaway temp dir, 20 s timeout per pass, at most `LATEX_MAX_PARALLEL` (2) compiles at once, PDF cached 1 h. No `pdflatex` → 503 `pdf_unavailable` and the `.tex` download still works; a compile error → 422 with the log tail. Throttles: `careers_profile_latex` 20/h, `careers_tailor` 30/h, `careers_tailor_pdf` 60/h. Not counted against the ATS daily quota. `CORS_EXPOSE_HEADERS = ["Content-Disposition"]` so the browser keeps the server's download filename. Known limits: single-file LaTeX only (`\input` of other files fails), pdflatex only (XeLaTeX/LuaLaTeX templates such as Deedy fail to compile), `fontawesome5`/icon fonts (texlive-fonts-extra, ~1 GB) aren't installed — such users download the `.tex` and compile on Overleaf.
- `/practice`: type an answer to an approved `InterviewQuestion` that has an `ideal_answer`, get a 0–10 score from local term-coverage scoring (`careers/practice.py`) — no LLM, no Jev, zero cost. Jev is used for the ATS check only.
- `/practice` is **role-based**: it opens on the candidate's tracked applications (`JobApplication`); picking one calls `GET /api/careers/practice/applications/<id>/` (`careers/role_practice.py`), which assembles every question likely for that role with zero API cost — (1) the company's own bank when the application's company matches a catalog `Company` (`company_key()` strips "Pvt Ltd"/"Technologies"/"India"…; role picked by title-word overlap, all roles if none overlaps), (2) skill-bank tracks from the posting's skills (`SKILL_TRACKS`) plus defaults per role family (`ROLE_FAMILIES` regexes on the title: engineering, frontend, data, devops, QA, product, design, sales, marketing, HR, finance, operations), always ending with "HR & Behavioral", and (3) the static `careers/practice_library.py` (role-fit questions, extra coding/SQL problems, questions for non-engineering families). Library questions have string ids `lib:<key>` that `practice/validate/` also accepts — never rename a key. Coding questions open in a Monaco editor (`components/practice/PracticeCodeEditor.tsx`, starter code + language picker) with an approach box; code is **not executed** — code + explanation are keyword-scored against the ideal answer like any other answer. `?app=<id>` deep-links a role (the profile's Applications tab has a Practice button); `?mode=general` keeps the old random mixed bank.
- Known limits: feed content depends on third-party free APIs; job descriptions with no recognisable skills return 422.
- Optional Jev (TypeSafe) second opinion on ATS checks (`careers/jev.py`): enabled only when `TYPESAFE_API_KEY` is set. Jev is a decision model (no parsing/generation), so it judges locally-extracted resume text: one fit Score + one Noul per missing keyword (confirmed ≥0.75 moves a keyword to matched). One ~3–4k-token call per check, 8s timeout, any failure falls back to the keyword result. Skipped for over-quota users.
- Pricing while `PLATFORM_FREE`: everything is free; the only thing sold is **ATS Unlimited** — ₹199/month or ₹1,990/year (the existing `pro` plan, relabelled via `plan_label()`; `PaymentOrder.billing` = monthly|yearly, priced by `amount_for(plan, billing)`, 30 or 365 days via `billing_days()`; buying the plan you already have extends the end date). `/pricing` never pre-fills a coupon — partner codes are applied only when typed into its "Have a partner or coupon code?" field. `purchasable_plans()` = `{"pro"}`, top-up packs are rejected (400) by the create-order endpoints, `/pricing` shows only Free vs ATS Unlimited, top-up/upgrade buttons are hidden. `/me` and login payloads carry `platform_free` and `ats_unlimited`; logged-out pages use `NEXT_PUBLIC_PLATFORM_FREE` (default true). Reviews, the bonus-interview admin action and interview-limit messages now use `effective_plan()`.

- **Homepage (`/`) repositioned around the candidate portal** (`app/HomeClient.tsx`, `app/home-faqs.ts`): hero "Find the job. Beat the ATS. Ace the interview." with the 38s tour video (`public/videos/candidate-portal.{mp4,webm,vtt}` + poster; source and re-render steps in `marketing/candidate-portal-video/`), stat strip and FAQ built from `lib/plans.ts` constants (`ATS_FREE_DAILY_LIMIT`, `PLANS.max.monthlyLimit`, `PLANS.pro.priceRupees`), six portal feature cards (profile, live jobs, ATS, apply kit, tracker, role practice), then the verified-question mock interview section. Home JSON-LD now adds a `VideoObject` (`videoSchema()` in `lib/seo.ts`); `softwareApplicationSchema()` and `public/llms.txt` list the portal features and the free plan. Homepage copy assumes `PLATFORM_FREE` — revisit it if that is turned off. Site-wide SEO was repositioned to match: `BRAND_DESCRIPTION` and the root default title ("Free Candidate Portal and AI Interview Platform"), root keywords, the `/og.png` share card, `/pricing` title/description, and `public/llms-full.txt` (new candidate-portal section and free-plan wording).

## Graph engine (`core/graph.py`) and the ATS graph (`apps/careers/graphs.py`)
- `core/graph.py`: tiny plain-Python graph runner (no deps). Nodes are `fn(state) -> partial dict`, static `.edge()`, code-controlled `.route()` routers, per-node `.on_error()` fallback, `END`, `max_steps` guard, per-run trace `[{node, ms, error}]` (logged at DEBUG). Routing is always decided in code, never by a model.
- **ATS graph**: `parse_resume` (400) → `load_job` (404) → `keyword_score` (422) → `quota_precheck` (429, before any paid call) → `jev_assess` only if Jev enabled (failure → `save`) → `rescore` only if Jev answered → `save` (locked transaction, re-checks quota, writes `ResumeCheck`). `ResumeCheckView` just runs the graph; HTTP behaviour unchanged.
- Next: the interview loop (`apps/interviews` start/chat/end) as a graph — separate PR, not started.

## Deploy & CI
- **Migrations run on every deploy.** `backend/docker-entrypoint.sh` is the image `ENTRYPOINT`, so it runs before any command — including compose's `command:` override (previously the entrypoint was the `CMD`, which compose replaced, so `docker compose up` never migrated). It runs `manage.py migrate_on_deploy`: waits for Postgres, then `migrate` under a Postgres advisory lock so several containers starting at once migrate one at a time. The RQ worker uses `RUN_MIGRATIONS=wait` (waits until the schema is current, never migrates); `RUN_MIGRATIONS=false` skips. It also runs `collectstatic` (`COLLECTSTATIC=false` skips).
- **Lint gates every build.** ESLint is configured (`frontend/.eslintrc.json`, `next/core-web-vitals`); the frontend image runs `npm run lint` and an error fails the build. `npm run lint:fix` fixes what's auto-fixable.
- **CI** (`.github/workflows/ci.yml`, every push to main and every PR): `makemigrations --check` (a deploy can only apply migrations that exist), backend tests on Postgres 15, frontend lint, `tsc --noEmit` and `next build`.

