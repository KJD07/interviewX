"""
Job openings an organization posts on EvaluLabs: validation, the /jobs
mirror, applicant views and retention.

Privacy: a recruiter never receives an applicant's email or phone from any
of these helpers (`applicant_card` / `applicant_detail` drop them). Inviting
an applicant to an interview reads the account email on the server.

Retention (`run_retention`, from the job_sweeper loop and, at most hourly,
from the recruiter's openings list):
- live for OPENING_MAX_LIVE_DAYS        -> archived (starts the purge clock)
- archived for OPENING_ARCHIVE_PURGE_DAYS -> deleted with its applications
  (profile copy, answers and redacted resume text; no files are stored)
- draft untouched for OPENING_DRAFT_MAX_DAYS -> deleted
"""

from __future__ import annotations

import logging
import re
import unicodedata
from datetime import timedelta

from django.conf import settings
from django.core.cache import cache
from django.db import transaction
from django.utils import timezone

from apps.careers import ats, feeds
from apps.careers.models import Job

from .models import JobOpening, JobOpeningApplication

logger = logging.getLogger(__name__)

MIRROR_SOURCE = "evalulabs"
MAX_QUESTIONS = 15
MAX_OPTIONS = 12
QUESTION_TYPES = ("short", "long", "yes_no", "choice", "number")
ANSWER_LIMITS = {"short": 300, "long": 4000}
PROFILE_FIELDS = (
    "full_name", "headline", "email", "phone", "location", "summary", "total_experience_years",
    "skills", "experience", "education", "linkedin_url", "github_url", "portfolio_url",
)
# Never sent to a recruiter while the candidate is only an applicant.
PRIVATE_FIELDS = ("email", "phone")
RETENTION_LOCK_KEY = "enterprise:openings:retention"
_EMAIL_RE = re.compile(r"[\w.+-]+@[\w-]+(?:\.[\w-]+)+")
# Digit groups joined by single spaces, dashes, dots or parentheses; counted
# as a phone number only with 10–15 digits, so years ("2019-2023") stay.
_PHONE_RE = re.compile(r"(?<![\w+])(?:\+\d{1,3}[ .-]?)?\(?\d{2,5}\)?(?:[ .-]?\d{2,5}){1,4}(?!\w)")


def _phone(match: re.Match) -> str:
    digits = sum(ch.isdigit() for ch in match.group())
    return "[phone hidden]" if 10 <= digits <= 15 else match.group()


def redact_contacts(text: str) -> str:
    """Hide emails and phone numbers in resume text shown to a recruiter."""
    return _PHONE_RE.sub(_phone, _EMAIL_RE.sub("[email hidden]", text or ""))



def purge_days() -> int:
    return getattr(settings, "OPENING_ARCHIVE_PURGE_DAYS", 15)


def max_live_days() -> int:
    return getattr(settings, "OPENING_MAX_LIVE_DAYS", 60)


def draft_max_days() -> int:
    return getattr(settings, "OPENING_DRAFT_MAX_DAYS", 90)


# ---------------------------------------------------------------- questions

def clean_questions(raw) -> list[dict]:
    """Validate the recruiter's question builder output. Raises ValueError."""
    if raw in (None, ""):
        return []
    if not isinstance(raw, list):
        raise ValueError("Questions must be a list.")
    if len(raw) > MAX_QUESTIONS:
        raise ValueError(f"Add at most {MAX_QUESTIONS} questions.")
    cleaned, seen = [], set()
    for n, q in enumerate(raw, start=1):
        if not isinstance(q, dict):
            raise ValueError(f"Question {n} is not valid.")
        qtype = q.get("type")
        label = str(q.get("label") or "").strip()[:300]
        if qtype not in QUESTION_TYPES:
            raise ValueError(f"Question {n}: choose a question type.")
        if not label:
            raise ValueError(f"Question {n}: write the question.")
        qid = str(q.get("id") or "").strip()[:40] or f"q{n}"
        while qid in seen:
            qid += "x"
        seen.add(qid)
        item = {"id": qid, "type": qtype, "label": label, "required": bool(q.get("required"))}
        if qtype == "choice":
            options = list(dict.fromkeys(str(o).strip()[:120] for o in q.get("options") or [] if str(o).strip()))
            if len(options) < 2:
                raise ValueError(f"Question {n}: a single-choice question needs at least 2 options.")
            item["options"] = options[:MAX_OPTIONS]
        cleaned.append(item)
    return cleaned


