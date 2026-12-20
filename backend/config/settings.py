"""
Django settings for the AI Interview Simulator backend.
Phase 0: minimal boot — Postgres wired up, REST framework installed.
Apps under apps/ are registered now (empty) so later phases can drop in
models/serializers/views without touching settings again.
"""

import os
import sys
from datetime import timedelta
from pathlib import Path

from dotenv import load_dotenv

load_dotenv()

BASE_DIR = Path(__file__).resolve().parent.parent

SECRET_KEY = os.environ.get("DJANGO_SECRET_KEY", "dev-insecure-key-change-me")

# Fail-safe default: if DJANGO_DEBUG is missing entirely (e.g. a prod deploy
# with an incomplete .env), we come up in the SAFE state (DEBUG=False)
# rather than the leaky one. Local dev sets DJANGO_DEBUG=True explicitly via
# .env.example, so this doesn't change the local dev experience.
DEBUG = os.environ.get("DJANGO_DEBUG", "False") == "True"

if not DEBUG and SECRET_KEY == "dev-insecure-key-change-me":
    raise RuntimeError(
        "DJANGO_SECRET_KEY must be set to a real secret when DJANGO_DEBUG=False. "
        "Refusing to start with the default dev key in what looks like production."
    )

ALLOWED_HOSTS = os.environ.get(
    "DJANGO_ALLOWED_HOSTS", "localhost,127.0.0.1,backend"
).split(",")

INSTALLED_APPS = [
    "django.contrib.admin",
    "django.contrib.auth",
    "django.contrib.contenttypes",
    "django.contrib.sessions",
    "django.contrib.messages",
    "django.contrib.staticfiles",
    # third-party
    "rest_framework",
    "rest_framework_simplejwt",
    "corsheaders",
    # local apps (Section 3 of spec — empty until their respective phases)
    "apps.accounts",
    "apps.companies",
    "apps.interviews",
    "apps.careers",
    "apps.subscriptions",
    "apps.reviews",
    "apps.enterprise",
    "apps.support",
    "channels",
    "django_rq",
]

# Daphne's AppConfig imports the whole Twisted server. Only the web process
# needs it. Keep it first for runserver so ASGI and WebSockets still work.
if len(sys.argv) < 2 or sys.argv[1] not in {"run_interview_workers", "sweep_jobs", "refresh_jobs"}:
    INSTALLED_APPS.insert(0, "daphne")

MIDDLEWARE = [
    "django.middleware.security.SecurityMiddleware",
    "whitenoise.middleware.WhiteNoiseMiddleware",
    "corsheaders.middleware.CorsMiddleware",
    "django.contrib.sessions.middleware.SessionMiddleware",
    "django.middleware.common.CommonMiddleware",
    "django.middleware.csrf.CsrfViewMiddleware",
    "django.contrib.auth.middleware.AuthenticationMiddleware",
    "django.contrib.messages.middleware.MessageMiddleware",
    "django.middleware.clickjacking.XFrameOptionsMiddleware",
]

ROOT_URLCONF = "config.urls"

TEMPLATES = [
    {
        "BACKEND": "django.template.backends.django.DjangoTemplates",
        "DIRS": [],
        "APP_DIRS": True,
        "OPTIONS": {
            "context_processors": [
                "django.template.context_processors.debug",
                "django.template.context_processors.request",
                "django.contrib.auth.context_processors.auth",
                "django.contrib.messages.context_processors.messages",
            ],
        },
    },
]

WSGI_APPLICATION = "config.wsgi.application"
ASGI_APPLICATION = "config.asgi.application"

# Bound concurrent Django requests per ASGI process. Waiting callers do not
# hold a Django thread or database connection.
API_MAX_IN_FLIGHT = max(1, int(os.environ.get("API_MAX_IN_FLIGHT", "24")))
API_QUEUE_TIMEOUT_SECONDS = float(os.environ.get("API_QUEUE_TIMEOUT_SECONDS", "10"))

