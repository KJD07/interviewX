"""Durable grading queue and job leases backed by the interview database."""

import logging
import os
import threading
from datetime import timedelta
from uuid import uuid4

from django.conf import settings
from django.db import close_old_connections, connections, transaction
from django.utils import timezone

from .models import InterviewSession

logger = logging.getLogger(__name__)
MAX_ATTEMPTS = 3
# Long enough for a graded batch round plus a repair call at GRADING_TIMEOUT each.
LEASE_DURATION = timedelta(minutes=8)
# How long a ready job may sit unclaimed before a status poll grades it itself.
WORKER_GRACE = timedelta(seconds=20)
SCORING_ERROR = "We could not generate the assessment. Please retry scoring."


def scoring_runs_inline():
    override = os.environ.get("INTERVIEW_SCORING_SYNC", "").lower()
    if override:
        return override in ("1", "true", "yes")
    return settings.DEBUG and not settings.REDIS_URL


def queue_scoring(session, *, reason):
    """Record the submission and its grading job in the caller's transaction."""
    now = timezone.now()
    session.status = InterviewSession.Status.SCORING
    session.ended_at = now
    session.end_reason = reason
    session.time_expired = reason == InterviewSession.EndReason.TIME_EXPIRED
    session.scoring_available_at = now
    session.save(update_fields=["status", "ended_at", "end_reason", "time_expired", "scoring_available_at"])


def notify_scoring(session):
    if scoring_runs_inline():
        run_scoring_job(session.pk)
        session.refresh_from_db()


def abandon_if_invite_expired(session):
    """Close a never-begun recruiter interview whose invite window has passed.

    The caller holds the session's row lock. Returns True when the session is
    (now) abandoned. A begun interview is left alone: its own deadline ends it.
    """
    from apps.enterprise.models import OrgCandidateInvite

    if session.status == InterviewSession.Status.ABANDONED:
        return True
    if not session.awaiting_begin or session.status != InterviewSession.Status.IN_PROGRESS:
        return False
    invite = OrgCandidateInvite.objects.filter(session_id=session.pk).only("expires_at").first()
    if invite is None or not invite.is_expired:
        return False
    session.status = InterviewSession.Status.ABANDONED
    session.ended_at = timezone.now()
    session.save(update_fields=["status", "ended_at"])
    return True


def request_scoring(session_id, user_id, *, reason=InterviewSession.EndReason.CANDIDATE_ENDED, regrade=False):
    """Submit an interview for grading, or put a failed grade back in the queue.

    `regrade` (the recruiter's Retry) also re-queues a completed recruiter
    interview whose result is provisional, to try the AI grade again.
    """
    with transaction.atomic():
        session = InterviewSession.objects.select_for_update().get(pk=session_id, user_id=user_id)
        if session.awaiting_begin:
            # Nothing was answered and the clock never ran: ending now would
            # burn the invite for someone who only opened it. Leave it open.
            abandon_if_invite_expired(session)
            return session
        if session.status == InterviewSession.Status.IN_PROGRESS:
            from .views import _seconds_remaining

            if _seconds_remaining(session) <= 0:
                reason = InterviewSession.EndReason.TIME_EXPIRED
            queue_scoring(session, reason=reason)
        elif (session.status == InterviewSession.Status.SCORING and session.scoring_error) or (
            regrade and session.status == InterviewSession.Status.COMPLETED and session.scoring_provisional
        ):
            session.status = InterviewSession.Status.SCORING
            session.scoring_error = ""
            session.scoring_attempts = 0
            session.scoring_claim = None
            session.scoring_available_at = timezone.now()
            session.save(update_fields=[
                "status", "scoring_error", "scoring_attempts", "scoring_claim", "scoring_available_at",
            ])

    if session.status == InterviewSession.Status.SCORING:
        notify_scoring(session)
    return session


def _claim(session_id):
    now = timezone.now()
    with transaction.atomic():
        ready = InterviewSession.objects.select_for_update(skip_locked=True).filter(
            status=InterviewSession.Status.SCORING, scoring_available_at__lte=now,
        )
        if session_id is not None:
            ready = ready.filter(pk=session_id)
        session = ready.order_by("scoring_available_at", "pk").only("scoring_attempts").first()
        if session is None:
            return None
        if session.scoring_attempts >= MAX_ATTEMPTS:
            # Every attempt was claimed and none came back (the process died or
            # was redeployed mid-grade). Lease it once more with attempts past
            # MAX_ATTEMPTS: grade_claim then settles it without the model.
            logger.warning(
                "Interview grading exhausted without a result: session=%s attempts=%s",
                session.pk, session.scoring_attempts,
            )
            session.scoring_attempts = MAX_ATTEMPTS + 1
        else:
            session.scoring_attempts += 1
        session.scoring_claim = uuid4()
        session.scoring_available_at = now + LEASE_DURATION
        session.save(update_fields=["scoring_attempts", "scoring_claim", "scoring_available_at"])
        return session.pk, session.scoring_claim, session.scoring_attempts


def run_scoring_job(session_id=None, *, time_expired=False):
    """Grade the next job or a specific job submitted by a legacy RQ worker."""
    claim = _claim(session_id)
    if claim is None:
        return False
    return grade_claim(claim, time_expired=time_expired)