def clean_answers(questions: list[dict], raw) -> dict:
    """Validate a candidate's answers against the posting's questions. Raises ValueError."""
    raw = raw if isinstance(raw, dict) else {}
    answers = {}
    for q in questions:
        value = raw.get(q["id"])
        empty = value is None or (isinstance(value, str) and not value.strip())
        if empty:
            if q.get("required"):
                raise ValueError(f"Answer: {q['label']}")
            continue
        qtype = q["type"]
        if qtype in ANSWER_LIMITS:
            answers[q["id"]] = str(value).strip()[:ANSWER_LIMITS[qtype]]
        elif qtype == "yes_no":
            if value not in (True, False, "yes", "no"):
                raise ValueError(f"Answer yes or no: {q['label']}")
            answers[q["id"]] = "yes" if value in (True, "yes") else "no"
        elif qtype == "choice":
            if value not in q.get("options", []):
                raise ValueError(f"Pick one of the options: {q['label']}")
            answers[q["id"]] = value
        elif qtype == "number":
            try:
                number = float(value)
            except (TypeError, ValueError):
                raise ValueError(f"Enter a number: {q['label']}") from None
            if not (-1e9 < number < 1e9):
                raise ValueError(f"Enter a number: {q['label']}")
            answers[q["id"]] = int(number) if number.is_integer() else number
    return answers


def can_go_live(opening: JobOpening) -> str:
    """'' when publishable, else what's missing."""
    missing = [name for name, value in (("a title", opening.title), ("a location", opening.location),
                                        ("a description", opening.description)) if not (value or "").strip()]
    return f"Add {', '.join(missing)} before going live." if missing else ""


def opening_slug(opening: JobOpening) -> str:
    """Words for the public page's URL: "senior-backend-engineer-at-acme".

    The page lives at /openings/<id>/<words>; only the id is looked up.
    Keep in step with `openingSlug` in frontend/src/lib/openings.ts.
    """
    text = unicodedata.normalize("NFKD", f"{opening.title} at {opening.organization.name}")
    text = "".join(c for c in text if not unicodedata.combining(c)).lower()
    return re.sub(r"[^a-z0-9]+", "-", text).strip("-")[:80].rstrip("-")


def public_url(opening: JobOpening) -> str:
    words = opening_slug(opening)
    path = f"/openings/{opening.pk}/{words}" if words else f"/openings/{opening.pk}"
    return f"{settings.FRONTEND_URL.rstrip('/')}{path}"


# ------------------------------------------------------------------- mirror

def sync_mirror(opening: JobOpening) -> None:
    """Keep the posting's careers.Job row in step: present only while live."""
    if opening.status != JobOpening.Status.LIVE:
        Job.objects.filter(source=MIRROR_SOURCE, external_id=str(opening.pk)).delete()
        return
    work_mode = opening.work_mode or feeds.infer_work_mode("", opening.location, opening.description)
    level = feeds.infer_level(opening.title, opening.description)
    Job.objects.update_or_create(
        source=MIRROR_SOURCE, external_id=str(opening.pk),
        defaults={
            "board": None,
            "title": opening.title[:300],
            "company": opening.organization.name[:200],
            "location": opening.location[:200],
            "url": public_url(opening),
            "description": opening.description,
            "tags": [],
            "skills": list(dict.fromkeys([*(opening.skills or []),
                                          *feeds.job_skills(opening.title, [], opening.description)]))[:40],
            "work_mode": work_mode,
            "level": level,
            "exp_min": opening.exp_min,
            "exp_max": opening.exp_max,
            "in_india": feeds.is_india_job(opening.location, work_mode),
            "posted_at": opening.published_at or timezone.now(),
        },
    )


def set_status(opening: JobOpening, new_status: str) -> None:
    now = timezone.now()
    if new_status == JobOpening.Status.LIVE:
        opening.published_at = now  # (re)starts the auto-archive clock
        opening.archived_at = None
    elif new_status == JobOpening.Status.ARCHIVED:
        opening.archived_at = now
    else:
        opening.archived_at = None
    opening.status = new_status
    with transaction.atomic():
        opening.save(update_fields=["status", "published_at", "archived_at", "updated_at"])
        sync_mirror(opening)


# --------------------------------------------------------------- retention

def run_retention(now=None) -> dict:
    now = now or timezone.now()
    stale_live = list(JobOpening.objects.filter(
        status=JobOpening.Status.LIVE, published_at__lt=now - timedelta(days=max_live_days()),
    ).values_list("pk", flat=True))
    if stale_live:
        with transaction.atomic():
            JobOpening.objects.filter(pk__in=stale_live).update(
                status=JobOpening.Status.ARCHIVED, archived_at=now, updated_at=now)
            Job.objects.filter(source=MIRROR_SOURCE, external_id__in=[str(pk) for pk in stale_live]).delete()

    expired = JobOpening.objects.filter(
        status=JobOpening.Status.ARCHIVED, archived_at__lt=now - timedelta(days=purge_days()))
    expired_ids = [str(pk) for pk in expired.values_list("pk", flat=True)]
    purged = 0
    if expired_ids:
        with transaction.atomic():
            Job.objects.filter(source=MIRROR_SOURCE, external_id__in=expired_ids).delete()
            # Applications (with their redacted resume text) cascade.
            purged = JobOpening.objects.filter(pk__in=[int(i) for i in expired_ids]).delete()[1].get(
                "enterprise.JobOpening", 0)

    drafts = JobOpening.objects.filter(
        status=JobOpening.Status.DRAFT, updated_at__lt=now - timedelta(days=draft_max_days())).delete()[1]
    result = {"archived": len(stale_live), "purged": purged, "drafts_deleted": drafts.get("enterprise.JobOpening", 0)}
    if any(result.values()):
        logger.info("Job opening retention: %s", result)
    return result