DATABASES = {
    "default": {
        "ENGINE": "django.db.backends.postgresql",
        "NAME": os.environ.get("POSTGRES_DB", "aiis"),
        "USER": os.environ.get("POSTGRES_USER", "aiis_user"),
        "PASSWORD": os.environ.get("POSTGRES_PASSWORD", "aiis_pass"),
        "HOST": os.environ.get("POSTGRES_HOST", "db"),
        "PORT": os.environ.get("POSTGRES_PORT", "5432"),
        # Under ASGI, use an external transaction pooler for connection reuse.
        # Reuse poller connections between ticks without changing ASGI's default.
        "CONN_MAX_AGE": int(os.environ.get(
            "DJANGO_CONN_MAX_AGE", "60" if sys.argv[1:2] == ["run_interview_workers"] else "0"
        )),
        "CONN_HEALTH_CHECKS": True,
    }
}

AUTH_PASSWORD_VALIDATORS = [
    {"NAME": "django.contrib.auth.password_validation.UserAttributeSimilarityValidator"},
    {"NAME": "django.contrib.auth.password_validation.MinimumLengthValidator"},
    {"NAME": "django.contrib.auth.password_validation.CommonPasswordValidator"},
    {"NAME": "django.contrib.auth.password_validation.NumericPasswordValidator"},
]

LANGUAGE_CODE = "en-us"
TIME_ZONE = "Asia/Kolkata"
USE_I18N = True
USE_TZ = True

STATIC_URL = "static/"
STATIC_ROOT = BASE_DIR / "staticfiles"
# gunicorn (unlike `runserver`) never serves static files itself, so
# WhiteNoise serves them straight out of app static dirs — no separate
# nginx/collectstatic step needed for a single-container deploy like this one.
STORAGES = {
    "default": {"BACKEND": "django.core.files.storage.FileSystemStorage"},
    "staticfiles": {"BACKEND": "whitenoise.storage.CompressedStaticFilesStorage"},
}
WHITENOISE_USE_FINDERS = True

# Local-disk fallback for MEDIA (used by apps.enterprise.ProctoringEvent.clip)
# so uploads work out of the box in dev. Not durable/scalable across
# containers — set AWS_STORAGE_BUCKET_NAME below for anything beyond local
# dev, since this single-container deploy has no shared volume.
MEDIA_URL = "media/"
MEDIA_ROOT = BASE_DIR / "media"

# --- Object storage for proctoring clips (apps.enterprise) ---
# Only flagged moments are ever uploaded here (see ProctoringEvent docstring),
# never full-session recordings, to keep stored biometric data minimal.
# Unset in dev by default; switches STORAGES["default"] to S3 once configured.
AWS_STORAGE_BUCKET_NAME = os.environ.get("AWS_STORAGE_BUCKET_NAME", "")
if AWS_STORAGE_BUCKET_NAME:
    STORAGES["default"] = {"BACKEND": "storages.backends.s3.S3Storage"}
    AWS_S3_REGION_NAME = os.environ.get("AWS_S3_REGION_NAME", "")
    AWS_S3_ENDPOINT_URL = os.environ.get("AWS_S3_ENDPOINT_URL", "")  # for S3-compatible providers
    AWS_ACCESS_KEY_ID = os.environ.get("AWS_ACCESS_KEY_ID", "")
    AWS_SECRET_ACCESS_KEY = os.environ.get("AWS_SECRET_ACCESS_KEY", "")
    AWS_DEFAULT_ACL = None
    AWS_QUERYSTRING_AUTH = True  # signed URLs — clips contain candidate video, never public

DEFAULT_AUTO_FIELD = "django.db.models.BigAutoField"

# CRITICAL: must be set before the first migration ever runs
AUTH_USER_MODEL = "accounts.User"