def _settle_failed_grade(claimed, session, reason):
    """The last attempt failed: publish a provisional result for a recruiter
    interview (see views.provisional_grade), or record the error. Returns the
    grade to publish, or None once the error is recorded."""
    from .views import provisional_grade

    try:
        grade = provisional_grade(session)
    except Exception:
        logger.exception("Provisional grading failed: session=%s", session.pk)
        grade = None
    if grade is None:
        claimed.update(
            scoring_claim=None, scoring_error=SCORING_ERROR, scoring_last_error=reason, scoring_available_at=None,
        )
        logger.warning("Interview grading gave up: session=%s reason=%s", session.pk, reason)
        return None
    logger.warning("Interview published a provisional grade: session=%s reason=%s", session.pk, reason)
    return grade


def grade_claim(claim, *, time_expired=False):
    """Run a leased job without holding the queue poller during the LLM call."""
    from apps.enterprise.models import OrgCandidateInvite

    from .views import _grade_session

    session_id, token, attempts = claim
    claimed = InterviewSession.objects.filter(
        pk=session_id, status=InterviewSession.Status.SCORING, scoring_claim=token,
    )
    try:
        session = claimed.select_related("user", "round__role__company").get()
    except InterviewSession.DoesNotExist:
        return True

    inline = scoring_runs_inline()
    if not inline:
        connections.close_all()
    final = inline or attempts >= MAX_ATTEMPTS
    last_error = None
    if attempts > MAX_ATTEMPTS:
        last_error = "No attempt finished (the worker stopped mid-grade)."
        grade = _settle_failed_grade(claimed, session, last_error)
        if grade is None:
            return True
    else:
        try:
            grade = _grade_session(session, attempt=attempts, final=final)
        except Exception as exc:
            # The message says which check rejected the grade (e.g. "Missing grading
            # evidence"); without it a failing session can't be diagnosed from the logs.
            last_error = f"{type(exc).__name__}: {exc}"[:500]
            logger.warning(
                "Interview grading failed: session=%s attempt=%s error=%s reason=%s",
                session_id, attempts, type(exc).__name__, str(exc)[:300],
            )
            if not final:
                claimed.update(
                    scoring_claim=None, scoring_error="", scoring_last_error=last_error,
                    scoring_available_at=timezone.now() + timedelta(seconds=5 * 2 ** (attempts - 1)),
                )
                return True
            grade = _settle_failed_grade(claimed, session, last_error)
            if grade is None:
                return True

    provisional = bool(grade["insights"].get("provisional"))
    with transaction.atomic():
        completed = claimed.update(
            **grade,
            status=InterviewSession.Status.COMPLETED,
            time_expired=session.time_expired or time_expired,
            ended_at=session.ended_at or timezone.now(),
            scoring_claim=None,
            scoring_available_at=None,
            scoring_error="",
            scoring_provisional=provisional,
            **({"scoring_last_error": last_error} if last_error else {}),
        )
        if completed:
            OrgCandidateInvite.objects.filter(session_id=session_id).update(status=OrgCandidateInvite.Status.COMPLETED)
    return True


def _run_scoring_job_in_thread(session_id):
    try:
        run_scoring_job(session_id)
    except Exception:
        logger.exception("Fallback interview grading failed: session=%s", session_id)
    finally:
        close_old_connections()


def rescue_stalled_scoring(session_id):
    """Request-path fallback for when no grading worker is draining the queue.

    An idle worker claims a ready job within a few seconds (moving
    scoring_available_at into the future), so a job that has sat ready for
    WORKER_GRACE means nothing is grading it: the worker isn't deployed, is
    down, or died mid-lease. Grade it off-request; _claim's row lock and lease
    keep concurrent polls from grading it twice.
    """
    stalled = InterviewSession.objects.filter(
        pk=session_id,
        status=InterviewSession.Status.SCORING,
        scoring_error="",
        scoring_available_at__lte=timezone.now() - WORKER_GRACE,
    ).exists()
    if not stalled:
        return False
    if scoring_runs_inline():
        run_scoring_job(session_id)
    else:
        threading.Thread(
            target=_run_scoring_job_in_thread, args=(session_id,), name="interview-scoring-fallback", daemon=True,
        ).start()
    return True


def abandon_unbegun_interviews():
    """Close recruiter interviews that were opened but never begun before the
    invite expired, so the recruiter sees "Interview abandoned"."""
    now = timezone.now()
    with transaction.atomic():
        due_ids = list(
            InterviewSession.objects.select_for_update(skip_locked=True)
            .filter(
                status=InterviewSession.Status.IN_PROGRESS,
                awaiting_begin=True,
                org_invite__expires_at__lte=now,
            )
            .order_by("pk")
            .values_list("pk", flat=True)[:128]
        )
        return InterviewSession.objects.filter(pk__in=due_ids).update(
            status=InterviewSession.Status.ABANDONED, ended_at=now,
        )


def expire_due_interviews():
    now = timezone.now()
    with transaction.atomic():
        due_ids = list(
            InterviewSession.objects.select_for_update(skip_locked=True)
            .filter(status=InterviewSession.Status.IN_PROGRESS, deadline_at__lte=now)
            .order_by("deadline_at", "pk")
            .values_list("pk", flat=True)[:128]
        )
        return InterviewSession.objects.filter(pk__in=due_ids).update(
            status=InterviewSession.Status.SCORING,
            ended_at=now,
            end_reason=InterviewSession.EndReason.TIME_EXPIRED,
            time_expired=True,
            scoring_available_at=now,
        )
