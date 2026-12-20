# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project

EvaluLabs — an AI mock-interview platform. Next.js frontend + Django REST
backend + Postgres, with an LLM (OpenRouter, `openai/gpt-4o-mini`) acting as
the interviewer and grader. See `PROJECT_MASTER_SPEC.md` for the original
frozen spec and `STATE.md` for what's actually built vs. planned — **STATE.md
is the authoritative log of current progress and known issues**, not the
spec. For SEO, GEO, and AEO work, follow `docs/SEO_GEO_AEO_PLAN.md`; for analytics, UTM links and outreach email, `docs/MARKETING_SETUP.md`. Ongoing work is tracked as GitHub issues on this repo.

## Commands

### Local dev (Docker — the normal way to run this project)
```bash
cp .env.example .env      # fill in real values first
docker compose up --build
```
Frontend: http://localhost:3000 · Backend: http://localhost:8000 · Admin: http://localhost:8000/admin

Migrations apply automatically on every container start (`backend/docker-entrypoint.sh` is the image ENTRYPOINT → `manage.py migrate_on_deploy`, advisory-locked; the RQ worker only waits for them). So a model change must ship with its migration — CI fails on `makemigrations --check`.

### Backend (Django, from `backend/`)
```bash
python manage.py runserver
python manage.py migrate
python manage.py makemigrations <app>
python manage.py createsuperuser
python manage.py test                          # all tests
python manage.py test apps.accounts            # one app
python manage.py test apps.accounts.tests.SubscriptionCycleTests.test_free_user_counter_resets_after_30_days  # one test
python manage.py seed_companies                # apps/companies management command
python manage.py seed_skills                   # apps/companies management command
python manage.py seed_enterprise_demo --email you@example.com  # local only (DEBUG): demo org you admin, question bank, invites in every stage; re-runnable
python manage.py run_interview_workers        # interview grading, invite delivery and question rubrics
python manage.py generate_question_rubrics    # tags + key points for questions without the worker; --retry-failed, --regenerate
python manage.py calibrate_grading            # manual only: re-grade the hand-graded set with the real model (~1-3 cents) after a grading prompt/model change
python manage.py discover_job_boards           # find Indian companies' job boards (careers/data/india_companies.json) → job_boards.json; --dry-run, --only NAME
python manage.py find_hiring_emails            # write public hiring inbox candidates to careers/data/hiring_emails.json for review
python manage.py find_hiring_emails --load      # apply the reviewed file to blank JobBoard hiring inboxes
```
Test gotchas: settings default to `DEBUG=False`, which turns on `SECURE_SSL_REDIRECT` — run tests with
`DJANGO_DEBUG=True` (or `DJANGO_SECURE_SSL_REDIRECT=False`) or API tests get 301s. The DB is Postgres
(`POSTGRES_HOST`, default `db` = the compose service). Without Redis, development can run scoring inline
(`INTERVIEW_SCORING_SYNC=true` forces it).

### Frontend (Next.js, from `frontend/`)
```bash
npm run dev
npm run build
npm run lint        # ESLint (next/core-web-vitals); also runs in the Docker build and CI
npm run lint:fix
```

There is no automated frontend test suite (see STATE.md "Known issues").

## Architecture