# --- DRF / JWT (auth endpoints land in Phase 2 — config wired now) ---
# Number of trusted reverse proxies in front of the app. Unset, DRF keys
# anonymous throttles on the whole client-supplied X-Forwarded-For header,
# which a client can vary to dodge every rate limit. Set DRF_NUM_PROXIES=1
# on a host with a single edge proxy (Railway), 2 behind an extra CDN.
_NUM_PROXIES = os.environ.get("DRF_NUM_PROXIES", "").strip()

REST_FRAMEWORK = {
    "NUM_PROXIES": int(_NUM_PROXIES) if _NUM_PROXIES.isdigit() else None,
    "DEFAULT_AUTHENTICATION_CLASSES": (
        "apps.accounts.authentication.SessionAwareJWTAuthentication",
    ),
    "DEFAULT_THROTTLE_CLASSES": (
        "rest_framework.throttling.AnonRateThrottle",
        "rest_framework.throttling.UserRateThrottle",
    ),
    "DEFAULT_THROTTLE_RATES": {
        # Global fallbacks for any endpoint that doesn't set its own scope.
        "anon": "60/min",
        "user": "120/min",
        "careers_ats": "30/min",
        "careers_practice": "30/min",
        "careers_profile_resume": "10/hour",
        "careers_profile_latex": "20/hour",
        "careers_recruiter_email": "20/day",
        "careers_tailor": "30/hour",
        "careers_tailor_pdf": "60/hour",
        # Recruiter JD -> candidate search (apps.enterprise TalentSearchView).
        "enterprise_talent_search": "60/hour",
        # Recruiter shortlist CSV download (apps.enterprise OrgShortlistExportView).
        "enterprise_export": "30/hour",
        # Candidate applying to an organization's job opening.
        "opening_apply": "20/hour",
        # Tighter scope applied explicitly to auth endpoints (register,
        # verify-OTP, resend-OTP, login, google-auth) to block brute-force /
        # credential-stuffing / OTP-spam attacks.
        "auth": "10/min",
        # Public site help chatbot (LLM-backed).
        "support_chat": "30/min",
    },
}

# A blank JWT_SECRET, or the public placeholder from .env.example, would let
# anyone forge tokens — sign with SECRET_KEY instead (already checked above).
_JWT_SIGNING_KEY = os.environ.get("JWT_SECRET") or SECRET_KEY
if not DEBUG and _JWT_SIGNING_KEY == "dev-insecure-jwt-key-change-me":
    _JWT_SIGNING_KEY = SECRET_KEY

SIMPLE_JWT = {
    "ACCESS_TOKEN_LIFETIME": timedelta(minutes=60),
    "REFRESH_TOKEN_LIFETIME": timedelta(days=7),
    "SIGNING_KEY": _JWT_SIGNING_KEY,
}

# --- CORS (frontend runs on :3000 in dev) ---
# Comma-separated list via env for prod (e.g. https://evalulabs.dev). Falls
# back to the local dev origins so nothing breaks for local `docker compose
# up`. Uses `or` rather than .get()'s default arg because Docker Compose's
# env_file loading sets an unfilled var as an actual empty string rather
# than leaving it unset — same gotcha documented for JWT_SECRET below.
CORS_ALLOWED_ORIGINS = (
    os.environ.get("CORS_ALLOWED_ORIGINS") or "http://localhost:3000,http://127.0.0.1:3000"
).split(",")
# Lets the frontend read download filenames (e.g. tailored resume PDFs).
CORS_EXPOSE_HEADERS = ["Content-Disposition"]

# Needed for POST/PUT/etc. from the frontend origin to pass Django's CSRF
# checks in production (session/admin auth). Defaults to the CORS origins
# since in this app they're always the same frontend domain(s).
CSRF_TRUSTED_ORIGINS = (
    os.environ.get("CSRF_TRUSTED_ORIGINS") or ",".join(CORS_ALLOWED_ORIGINS)
).split(",")