def run_retention_if_due() -> None:
    """Fallback for when the job_sweeper service is down: at most hourly."""
    if cache.add(RETENTION_LOCK_KEY, 1, timeout=3600):
        try:
            run_retention()
        except Exception:
            logger.exception("job opening retention failed")


def live_until(opening: JobOpening):
    """When a live posting archives itself (published + OPENING_MAX_LIVE_DAYS); None otherwise."""
    if opening.status != JobOpening.Status.LIVE or not opening.published_at:
        return None
    return opening.published_at + timedelta(days=max_live_days())


def days_left(opening: JobOpening, now=None) -> int | None:
    """Days until the next retention step: auto-archive (live) or deletion (archived)."""
    now = now or timezone.now()
    if opening.status == JobOpening.Status.ARCHIVED and opening.archived_at:
        end = opening.archived_at + timedelta(days=purge_days())
    elif opening.status == JobOpening.Status.LIVE and opening.published_at:
        end = opening.published_at + timedelta(days=max_live_days())
    else:
        return None
    return max(0, (end - now).days)


# ------------------------------------------------------------ applications

def profile_snapshot(profile, user, edits: dict) -> dict:
    """The candidate's profile at apply time, with this application's edits."""
    snap = {}
    for field in PROFILE_FIELDS:
        value = getattr(profile, field, None) if profile else None
        if field == "total_experience_years" and value is not None:
            value = float(value)
        snap[field] = value if value is not None else ("" if field not in ("skills", "experience", "education") else [])
    for field in ("full_name", "headline", "phone", "location", "linkedin_url", "github_url", "portfolio_url"):
        if field in edits:
            snap[field] = str(edits[field] or "").strip()[:300]
    if "total_experience_years" in edits:
        try:
            years = float(edits["total_experience_years"])
            snap["total_experience_years"] = years if 0 <= years <= 60 else snap["total_experience_years"]
        except (TypeError, ValueError):
            pass
    if "skills" in edits and isinstance(edits["skills"], list):
        snap["skills"] = [str(s).strip()[:60] for s in edits["skills"] if str(s).strip()][:60]
    snap["email"] = user.email  # the account email: what an interview invite will use
    if not snap["full_name"]:
        snap["full_name"] = user.get_full_name() or user.email.split("@")[0]
    return snap


def score_application(opening: JobOpening, resume_text: str, skills) -> tuple[int | None, list[str]]:
    result = ats.ats_check(resume_text, opening.title, opening.description,
                           job_tags=opening.skills or [], extra_have={str(s).lower() for s in skills or []})
    return result.get("ats_score"), list(result.get("matched_keywords") or [])[:20]


def applicant_card(app: JobOpeningApplication) -> dict:
    p = app.profile or {}
    current = next((e for e in p.get("experience") or [] if isinstance(e, dict)), {})
    return {
        "id": app.id,
        "name": p.get("full_name") or "Applicant",
        "headline": p.get("headline") or "",
        "location": p.get("location") or "",
        "experience_years": p.get("total_experience_years"),
        "current_role": " at ".join(x for x in (current.get("title"), current.get("company")) if x),
        "match_score": app.match_score,
        "matched_skills": app.matched_skills,
        "status": app.status,
        "invited": app.invite_id is not None,
        "applied_at": app.created_at,
    }


def applicant_detail(app: JobOpeningApplication) -> dict:
    p = {k: v for k, v in (app.profile or {}).items() if k not in PRIVATE_FIELDS}
    answers = app.answers or {}
    return {
        **applicant_card(app),
        "profile": p,
        # In the posting's question order (jsonb doesn't keep key order).
        "answers": [{"id": q["id"], "label": q["label"], "type": q["type"], "value": answers[q["id"]]}
                    for q in app.opening.questions or [] if q["id"] in answers],
        # Stored already redacted; redacting again here is a cheap safety net.
        "resume_text": redact_contacts(app.resume_text)[:60_000],
        "resume_filename": app.resume_filename,
        "opening": {"id": app.opening_id, "title": app.opening.title},
    }