### Backend: Django apps, one shared plans module
- `apps/accounts` — custom `User` model (`AUTH_USER_MODEL = "accounts.User"`), JWT auth (register/OTP-verify/login/Google sign-in), `EmailOTP`. `User.sync_subscription_state()` lazily downgrades lapsed subscriptions, rolls the monthly interview counter every 30 days, and attaches/expires/rolls institutional sponsorships (see below) — called on request (no Celery/cron worker exists), not on a schedule.
- `apps/companies` — `Company` → `Role` → `Round` → `InterviewQuestion`, all nested under `/api/companies/`. **Skills are `Company` rows with `kind="skill"` instead of `kind="company"`** — same models, same endpoints, filtered with `?kind=skill`; there is no separate skills table.
- `apps/interviews` — `InterviewSession` (transcript + scores + insights as JSONFields) plus the three AI-engine endpoints (`start/`, `<id>/chat/`, `<id>/end/`) that drive the whole interview loop through `core/openrouter_client.py`. Also owns `RealInterviewReport` (optional post-interview form, paid plans only) and `ProgressView` (score history for `/progress`).
- `apps/subscriptions` — `PaymentOrder` + **PayU** hosted checkout (`core/payu.py`; create-order returns form fields, PayU posts back to `/api/subscriptions/payu/success|failure/`, stuck orders are reconciled lazily), for both plan upgrades and mid-month interview top-up packs (Spark/Boost/Power — credits that roll over and don't reset on renewal). Partner/coupon discounts come from `apps/enterprise` `ReferralPartner` codes. Also owns `SponsorshipCampaign` (institutional/college partnerships). (README and old migrations still say Razorpay — that integration was replaced.)
- `apps/reviews` — a single star-rating `Review` per user (`OneToOneField`), prompted periodically on the frontend after interviews complete.
- `apps/careers` — candidate portal: live jobs from ~1,140 company boards (Greenhouse/Lever/Ashby, SmartRecruiters fetched India-only, and Keka/Freshteam/Workday — Workday India-only when the tenant has an India location facet; list in `careers/data/job_boards.json`, grown for Indian companies by `manage.py discover_job_boards` from `careers/data/india_companies.json`; jobs flagged `in_india` and shown India-first; the jobs search box is keyword search, not exact-title (`careers/search.py`: each keyword must match a title/company word prefix or a posting skill, with synonyms/abbreviations like `sde`, `front end`, `sr`, relaxed to all-but-one keyword when nothing matches, closer titles ranked first); postings older than `JOB_MAX_AGE_DAYS` (60) dropped every sweep; a job's experience range and work mode are only what the posting states — NULL/blank otherwise, never a seniority guess — and a narrowed experience filter leaves out jobs that don't state it; each sweep backfills up to `JOB_DESCRIPTION_BACKFILL` missing Greenhouse/SmartRecruiters/Workday descriptions so those fields can be read; swept every 5h by the `job_sweeper` compose service (`manage.py sweep_jobs`), with a request-triggered fallback if it is down — `manage.py refresh_jobs` forces one), candidate profile filled from an uploaded resume, saved jobs + application tracker, ATS resume check, "Match this JD" (tailors a copy of the candidate's saved LaTeX resume to a posting with deterministic rules — never invents experience — and compiles it to PDF with a sandboxed local `pdflatex`; `careers/latex_resume.py`), role-based typed practice per tracked application (`careers/role_practice.py`, zero API cost; see "Free platform + ATS graph" below).
- `apps/enterprise` — B2B side: `Organization`/members, candidate invites, uploaded question banks, scored reports, proctoring events, enterprise payments, and the referral-partner/commission program. Also recruiter talent search (`POST /api/enterprise/talent-search/`, page `/enterprise/talent`): paste a JD, get candidates ranked by `apps/careers/talent.py` (skill-overlap prescreen, then the same `ats_check` candidates see, run on each resume). Every candidate profile is searchable by default (`CandidateProfile.open_to_recruiters`, default on, no candidate-facing switch; staff untick it in Django admin to hide someone who asks to be removed); results include contact details, never mock-interview data. Its opt-in live camera viewer is the only WebSocket (`ws/enterprise/live/<id>/`, Django Channels, in-memory channel layer), which is why the backend runs under **daphne/ASGI**, not plain `runserver`/WSGI, in compose.
- `apps/support` — public, throttled site-help chatbot (`POST /api/support/chat/`) on top of `chat_completion()`.
- `apps/subscriptions/plans.py` is the **single source of truth** for plan tiers (free/pro/premium/max), monthly limits, and top-up packs — both the interviews app (limit checks) and subscriptions app (payments) import from it. Never hardcode plan limits/prices elsewhere.

### Institutional sponsorship campaigns
- `SponsorshipCampaign` (`apps/subscriptions/models.py`) grants every user whose email matches `email_domain` (e.g. `thapar.edu`) a `granted_plan`'s feature set, capped at `interview_limit` interviews per `cycle_days`, while `sponsor_covers_until` is in the future. Created and managed entirely through Django admin — no public signup flow or API.
- A sponsored user's own `subscription_plan`/`interviews_this_month` fields are **never** touched by the campaign — attachment/expiry/rollover lives entirely in the parallel `sponsorship_campaign` / `sponsorship_cycle_start` / `sponsorship_interviews_used` fields on `User`, evaluated lazily in `User.sync_subscription_state()`.
- Because the raw field is left alone, **any code gating a feature/limit by plan tier must call `effective_plan(user)` / `effective_monthly_limit(user)` from `apps/subscriptions/plans.py`, never read `user.subscription_plan` directly** — those two helpers return the campaign's granted plan/limit for sponsored users and fall back to the real field otherwise. (`apps/companies/views.py` was previously missed and shipped this bug — sponsored users saw only free-tier companies/skills — before being fixed to use `effective_plan()`.)
- Admin gotcha: `sponsor_covers_until` has no default and must be set to a real future date when creating a campaign — the Django admin's "Today"/"Now" shortcut links fill in the current moment, which if left as-is makes the campaign expire immediately.

### Free platform + ATS graph
- `settings.PLATFORM_FREE` (default true) makes `effective_plan()` return `max` for every candidate. The only thing sold is "ATS Unlimited", ₹199/month or ₹1,990/year (the `pro` plan, `PaymentOrder.billing`; removes the free 5-jobs/day caps on the ATS check and Match this JD and unlocks drafts to published hiring inboxes; `plan_label()`, `purchasable_plans()`, `has_unlimited_ats()` in `plans.py`). ATS unlimited is deliberately keyed on the *stored* plan, since the effective plan is always Max.
- `apps/careers` (live jobs, ATS resume check, typed practice) runs its multi-step ATS check through `core/graph.py`, a tiny plain-Python graph runner (nodes return partial state, routers decided in code, `on_error` fallbacks, `max_steps`, per-run trace). The ATS graph lives in `apps/careers/graphs.py` (parse → job → keyword score → quota pre-check → optional Jev → rescore → save); `ResumeCheckView` just runs it and maps its state to a Response. Practice scoring is plain keyword scoring (`careers/practice.py`), not a graph; the per-application practice set is assembled from the company bank + skill bank + static `careers/practice_library.py` (no LLM). The optional TypeSafe Jev model (`careers/jev.py`) is used **only** for the ATS check, is off unless `TYPESAFE_API_KEY` is set, and every failure falls back to the deterministic keyword result.

### Recruiter email drafts

- Live jobs collect explicit hiring addresses from raw postings. Hire-inbox discovery checks company-owned pages and robots.txt. Staff manage removal requests under Suppressed hiring emails in Django admin. Jobs from EvaluLabs use the in-product application.
- `can_email_recruiter()` uses the real ATS Unlimited entitlement, including sponsorships. The endpoint uses `ats.ats_check()` locally. Job list and detail return contact availability and kind. The authenticated draft endpoint returns the recipient and email text.
- Set `NEXT_PUBLIC_GMAIL_CLIENT_ID` to a separate OAuth web client with the Gmail API enabled and the frontend's authorized JavaScript origins. The browser keeps the token in memory, downloads the saved resume and calls Gmail to create the draft. Candidates can also open a prefilled Gmail composer and attach the resume themselves.

### The interview loop (core of the product)
1. Starting a practice interview or enterprise invite snapshots approved questions and returns the server-owned opening prompt. Enterprise invites are one verified candidate per interview.
2. The chat endpoint commits each submitted answer and its server-selected reply together. The candidate text is assessment data. Practice interviews (not enterprise) ask the model, before taking the row lock, whether to `clarify`, `follow_up` or go `next` (`ChatView._plan_interviewer_turn`, prompt `build_interviewer_turn_prompt`); the server still owns the question list, advancing and finishing, and caps follow-ups/clarifications per question (`MAX_FOLLOW_UPS`/`MAX_CLARIFICATIONS` in `engine.py`). If the model fails, an obvious clarifying question still doesn't spend a question. Enterprise invites use the same planner with a stricter real-screening persona (`assessment=True`); the private rubric (`ideal_answer`) never goes into that prompt. A voice-mode silence arrives as `(No response)` (`NO_RESPONSE_MESSAGE`): the server answers the first one on a question with a nudge (`MAX_NUDGES`) and moves on after that, with no model call.
3. Finishing an interview queues assessment in PostgreSQL. Background workers claim it, call OpenRouter with private rubric and submitted evidence, validate the result, and save it with the completion state. Validation is per question (one bad question is repaired or, on a recruiter interview's last attempt, estimated, never the whole grade thrown away); long interviews are graded in batches; retries change temperature, then model. A recruiter interview always ends with a result: if AI grading keeps failing it gets a `scoring_provisional` automatic estimate that Retry can replace (see STATE.md "Grading recovery").
- `core/question_sourcing.py` — separate, admin-triggered pipeline (`POST .../generate-questions/`) that uses a web-search-enabled OpenRouter model to source real candidate-reported interview questions, distinct from the interview/feedback prompts above.

### Frontend: Next.js App Router
- `lib/api.ts` — single fetch wrapper for the whole app: JWT bearer injection, auto-refresh on 401 with a queue (prevents concurrent-request races on a stale access token), typed endpoint functions, `ApiError`, and `tokens` (localStorage access/refresh). Add new backend endpoints here rather than calling `fetch` directly from components.
- `context/AuthContext.tsx` — auth state (`user`, `loading`, `login`, `register`, `logout`); user snapshot persisted to `ix_user` in localStorage for instant hydration on reload, cleared on logout.
- `components/ProtectedRoute.tsx` — wraps authenticated pages, redirects to `/login` if unauthenticated.
- Product tours: `context/TourContext.tsx` (mounted in the root layout so a tour survives page changes) runs the step scripts in `lib/tours/candidate.ts` and `lib/tours/enterprise.ts`. Steps point at `data-tour="…"` attributes on the pages (missing targets fall back to a centred card), and steps whose live page is empty for a new user show an animated "Example" scene from `components/tour/demos.tsx`. Progress is stored server-side in `User.tour_state` (`POST /api/auth/tour/`, returned by `/me` and login) and cached in `ix_user`; failed writes retry from `lib/tours/cache.ts`. Replay is via the `?` button in the sidebar footer or a `?tour=candidate|enterprise|page` link. Adding a tour key means adding it to `TOUR_KEYS` in `apps/accounts/serializers.py` too; adding steps to a shipped tour means bumping its `version` and tagging the new steps `since: <version>` so existing users get a "What's new" tour of just those steps.
- **Rule: every user-facing change updates the product tour in the same PR** (see the checklist in `.github/pull_request_template.md`). A new tab, page or feature gets a step, plus a demo scene if a new user would otherwise see an empty page. Changed UI or wording means updating the step text and any demo that shows it. Moving, renaming or removing an element with a `data-tour` attribute means updating the step that targets it, or the tour silently falls back to a centred card. Demos are code, not screenshots: when a real screen changes, edit its scene in `demos.tsx` to match, reusing the app's real labels.
- `hooks/useSearchAndPaginate.ts` — shared client-side search/pagination hook (5 per page, search ignores pagination and shows all matches) used by the companies/skills list pages, the dashboard session history table, and the progress page's per-company breakdown.
- Theming: `globals.css` defines one light palette (`--page`, `--surface`, `--ink`, `--accent`, etc.) applied uniformly to every plan tier, plus the home page's design tokens (`--c-lime`/`--c-sky`/`--c-coral`/`--c-sun`/`--c-mint`/`--c-peach` tones, `--t-*` tints, `--color-night`, `--color-ink`, `--edge`), shared by `landing.css` and the signed-in app. Every page other than the marketing ones is drawn in the home page's language through the "App UI kit" block in `globals.css` (`ui-card`, `btn-*`, `chip`, `tag`, `ui-input`, `segmented`, `ui-eyebrow`, `ui-figure`, `app-canvas`) and the wrappers in `components/ui.tsx` (`HeroPanel`, `StatTile` tones, `Sticker`, `toneFor`): 2px ink outlines, hard offset shadows, pill controls. Use those instead of new inline borders/colours. `data-plan` is still set on `<body>` by `AppShell` for plan-gated logic/labels, but it no longer changes colors — don't reintroduce per-tier color overrides without being asked.

### Cross-cutting notes
- Plan/limit logic must be checked in exactly one place: `apps/subscriptions/plans.py`. If you're adding a feature gated by plan tier, add the check there, not inline — and gate on `effective_plan(user)`/`effective_monthly_limit(user)`, not the raw `user.subscription_plan` field, so sponsored users are covered too.
- `InterviewSession.round` uses `Round`, not `Company`/`Role` directly — company/role names are reached through the FK chain (`round.role.company`).
- `Round.infer_round_type()` is a best-effort classifier used by seed commands only, based on keyword matching in the round title — not run at request time.
- Production hardening (HSTS, secure cookies, SSL redirect) in `config/settings.py` is gated on `DEBUG=False` — don't test prod-only behavior with `DJANGO_DEBUG=True` set.
- Background processes include the interview grading and invite delivery worker and the existing live-jobs sweeper. See [enterprise interview operations](docs/enterprise-interviews.md).
- Redis, when configured, is used twice: DB 0 for RQ, DB 1 for the Django cache behind `core/read_cache.py` (hot catalog reads, versioned invalidation). Without Redis the cache is LocMem.