# --- Production-only hardening ---
# Gated on DEBUG so local dev (plain http://localhost) keeps working, while
# a real deploy (DEBUG=False) gets HTTPS enforcement, secure cookies, and
# HSTS out of the box instead of relying on someone remembering to add them.
if not DEBUG:
    SECURE_SSL_REDIRECT = (os.environ.get("DJANGO_SECURE_SSL_REDIRECT") or "True") == "True"
    SESSION_COOKIE_SECURE = True
    CSRF_COOKIE_SECURE = True
    SECURE_HSTS_SECONDS = 60 * 60 * 24 * 365  # 1 year
    SECURE_HSTS_INCLUDE_SUBDOMAINS = True
    SECURE_HSTS_PRELOAD = True
    SECURE_CONTENT_TYPE_NOSNIFF = True
    # Set when running behind a proxy/load balancer that terminates TLS
    # (Render, Railway, nginx, etc.) so Django knows the original request
    # was HTTPS even though it reaches this process over plain HTTP.
    SECURE_PROXY_SSL_HEADER = ("HTTP_X_FORWARDED_PROTO", "https")

# --- Logging ---
# App loggers (interview grading, job sweeps…) go to stderr with a time and
# level. Without a root handler, `manage.py run_interview_workers` printed
# bare messages through Python's last-resort handler.
LOGGING = {
    "version": 1,
    "disable_existing_loggers": False,
    "formatters": {"plain": {"format": "%(asctime)s %(levelname)-8s %(name)s %(message)s"}},
    "handlers": {"stderr": {"class": "logging.StreamHandler", "formatter": "plain"}},
    "root": {"handlers": ["stderr"], "level": os.environ.get("LOG_LEVEL", "INFO")},
}

# --- OpenRouter (used starting Phase 4) ---
OPENROUTER_API_KEY = os.environ.get("OPENROUTER_API_KEY", "")

# --- Free candidate portal ---
# Every candidate gets the Max tier (features and monthly interview limit).
PLATFORM_FREE = os.environ.get("PLATFORM_FREE", "true").lower() in ("1", "true", "yes")
# Optional TypeSafe Jev second opinion on ATS checks (off when key is empty).
TYPESAFE_API_KEY = os.environ.get("TYPESAFE_API_KEY", "")
TYPESAFE_MODEL = os.environ.get("TYPESAFE_MODEL", "jev-latest")
# Live-jobs feed refresh interval, run by the job_sweeper service
# (manage.py sweep_jobs); requests fall back to triggering it lazily.
JOB_REFRESH_HOURS = int(os.environ.get("JOB_REFRESH_HOURS", "5"))
# Jobs posted longer ago than this are skipped at ingest and deleted every sweep.
JOB_MAX_AGE_DAYS = int(os.environ.get("JOB_MAX_AGE_DAYS", "60"))
# Parallel HTTP fetches per sweep over the ~1000 company boards (apps.careers.feeds).
JOB_FETCH_CONCURRENCY = int(os.environ.get("JOB_FETCH_CONCURRENCY", "4"))
# Greenhouse/SmartRecruiters/Workday list payloads have no description; each sweep
# fetches up to this many missing ones (newest first) so experience and work mode
# come from the posting. 0 = only fetch when a candidate opens the job.
JOB_DESCRIPTION_BACKFILL = int(os.environ.get("JOB_DESCRIPTION_BACKFILL", "1500"))
# Run the sweep inline in the request that finds the feed stale (tests);
# otherwise it runs on a background thread.
JOB_REFRESH_SYNC = os.environ.get("JOB_REFRESH_SYNC", "").lower() in ("1", "true", "yes")
# Set on the web process when the job_sweeper service runs, so requests stop
# sweeping inside the web server and only cover for a sweeper that's down.
JOB_SWEEPER_EXTERNAL = os.environ.get("JOB_SWEEPER_EXTERNAL", "").lower() in ("1", "true", "yes")

