# API Documentation

All endpoints below are implemented. Everything except register/login/refresh
requires a JWT access token in the `Authorization: Bearer <token>` header.

## Auth (`/api/auth/`)

| Method | Path | Notes |
|---|---|---|
| POST | `/api/auth/register/` | Creates an unverified account, emails a 6-digit OTP |
| POST | `/api/auth/verify-email/` | Confirms the OTP, returns tokens |
| POST | `/api/auth/resend-otp/` | Sends a new OTP code |
| POST | `/api/auth/login/` | Email + password, returns tokens |
| POST | `/api/auth/google/` | Google Sign-In via ID token, returns tokens |
| GET | `/api/auth/me/` | Current user profile (plan, usage, verification status) |
| POST | `/api/auth/token/refresh/` | Exchanges a refresh token for a new access token |

## Companies & skills (`/api/companies/`)

Skills use the same endpoints with `?kind=skill` — they're stored as
`Company` rows with `kind="skill"` instead of `kind="company"`.

| Method | Path | Notes |
|---|---|---|
| GET | `/api/companies/` | List companies. Add `?kind=skill` for the skills list |
| GET | `/api/companies/<id>/` | Company detail, nested roles → rounds → questions |
| GET | `/api/companies/<id>/roles/` | Roles for a company |
| GET | `/api/companies/<id>/roles/<id>/rounds/` | Rounds for a role |
| GET | `/api/companies/<id>/roles/<id>/rounds/<id>/` | Single round with questions |
| POST | `/api/companies/<id>/roles/<id>/rounds/<id>/generate-questions/` | Admin only. Sources real interview questions from the web via AI |

## Interviews (`/api/interviews/`)

| Method | Path | Notes |
|---|---|---|
| GET | `/api/interviews/` | List the logged-in user's practice sessions |
| GET | `/api/interviews/progress/` | Score history / analytics for the progress page |
| GET | `/api/interviews/<id>/` | Session detail |
| GET | `/api/interviews/<id>/status/` | Poll submission and grading state |
| POST | `/api/interviews/start/` | Start an interview for a round (checks plan/top-up limit) |
| POST | `/api/interviews/<id>/chat/` | Submit an answer or workspace and receive the server-selected next prompt |
| POST | `/api/interviews/<id>/end/` | Submit for grading. Returns 202 while scoring and 200 once complete |
| GET | `/api/interviews/real-reports/` | List the logged-in user's own submitted real-interview reports (any plan) |
| POST | `/api/interviews/real-reports/` | Submit a report of a real interview given elsewhere (paid plans only); optional `session` field, approved reports grant 5 bonus interviews |

Chat accepts `message` and an optional `workspace`. Supply a UUID `turn_id` and an `expected_version` to make delivery retryable across tabs and replicas. The initial version is the transcript length. Successful replies contain `ai_message`, `open_workspace`, `version`, and `finished`. Enterprise candidates receive a submission receipt; employers receive the assessment via their organization invite list.

## Recruiter email in Live jobs

| Method | Path | Behavior |
|---|---|---|
| GET | `/api/careers/jobs/?has_email=1` | Filters to jobs with a published address that can be used. |
| GET | `/api/careers/jobs/<id>/` | Fetches the description if needed and returns updated contact availability. |
| POST | `/api/careers/jobs/<id>/recruiter-email/` | Returns `{to, to_kind, subject, body}` to an ATS Unlimited or sponsored candidate. Limited to 20 requests per user per day. |
| GET | `/api/careers/profile/resume/` | Downloads the candidate's saved resume for the browser to attach. |

Job list and detail include `has_recruiter_email` and `recruiter_email_kind`. Kind is `posting`, `company` or null. The recipient address is available from the paid POST. The request has no payload, and success is private and non-cacheable. Errors include `403 paid_only`, `404 no_contact`, `400 no_resume` and `429` when throttled. The endpoint builds draft text using the local ATS matcher. The candidate's browser talks directly to Gmail to save the draft.

## Subscriptions & payments (`/api/subscriptions/`)

| Method | Path | Notes |
|---|---|---|
| POST | `/api/subscriptions/create-order/` | Creates a PayU transaction for a plan (pro/premium/max); returns hosted-checkout form fields |
| POST | `/api/subscriptions/topup/create-order/` | Creates a PayU transaction for an interview top-up pack |
| POST | `/api/subscriptions/payu/success/` | PayU success callback (surl) — verifies hash and upgrades plan / credits |
| POST | `/api/subscriptions/payu/failure/` | PayU failure callback (furl) |

Payment endpoints need real `PAYU_MERCHANT_KEY` / `PAYU_MERCHANT_SALT` values
in `.env`, plus a reachable `BACKEND_URL` for PayU callbacks, to complete a
purchase end-to-end. Without them create-order returns 503 or callbacks fail,
which is expected in local dev without a tunnel.

## Enterprise & partner referrals (`/api/enterprise/`)

| Method | Path | Notes |
|---|---|---|
| POST | `/api/enterprise/leads/` | Public enterprise interest form. Valid partner `referral_code` auto-converts the lead into an Organization, attributes the partner, and creates a pending commission |
| POST | `/api/enterprise/referrals/capture/` | Validates a partner referral code from `?ref=` |
| POST | `/api/enterprise/partner/register/` | Authenticated self-serve partner enrollment (unique code + 20% rate) |
| GET | `/api/enterprise/partner/dashboard/` | Partner summary; lazily marks pending commissions older than 7 days as paid |
| GET | `/api/enterprise/dashboard/` | Org admin dashboard (requires OrganizationMember) |
| GET/POST | `/api/enterprise/invites/` | List/create candidate invites for the org |
| POST | `/api/enterprise/invites/<token>/start/` | Start or resume an assessment as the verified invited candidate |
| POST | `/api/enterprise/invites/bulk/` | Create up to 2,000 invitations and queue their email delivery |
| POST | `/api/enterprise/invites/<id>/retry-assessment/` | Requeue a failed assessment as a member of the hiring organization |