# --- PayU (subscriptions) ---
PAYU_MERCHANT_KEY = os.environ.get("PAYU_MERCHANT_KEY", "")
PAYU_MERCHANT_SALT = os.environ.get("PAYU_MERCHANT_SALT", "")
PAYU_ENV = os.environ.get("PAYU_ENV", "test").lower()
if PAYU_ENV == "production":
    PAYU_PAYMENT_URL = "https://secure.payu.in/_payment"
    PAYU_POSTSERVICE_URL = "https://info.payu.in"
else:
    PAYU_PAYMENT_URL = "https://test.payu.in/_payment"
    PAYU_POSTSERVICE_URL = "https://test.payu.in"

# Public backend URL for PayU surl/furl callbacks (must be reachable by PayU).
BACKEND_URL = os.environ.get("BACKEND_URL", "http://localhost:8000")

# --- Transactional email ---
# Defaults to printing emails to the console so OTPs are visible in
# `docker compose logs -f backend` during local dev with zero setup.
#
# Railway Hobby requires an HTTPS email provider. SMTP remains available
# for deployments that allow outbound SMTP.
EMAIL_TIMEOUT = int(os.environ.get("EMAIL_TIMEOUT", "10"))
BREVO_API_KEY = os.environ.get("BREVO_API_KEY", "").strip()
RESEND_API_KEY = os.environ.get("RESEND_API_KEY", "")

if BREVO_API_KEY:
    EMAIL_BACKEND = "core.brevo_email_backend.BrevoEmailBackend"
elif RESEND_API_KEY:
    EMAIL_BACKEND = "core.resend_email_backend.ResendEmailBackend"
elif os.environ.get("EMAIL_HOST"):
    EMAIL_BACKEND = "django.core.mail.backends.smtp.EmailBackend"
    EMAIL_HOST = os.environ.get("EMAIL_HOST")
    EMAIL_PORT = int(os.environ.get("EMAIL_PORT", "587"))
    EMAIL_USE_TLS = os.environ.get("EMAIL_USE_TLS", "True") == "True"
    EMAIL_HOST_USER = os.environ.get("EMAIL_HOST_USER", "")
    EMAIL_HOST_PASSWORD = os.environ.get("EMAIL_HOST_PASSWORD", "")
    # Without this, a stalled SMTP handshake blocks the request thread
    # indefinitely (smtplib's default socket timeout is None) — e.g. an
    # invite-creation request that hangs forever on send_mail with no
    # error surfaced to the frontend.
else:
    EMAIL_BACKEND = "django.core.mail.backends.console.EmailBackend"

DEFAULT_FROM_EMAIL = os.environ.get("DEFAULT_FROM_EMAIL", "EvaluLabs <no-reply@evalulabs.local>")

# Base URL of the deployed frontend, used to build links inside outgoing
# emails (e.g. org candidate invites). Falls back to the first CORS origin
# so local dev keeps working with zero setup.
FRONTEND_URL = os.environ.get("FRONTEND_URL") or CORS_ALLOWED_ORIGINS[0]

# Organizations' job openings (apps/enterprise/openings.py): a live posting
# archives itself after OPENING_MAX_LIVE_DAYS; an archived one is deleted with
# its applications and resume copies after OPENING_ARCHIVE_PURGE_DAYS; a draft
# untouched for OPENING_DRAFT_MAX_DAYS is deleted.
OPENING_MAX_LIVE_DAYS = int(os.environ.get("OPENING_MAX_LIVE_DAYS", "60"))
OPENING_ARCHIVE_PURGE_DAYS = int(os.environ.get("OPENING_ARCHIVE_PURGE_DAYS", "15"))
OPENING_DRAFT_MAX_DAYS = int(os.environ.get("OPENING_DRAFT_MAX_DAYS", "90"))

# --- Google Sign-In ---
# The OAuth "Web application" client ID from Google Cloud Console. The
# frontend uses this same ID to render the Google button; the backend uses
# it to verify that ID tokens were actually issued for this app.
GOOGLE_CLIENT_ID = os.environ.get("GOOGLE_CLIENT_ID", "")

# Redis is used for cache and cross-replica WebRTC signaling. Interview
# grading is persisted in PostgreSQL and drained by run_interview_workers.
REDIS_URL = os.environ.get("REDIS_URL", "")
REDIS_HOST = os.environ.get("REDIS_HOST", "")
REDIS_PORT = int(os.environ.get("REDIS_PORT", "6379"))
if not REDIS_URL and REDIS_HOST:
    REDIS_URL = f"redis://{REDIS_HOST}:{REDIS_PORT}/0"

REDIS_CHANNEL_URL = os.environ.get("REDIS_CHANNEL_URL") or REDIS_URL
CHANNEL_LAYERS = {
    "default": (
        {
            "BACKEND": "channels_redis.core.RedisChannelLayer",
            "CONFIG": {"hosts": [REDIS_CHANNEL_URL], "prefix": "evalulabs_signaling"},
        }
        if REDIS_CHANNEL_URL
        else {"BACKEND": "channels.layers.InMemoryChannelLayer"}
    )
}

# Keep the legacy RQ queue available while previously queued jobs drain.
RQ_QUEUES = {
    "default": {
        "URL": REDIS_URL or "redis://127.0.0.1:6379/0",
        "DEFAULT_TIMEOUT": 600,
    }
}

# --- Django cache (issue #61 — hot read paths) ---
# Uses Redis DB 1 when REDIS_* is set (RQ worker uses DB 0). Override with
# REDIS_CACHE_URL for a dedicated cache instance. LocMem when Redis is unset.
REDIS_CACHE_URL = os.environ.get("REDIS_CACHE_URL", "")
if not REDIS_CACHE_URL and REDIS_URL:
    from urllib.parse import urlsplit, urlunsplit

    _redis_parts = urlsplit(REDIS_URL)
    _redis_query = "&".join(
        item for item in _redis_parts.query.split("&") if item and not item.startswith("db=")
    )
    REDIS_CACHE_URL = urlunsplit(_redis_parts._replace(path="/1", query=_redis_query))

if REDIS_CACHE_URL:
    CACHES = {
        "default": {
            "BACKEND": "django.core.cache.backends.redis.RedisCache",
            "LOCATION": REDIS_CACHE_URL,
            "OPTIONS": {"socket_connect_timeout": 1, "socket_timeout": 1},
        }
    }
else:
    CACHES = {
        "default": {
            "BACKEND": "django.core.cache.backends.locmem.LocMemCache",
            "LOCATION": "evalulabs-read-cache",
        }
    }

CACHE_COMPANY_LIST_TTL = int(os.environ.get("CACHE_COMPANY_LIST_TTL", "300"))
CACHE_ENTERPRISE_DASHBOARD_TTL = int(os.environ.get("CACHE_ENTERPRISE_DASHBOARD_TTL", "30"))
CACHE_PRODUCT_ANALYTICS_TTL = int(os.environ.get("CACHE_PRODUCT_ANALYTICS_TTL", "60"))

# --- PostHog (optional product analytics) ---
# Project API key is used for server capture + matches NEXT_PUBLIC_POSTHOG_KEY on the frontend.
POSTHOG_HOST = os.environ.get("POSTHOG_HOST", "https://us.i.posthog.com").rstrip("/")
POSTHOG_PROJECT_API_KEY = os.environ.get("POSTHOG_PROJECT_API_KEY", "")
POSTHOG_PERSONAL_API_KEY = os.environ.get("POSTHOG_PERSONAL_API_KEY", "")
POSTHOG_PROJECT_ID = os.environ.get("POSTHOG_PROJECT_ID", "")
