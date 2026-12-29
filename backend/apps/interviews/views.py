import json
import logging
import math
import random
from concurrent.futures import ThreadPoolExecutor
from uuid import UUID
from datetime import datetime, timedelta, timezone

from django.contrib.auth import get_user_model
from django.core.exceptions import RequestDataTooBig
from django.db import transaction
from django.db.models import CharField, Exists, OuterRef, Value
from django.db.models.functions import Cast, Concat
from rest_framework import status
from rest_framework.parsers import JSONParser
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.companies.models import InterviewQuestion, Round
from apps.subscriptions.plans import (
    effective_monthly_limit,
    effective_plan,
    has_insights,
    plan_limit_message,
)
from core.paging import paginate, requested_page_size
from core.openrouter_client import (
    FALLBACK_GRADING_MODEL,
    GRADING_TIMEOUT,
    MODEL as GRADING_MODEL,
    build_feedback_prompt,
    build_interviewer_turn_prompt,
    chat_completion,
)

from .engine import (
    FALLBACK_CLARIFICATION,
    MAX_CLARIFICATIONS,
    MAX_FOLLOW_UPS,
    MAX_NUDGES,
    MAX_QUESTION_CHARS,
    MAX_RUBRIC_CHARS,
    MOVE_ON_TEXT,
    NO_RESPONSE_MESSAGE,
    NUDGE_TEXT,
    build_question_plan,
    current_workspace,
    interviewer_turn_counts,
    legacy_question_position,
    looks_like_clarifying_question,
    opening_turn,
    question_thread,
    question_turn,
    response_for_turn,
)
from .models import InterviewSession, RealInterviewReport
from .topics import attach_practice_rounds, candidate_topic_rollups, public_topics
from .serializers import (
    EndInterviewInput,
    InterviewSessionListSerializer,
    InterviewSessionSerializer,
    RealInterviewReportSerializer,
)

from .throttles import InterviewThrottle

User = get_user_model()

# Kept for backward-compat imports elsewhere (e.g. frontend limit displays via API).
FREE_PLAN_MONTHLY_LIMIT = 2

# Every interview session gets a randomized time limit in this range.
MIN_INTERVIEW_MINUTES = 41
MAX_INTERVIEW_MINUTES = 50

# ── Cost-control guardrails ───────────────────────────────────────────────
# Hard cap on a single candidate answer, in characters. Generous enough
# that no genuine answer gets cut off — this only stops truly abusive
# wall-of-text pastes from blowing up token cost on every subsequent call
# (since the transcript window below is resent each turn).
MAX_ANSWER_CHARS = 4100
# Code / system-design workspace submissions are stored in the transcript and
# re-sent to the LLM every turn, so they need a hard ceiling too.
MAX_WORKSPACE_CHARS = 30000

MAX_CHAT_BODY_BYTES = 384 * 1024

# Hard ceiling on candidate answers per session. If hit before the time
# limit, the session is auto-scored and completed — same as a time-expired
# session — so no single interview can run away in turn count.
MAX_CHAT_TURNS = 50

# Practice interviews ask the model for each interviewer turn; past this the
# turn falls back to the server script rather than keep the candidate waiting.
INTERVIEWER_TURN_TIMEOUT = 15
INTERVIEWER_ACTIONS = {"clarify", "follow_up", "next"}

logger = logging.getLogger(__name__)


def _seconds_remaining(session: InterviewSession) -> float:
    """How many seconds are left before this session's time limit is hit."""
    if session.awaiting_begin:
        return session.duration_minutes * 60.0
    deadline = session.deadline_at or session.started_at + timedelta(minutes=session.duration_minutes)
    return (deadline - datetime.now(timezone.utc)).total_seconds()


# ── existing CRUD views (unchanged) ──────────────────────────────────────────

def _own_practice_sessions(user):
    """The user's practice sessions, newest first; recruiter interviews are never listed to candidates."""
    return InterviewSession.objects.filter(
        user=user, round__role__company__organization__isnull=True, org_invite__isnull=True,
    ).select_related(
        "round", "round__role", "round__role__company"
    ).defer("transcript", "feedback", "insights").order_by("-started_at", "-pk")


def _session_row(session):
    return InterviewSessionListSerializer(session).data


class InterviewSessionListCreateView(APIView):
    """
    GET  /api/interviews/?page=&page_size=&status=&q=  — one page of the user's
         sessions (flat). `q` matches company, role or "Session #<id>".
         Totals over every session come from InterviewSummaryView.
    """

    permission_classes = [IsAuthenticated]

    def get(self, request):
        params = request.query_params
        sessions = _own_practice_sessions(request.user)
        if params.get("status") in InterviewSession.Status.values:
            sessions = sessions.filter(status=params["status"])
        query = params.get("q", "").strip()[:100]
        if query:
            sessions = sessions.annotate(search_text=Concat(
                "round__role__company__name", Value(" "), "round__role__title", Value(" Session #"),
                Cast("pk", CharField()), output_field=CharField(),
            )).filter(search_text__icontains=query)
        return Response(paginate(params, sessions, _session_row, page_size=requested_page_size(params, 5)))


class InterviewSummaryView(APIView):
    """
    GET /api/interviews/summary/ — the dashboard's numbers over all of the
    user's sessions, plus the one to resume and the latest completed one.
    """

    TREND_LENGTH = 12
    permission_classes = [IsAuthenticated]

    def get(self, request):
        sessions = _own_practice_sessions(request.user)
        completed = sessions.filter(status=InterviewSession.Status.COMPLETED)
        ongoing = sessions.filter(status=InterviewSession.Status.IN_PROGRESS).first()
        last_completed = completed.first()
        scores = list(completed.values_list("scores", flat=True))  # newest first

        def values(key):
            return [s[key] for s in scores if s and isinstance(s.get(key), (int, float))]

        def average(key):
            found = values(key)
            return math.floor(sum(found) / len(found) * 10 + 0.5) / 10 if found else None

        overall = values("overall")
        return Response({
            "total": sessions.count(),
            "completed": len(scores),
            "average_overall": average("overall"),
            "average_communication": average("communication"),
            "average_technical": average("technical"),
            "best_overall": max(overall, default=None),
            "overall_trend": overall[:self.TREND_LENGTH][::-1],  # oldest to newest
            "ongoing": _session_row(ongoing) if ongoing else None,
            "last_completed": _session_row(last_completed) if last_completed else None,
        })


class InterviewSessionDetailView(APIView):
    """
    GET    /api/interviews/<session_id>/
    """

    permission_classes = [IsAuthenticated]
    throttle_classes = [InterviewThrottle]

    def _get_session(self, session_id, user):
        try:
            return InterviewSession.objects.select_related("round__role__company").get(pk=session_id, user=user)
        except InterviewSession.DoesNotExist:
            return None

    def get(self, request, session_id):
        session = self._get_session(session_id, request.user)
        if session is None:
            return Response({"detail": "Not found."}, status=status.HTTP_404_NOT_FOUND)
        serializer = InterviewSessionSerializer(session)
        return Response(serializer.data)


class InterviewStatusView(APIView):
    """Lightweight polling endpoint for candidates waiting on a practice assessment."""

    permission_classes = [IsAuthenticated]
    throttle_classes = [InterviewThrottle]

    def get(self, request, session_id):
        from apps.enterprise.models import OrgCandidateInvite

        session = (
            InterviewSession.objects.filter(pk=session_id, user=request.user)
            .annotate(invited=Exists(OrgCandidateInvite.objects.filter(session_id=OuterRef("pk"))))
            .values("status", "scoring_error", "round__role__company__organization_id", "invited")
            .first()
        )
        if session is None:
            return Response({"detail": "Not found."}, status=404)
        private = session["invited"] or session["round__role__company__organization_id"]
        if session["status"] == InterviewSession.Status.SCORING and not private:
            from .scoring import rescue_stalled_scoring

            # Practice candidates are waiting on this page; don't leave them
            # spinning forever if no grading worker is running.
            rescue_stalled_scoring(session_id)
        return Response({"status": session["status"], "scoring_error": "" if private else session["scoring_error"]})


# ── Phase 5: AI interview engine ──────────────────────────────────────────────

# Maps a skill/company name to its natural coding language, for skill-based
# practice rounds (see seed_skills.py) whose InterviewQuestion rows predate
# the `language` field and were all backfilled to the generic "javascript"
# default regardless of what the skill actually is.
LANGUAGE_BY_COMPANY_NAME = {
    "python": "python",
    "django": "python",
    "sql": "sql",
    "node.js": "javascript",
    "javascript": "javascript",
    "typescript": "typescript",
    "react": "javascript",
    "java": "java",
    "go": "go",
    "c++": "cpp",
}


def _resolve_coding_language(company_name: str, question_language: str | None) -> str:
    """
    Prefer a language inferred from the company/skill name over the stored
    question language whenever the stored value is just the generic
    "javascript" default — every InterviewQuestion row predates the
    `language` field and was backfilled to that default on migration, so it
    doesn't reflect the actual skill for e.g. Python/SQL practice rounds.
    An explicitly-set non-default language (something an admin deliberately
    changed) is always trusted over the name-based guess.
    """
    inferred = LANGUAGE_BY_COMPANY_NAME.get(company_name.strip().lower())
    if question_language and question_language != "javascript":
        return question_language
    return inferred or question_language or "javascript"


def _get_round_with_context(round_id: int):
    """Return (round, questions_list) or raise Round.DoesNotExist."""
    round_obj = Round.objects.select_related("role__company").get(pk=round_id)
    questions = build_question_plan(round_obj, allow_fallback=False)
    company_name = round_obj.role.company.name
    for q in questions:
        if q["question_type"] == "coding":
            q["language"] = _resolve_coding_language(company_name, q.get("language"))
    return round_obj, questions


def _format_workspace_submission(message: str, workspace: dict) -> str:
    """
    Fold a submitted code/design workspace payload into the plain-text turn
    stored in the transcript and sent to the LLM — chat_completion() only
    ever deals in plain strings, so structured content has to be embedded
    as a formatted block rather than sent as a separate field.
    """
    content = (workspace.get("content") or "").strip()
    # A draft is an auto-sent snapshot of what the candidate has typed so far
    # (see the workspace components' check-in debounce), not something they
    # chose to hand in. Label it as such so the interviewer prompt doesn't
    # grade it or move on from the question — the workspace is still open on
    # their screen and they haven't answered yet.
    draft = bool(workspace.get("draft"))
    if workspace.get("type") == "coding":
        language = workspace.get("language") or "javascript"
        header = (
            f"[Candidate's in-progress code, not submitted yet — language: {language}]"
            if draft
            else f"[Candidate submitted code — language: {language}]"
        )
        block = f"{header}\n```{language}\n{content}\n```"
    else:
        header = (
            "[Candidate's in-progress system design write-up, not submitted yet]"
            if draft
            else "[Candidate submitted a system design write-up]"
        )
        block = f"{header}\n{content}"
    return f"{message}\n\n{block}" if message else block


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


class StartInterviewView(APIView):
    """
    POST /api/interviews/start/
    Body: {"round_id": <int>}

    Checks free plan limit, creates session, gets opening message from AI.
    Returns: session data + first AI message.
    """

    permission_classes = [IsAuthenticated]
    throttle_classes = [InterviewThrottle]

    def post(self, request):
        round_id = request.data.get("round_id")
        if type(round_id) is not int or not 0 < round_id < 2**63:
            return Response(
                {"detail": "round_id is required."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        try:
            round_obj, questions = _get_round_with_context(round_id)
        except Round.DoesNotExist:
            return Response(
                {"detail": "Round not found."}, status=status.HTTP_404_NOT_FOUND
            )

        # An organization's private question bank is only reachable through
        # that organization's invite link (OrgInviteStartView).
        if round_obj.role.company.organization_id:
            return Response(
                {"detail": "Round not found."}, status=status.HTTP_404_NOT_FOUND
            )

        questions = questions or build_question_plan(round_obj)
        first_turn = opening_turn(round_obj, questions[0], _now_iso())

        # Recheck the allowance under the same lock used to consume it.
        with transaction.atomic():
            locked_user = User.objects.select_for_update().get(pk=request.user.pk)
            changed_fields = locked_user.sync_subscription_state()
            if changed_fields:
                locked_user.save(update_fields=changed_fields)
            if not round_obj.role.company.is_accessible_by(effective_plan(locked_user)):
                company = round_obj.role.company
                detail = (
                    "Skill-based interviews are available on Premium and Max plans."
                    if company.kind == company.Kind.SKILL
                    else "This company is only available on a paid plan."
                )
                return Response(
                    {"detail": detail},
                    status=status.HTTP_403_FORBIDDEN,
                )


            is_sponsored = locked_user.sponsorship_campaign_id is not None
            limit = effective_monthly_limit(locked_user)
            used = (
                locked_user.sponsorship_interviews_used
                if is_sponsored
                else locked_user.interviews_this_month
            )
            plan_exhausted = limit is not None and used >= limit
            if plan_exhausted and (is_sponsored or locked_user.bonus_interviews <= 0):
                if is_sponsored:
                    detail = (
                        f"You've used all {limit} interviews from "
                        f"{locked_user.sponsorship_campaign.name} this cycle. Ask "
                        f"your institution to renew access, or subscribe "
                        f"personally to keep going."
                    )
                else:
                    detail = plan_limit_message(locked_user, limit)
                return Response(
                    {"detail": detail, "code": "plan_limit_reached"},
                    status=status.HTTP_403_FORBIDDEN,
                )
            use_bonus_credit = (
                not is_sponsored and plan_exhausted and locked_user.bonus_interviews > 0
            )

            session = InterviewSession.objects.create(
                user=locked_user,
                round=round_obj,
                status=InterviewSession.Status.IN_PROGRESS,
                transcript=[first_turn],
                question_plan=questions,
                duration_minutes=random.randint(
                    MIN_INTERVIEW_MINUTES, MAX_INTERVIEW_MINUTES
                ),
            )

            # Consume against the sponsorship cycle if sponsored, otherwise a
            # bonus credit if the plan quota was already exhausted, otherwise
            # the normal monthly quota as before.
            if is_sponsored:
                locked_user.sponsorship_interviews_used += 1
                locked_user.save(update_fields=["sponsorship_interviews_used"])
            elif use_bonus_credit:
                locked_user.bonus_interviews -= 1
                locked_user.save(update_fields=["bonus_interviews"])
            else:
                locked_user.interviews_this_month += 1
                locked_user.save(update_fields=["interviews_this_month"])

        return Response(
            {
                "session_id": session.pk,
                **response_for_turn(first_turn, 1),
                "session": InterviewSessionSerializer(session).data,
            },
            status=status.HTTP_201_CREATED,
        )


def _is_practice(session):
    """Practice interviews get a friendlier mock interviewer; enterprise
    assessments get the same follow-ups in a stricter, real-interview tone."""
    return not session.round.role.company.organization_id and not session.org_invite.exists()


def _is_no_response(message, workspace):
    return workspace is None and message == NO_RESPONSE_MESSAGE


def _valid_submission_text(value, limit):
    if not isinstance(value, str) or len(value) > limit or "\x00" in value:
        return False
    try:
        value.encode("utf-8")
    except UnicodeEncodeError:
        return False
    return True


class ChatView(APIView):
    """Record one candidate turn and return a server-selected interviewer turn."""

    permission_classes = [IsAuthenticated]
    throttle_classes = [InterviewThrottle]
    parser_classes = [JSONParser]

    def post(self, request, session_id):
        from .scoring import notify_scoring, queue_scoring

        try:
            content_length = int(request.META.get("CONTENT_LENGTH") or 0)
            if content_length < 0 or content_length > MAX_CHAT_BODY_BYTES:
                raise RequestDataTooBig
            if len(request.body) > MAX_CHAT_BODY_BYTES:
                raise RequestDataTooBig
        except (ValueError, RequestDataTooBig):
            return Response({"detail": "Interview submission is too large."}, status=413)

        try:
            data = request.data
        except RecursionError:
            return Response({"detail": "Invalid interview submission."}, status=400)
        if not isinstance(data, dict):
            return Response({"detail": "Expected a JSON object."}, status=400)
        message = data.get("message", "")
        workspace = data.get("workspace")
        try:
            turn_id = str(UUID(data["turn_id"])) if "turn_id" in data else None
        except (ValueError, AttributeError, TypeError):
            return Response({"detail": "Invalid turn ID."}, status=400)
        expected_version = data.get("expected_version")
        if expected_version is not None and (type(expected_version) is not int or expected_version < 0):
            return Response({"detail": "Invalid interview version."}, status=400)
        if not _valid_submission_text(message, MAX_ANSWER_CHARS):
            return Response({"detail": f"Message must be text up to {MAX_ANSWER_CHARS} characters."}, status=400)
        message = message.strip()
        if workspace is not None:
            if (
                not isinstance(workspace, dict)
                or workspace.get("type") not in ("coding", "system_design")
                or not _valid_submission_text(workspace.get("content"), MAX_WORKSPACE_CHARS)
                or not workspace["content"].strip()
                or type(workspace.get("draft", False)) is not bool
            ):
                return Response({"detail": "Invalid workspace submission."}, status=400)
        if not message and workspace is None:
            return Response({"detail": "Message or workspace submission is required."}, status=400)

        # The model call happens before the row lock; the locked path below
        # only uses its answer if the transcript is still the one it saw.
        decision = self._plan_interviewer_turn(session_id, request.user, message, workspace, turn_id, expected_version)

        cutoff_code = None
        with transaction.atomic():
            try:
                session = InterviewSession.objects.select_for_update().get(pk=session_id, user=request.user)
            except InterviewSession.DoesNotExist:
                return Response({"detail": "Not found."}, status=404)
            transcript = session.transcript

            if turn_id:
                for position, turn in enumerate(transcript[:-1]):
                    if turn.get("turn_id") == turn_id:
                        return Response(response_for_turn(transcript[position + 1], position + 2))
            if session.status != InterviewSession.Status.IN_PROGRESS:
                return Response({"detail": "Session is not in progress.", "code": "session_ended"}, status=409)
            if session.awaiting_begin:
                return Response({"detail": "Start the interview first.", "code": "not_begun"}, status=409)
            if expected_version is not None and expected_version != len(transcript):
                return Response({"detail": "The interview changed. Reload to continue.", "code": "stale_interview"}, status=409)

            if _seconds_remaining(session) <= 0:
                cutoff_code = "time_expired"
                queue_scoring(session, reason=InterviewSession.EndReason.TIME_EXPIRED)
            elif sum(turn.get("role") == "user" for turn in transcript) >= MAX_CHAT_TURNS:
                cutoff_code = "turn_limit_reached"
                queue_scoring(session, reason=InterviewSession.EndReason.TURN_LIMIT)
            else:
                if decision and decision["version"] != len(transcript):
                    decision = None
                reply = self._record_turn(session, message, workspace, turn_id, decision)
                if isinstance(reply, Response):
                    return reply
                if reply.get("finished"):
                    queue_scoring(session, reason=InterviewSession.EndReason.QUESTIONS_COMPLETED)

        if cutoff_code or reply.get("finished"):
            notify_scoring(session)
        if cutoff_code:
            return Response(
                {"detail": "The interview has ended.", "code": cutoff_code},
                status=status.HTTP_409_CONFLICT,
            )
        return Response(reply)

    def _plan_interviewer_turn(self, session_id, user, message, workspace, turn_id, expected_version):
        """Let the model choose the interview's next turn: answer a clarifying
        question, ask a follow-up, or move on.

        Returns None to keep the fixed script (drafts, skips, silences, turns
        the locked path will replay or reject, exhausted caps).
        Returns {"action": None} for a turn the model couldn't plan, so the
        locked path can still catch an obvious clarifying question.
        """
        if (
            (workspace and workspace.get("draft"))
            or (workspace is None and message.casefold() in {"skip", "pass"})
            or _is_no_response(message, workspace)
        ):
            return None
        session = (
            InterviewSession.objects.select_related("round__role__company")
            .filter(pk=session_id, user=user).first()
        )
        if (
            session is None
            or session.status != InterviewSession.Status.IN_PROGRESS
            or session.awaiting_begin
            or not session.question_plan
            or session.question_position >= len(session.question_plan)
        ):
            return None
        transcript = session.transcript
        if (
            (expected_version is not None and expected_version != len(transcript))
            or (turn_id and any(turn.get("turn_id") == turn_id for turn in transcript))
            or _seconds_remaining(session) <= 0
            or sum(turn.get("role") == "user" for turn in transcript) >= MAX_CHAT_TURNS
        ):
            return None

        index = session.question_position
        counts = interviewer_turn_counts(transcript, index)
        workspace_open = workspace is None and current_workspace(transcript) is not None
        clarifications_left = MAX_CLARIFICATIONS - counts["clarification"]
        follow_ups_left = MAX_FOLLOW_UPS - counts["follow_up"]
        if workspace_open and clarifications_left <= 0:
            return None
        if follow_ups_left <= 0 and (clarifications_left <= 0 or workspace is not None):
            return None

        planned = {"version": len(transcript), "action": None}
        latest = _format_workspace_submission(message, workspace) if workspace else message
        round_obj = session.round
        messages = build_interviewer_turn_prompt(
            company_name=round_obj.role.company.name,
            role_title=round_obj.role.title,
            round_title=round_obj.title,
            question=session.question_plan[index]["question_text"],
            question_number=index + 1,
            question_count=len(session.question_plan),
            thread=question_thread(transcript, index) + [{"role": "user", "text": latest}],
            follow_ups_left=follow_ups_left,
            workspace_open=workspace_open,
            assessment=not _is_practice(session),
        )
        try:
            raw = chat_completion(messages, max_tokens=300, temperature=0.4, timeout=INTERVIEWER_TURN_TIMEOUT)
            clean = raw.strip().removeprefix("```json").removeprefix("```").removesuffix("```").strip()
            result = json.loads(clean)
            action = result.get("action") if isinstance(result, dict) else None
            text = _validated_text(result.get("message"), 1200) if action != "next" else (result.get("message") or "")
        except Exception as exc:
            logger.warning("Interviewer turn planning failed: session=%s error=%s", session_id, type(exc).__name__)
            return planned
        if action not in INTERVIEWER_ACTIONS:
            return planned

        # The server, not the model, enforces what each turn may do.
        chosen = action
        if workspace_open:
            action = "clarify"
        elif action == "clarify" and (workspace is not None or clarifications_left <= 0):
            action = "follow_up" if workspace is not None and follow_ups_left > 0 else "next"
        if action == "follow_up" and follow_ups_left <= 0:
            action = "next"
        if action == "next":
            # An overridden follow-up/clarification is a question, not an acknowledgement.
            text = text.strip()[:300] if chosen == "next" and isinstance(text, str) else ""
        return {**planned, "action": action, "message": text}

    def _record_turn(self, session, message, workspace, turn_id, decision=None):
        transcript = session.transcript
        update_fields = ["transcript", "question_position"]
        if not session.question_plan:
            update_fields.append("question_plan")
            round_obj, questions = _get_round_with_context(session.round_id)
            session.question_plan = questions or build_question_plan(round_obj)
            session.question_position = legacy_question_position(session.question_plan, transcript)
        index = session.question_position
        active_workspace = current_workspace(transcript)
        if workspace is not None:
            if active_workspace is None or workspace["type"] != active_workspace["type"]:
                return Response({"detail": "That workspace is no longer open."}, status=409)
            workspace = {
                "type": active_workspace["type"],
                "language": active_workspace.get("language"),
                "content": workspace["content"],
                "draft": workspace.get("draft", False),
            }

        draft = bool(workspace and workspace["draft"])
        skip = workspace is None and message.casefold() in {"skip", "pass"}
        silent = _is_no_response(message, workspace) and active_workspace is None
        nudge = silent and interviewer_turn_counts(transcript, index)["nudge"] < MAX_NUDGES
        action = decision.get("action") if decision else None
        if (
            decision and action is None and workspace is None and not skip and active_workspace is None
            and looks_like_clarifying_question(message)
            and interviewer_turn_counts(transcript, index)["clarification"] < MAX_CLARIFICATIONS
        ):
            # Practice interview, model unavailable: still don't spend a
            # question on "can you repeat that?".
            action, decision = "clarify", {**decision, "message": FALLBACK_CLARIFICATION}
        clarification = (
            workspace is None and not skip and not silent
            and (active_workspace is not None or action == "clarify")
        )
        follow_up = not draft and not skip and not silent and not clarification and action == "follow_up"
        ts = _now_iso()
        candidate_turn = {
            "role": "user",
            "text": _format_workspace_submission(message, workspace) if workspace else message,
            "ts": ts,
            "kind": (
                "draft" if draft else "clarification" if clarification else "skip" if skip
                else "no_response" if silent else "answer"
            ),
            "question": index,
        }
        if workspace:
            candidate_turn["workspace"] = workspace
        if turn_id:
            candidate_turn["turn_id"] = turn_id

        if draft:
            interviewer_turn = {"role": "ai", "text": "Draft saved. Submit your work when you are ready.", "ts": ts}
        elif nudge:
            interviewer_turn = {"role": "ai", "text": NUDGE_TEXT, "ts": ts, "kind": "nudge", "for_question": index}
        elif clarification:
            if action == "clarify":
                guidance = decision["message"]
            elif active_workspace["type"] == "system_design":
                guidance = "Use the requirements in the question. For any unspecified scale or constraint, state a reasonable assumption and explain its impact."
            else:
                guidance = "Use the requirements in the question. For any unspecified edge case, state your assumption in the submission."
            interviewer_turn = {"role": "ai", "text": guidance, "ts": ts, "kind": "clarification", "for_question": index}
        elif follow_up:
            interviewer_turn = {
                "role": "ai", "text": decision["message"], "ts": ts, "kind": "follow_up", "for_question": index,
            }
        else:
            index += 1
            session.question_position = index
            if index < len(session.question_plan):
                interviewer_turn = question_turn(session.question_plan[index], index, ts)
            else:
                interviewer_turn = {
                    "role": "ai", "text": "That wraps up the interview. Thanks for your time today.",
                    "ts": ts, "finished": True,
                }
            # The closing line already ends the interview; don't prefix it.
            finished = interviewer_turn.get("finished", False)
            if silent:
                acknowledgement = MOVE_ON_TEXT if not finished else ""
            else:
                acknowledgement = decision.get("message", "") if action == "next" and not finished else ""
            if acknowledgement:
                interviewer_turn["text"] = f"{acknowledgement}\n\n{interviewer_turn['text']}"

        transcript.extend([candidate_turn, interviewer_turn])
        session.save(update_fields=update_fields)
        return response_for_turn(interviewer_turn, len(transcript))


# Non-attempts that should never earn meaningful credit, regardless of what
# the LLM grader decides. Matched case-insensitively against the full text
# of a candidate turn (after stripping punctuation/whitespace).
_NON_ANSWER_PHRASES = {
    "", "i don't know", "i dont know", "idk", "no idea", "not sure",
    "skip", "pass", "next", "i have no idea", "dont know", "don't know",
    "no clue", "no comment", "n/a", "na", "no response", "no answer given",
}


def _normalize_for_check(text: str) -> str:
    return "".join(ch for ch in text.strip().lower() if ch.isalnum() or ch.isspace()).strip()


SCORE_FIELDS = ("communication", "technical", "problem_solving", "overall")
# The model scores these; "overall" is computed from the per-question scores.
DIMENSION_FIELDS = SCORE_FIELDS[:3]
MAX_EVIDENCE_PER_QUESTION = 4
MAX_SCORE_WITH_MISSED_POINT = 8
# A long interview is graded this many answered questions per call (one call
# grades up to GRADE_BATCH_SIZE + 1). Asked for 10+ at once, the model kept
# slipping on one of them, which used to fail the whole grade.
GRADE_BATCH_SIZE = 5
# Matches apps.interviews.scoring.MAX_ATTEMPTS: the last attempt switches model.
GRADING_ATTEMPTS = 3
# Stands in for the question bank on sessions that never recorded one, so the
# answers are still graded as one block.
NO_QUESTION_BANK = {
    "question_text": "Interview answers (no question bank recorded)",
    "question_type": "other",
    "ideal_answer": "",
}


def _grading_evidence(transcript):
    """Only submitted work counts. Legacy sessions may lack explicit turn metadata."""
    evidence = []
    workspace_open = False
    for turn in transcript:
        workspace = turn.get("workspace") or {}
        if turn.get("role") == "ai":
            if workspace or "question" in turn:
                workspace_open = bool(workspace)
            evidence.append(turn)
            continue
        if turn.get("kind") in {"draft", "clarification"} or workspace.get("draft"):
            continue
        if turn.get("kind") == "skip":
            workspace_open = False
        if workspace_open and not workspace and not turn.get("kind"):
            continue
        if workspace:
            workspace_open = False
            turn = {**turn, "text": workspace.get("content", "")}
        evidence.append(turn)
    return evidence


def _turn_questions(evidence, questions):
    """The planned question each candidate turn in `evidence` belongs to.

    Current turns carry their question index. Legacy turns don't, so they
    belong to the last question the interviewer was seen asking.
    """
    texts = [question["question_text"].casefold() for question in questions]

    def planned(index):
        return index if type(index) is int and 0 <= index < len(questions) else None

    current = 0
    mapping = {}
    for index, turn in enumerate(evidence):
        if turn.get("role") == "ai":
            asked = planned(turn.get("question", turn.get("for_question")))
            if asked is None:
                reply = turn.get("text", "").casefold()
                asked = next((i for i, text in enumerate(texts) if text and text in reply), None)
            if asked is not None:
                current = asked
            continue
        mapping[index] = planned(turn.get("question"))
        if mapping[index] is None:
            mapping[index] = current
    return mapping


def _question_status(evidence, turn_questions, answers, count):
    """answered / skipped (reached, but no assessable answer) / not_reached."""
    reached = set(turn_questions.values())
    for turn in evidence:
        index = turn.get("question", turn.get("for_question")) if turn.get("role") == "ai" else None
        if type(index) is int:
            reached.add(index)
    answered = {turn_questions[index] for index in answers}
    return {
        index: "answered" if index in answered else "skipped" if index in reached else "not_reached"
        for index in range(count)
    }


def _validated_score(value):
    if type(value) not in (int, float) or not 0 <= value <= 10 or not math.isfinite(value):
        raise ValueError("Invalid grading score")
    return value


def _validated_text(value, limit):
    if not isinstance(value, str) or not value.strip() or len(value) > limit:
        raise ValueError("Invalid grading text")
    return value.strip()


def _optional_text(value, limit):
    if value is None:
        return ""
    if not isinstance(value, str):
        raise ValueError("Invalid grading text")
    return value.strip()[:limit]


def _attach_rubrics(round_obj, questions):
    """Fill in tags and key points the plan snapshot lacks.

    An interview started before its questions' rubrics were generated has
    none in its plan. Take them from the round's current questions when the
    question and its ideal answer are unchanged since the snapshot.
    """
    if all(question.get("rubric_points") for question in questions):
        return questions
    ready = {}
    rows = round_obj.questions.filter(
        rubric_status=InterviewQuestion.RubricStatus.READY,
    ).values_list("question_text", "ideal_answer", "topic_tags", "rubric_points")
    for text, ideal, tags, points in rows:
        ready[(text.strip()[:MAX_QUESTION_CHARS], ideal[:MAX_RUBRIC_CHARS])] = (tags, points)
    attached = []
    for question in questions:
        match = None if question.get("rubric_points") else ready.get(
            (question["question_text"], question.get("ideal_answer", "")),
        )
        attached.append({**question, "topic_tags": match[0], "rubric_points": match[1]} if match else question)
    return attached


def _normalized_point(text):
    return " ".join(_normalize_for_check(str(text or "")).split())


def _aligned_points_covered(raw, points):
    """Indices of the question's key points the answer covered, or None when
    the checks can't be lined up with the points at all.

    The model copies each point next to its verdict, in order, which keeps
    the verdicts lined up with the points far better than citing indices.
    With one check per point they are read in order. Otherwise each point
    takes the check that copied its text; a point with none is not covered.
    """
    if not points:
        return []
    if not isinstance(raw, list):
        return None
    checks = [check for check in raw if isinstance(check, dict)]
    if len(raw) == len(points) and len(checks) == len(points):
        return [index for index, check in enumerate(checks) if check.get("covered") is True]
    texts = [_normalized_point(point) for point in points]
    used, covered, matched = set(), [], 0
    for index, text in enumerate(texts):
        for position, check in enumerate(checks):
            copied = _normalized_point(check.get("point"))
            if position in used or not copied or not text or not (copied == text or copied in text or text in copied):
                continue
            used.add(position)
            matched += 1
            if check.get("covered") is True:
                covered.append(index)
            break
    return covered if matched else None


def _check_question_grades(raw, status, answers, turn_questions, *, require_evidence, questions, only=None):
    """Validate the model's per-question grades one question at a time.

    Returns (grades, problems): the usable grades, and for each answered
    question without one, why (fed back to the model in a repair pass). A
    slip in one question no longer throws away the others. Citations of
    turns that aren't that question's own answers are dropped rather than
    rejected; in a recruiter assessment a score above 2 must still rest on
    at least one of them. `only` limits the check to those questions.
    """
    expected = {index for index, value in status.items() if value == "answered" and (only is None or index in only)}
    grades, problems = {}, {}
    for item in raw if isinstance(raw, list) else []:
        if not isinstance(item, dict):
            continue
        index = item.get("question")
        # Skipped and unreached questions are scored by the server, not the model.
        if type(index) is not int or index not in expected or index in grades:
            continue
        try:
            score = _validated_score(item.get("score"))
        except ValueError:
            problems[index] = '"score" must be an integer from 0 to 10.'
            continue
        refs = item.get("evidence_turns")
        refs = refs if isinstance(refs, list) else []
        own = list(dict.fromkeys(
            ref for ref in refs if type(ref) is int and ref in answers and turn_questions.get(ref) == index
        ))[:MAX_EVIDENCE_PER_QUESTION]
        if require_evidence and score > 2 and not own:
            problems[index] = (
                "it was scored above 2 without citing any turn_id of this question's own candidate answers "
                f"(valid: {sorted(ref for ref in answers if turn_questions.get(ref) == index)[:12]})."
            )
            continue
        points = questions[index].get("rubric_points") or []
        points_covered = _aligned_points_covered(item.get("key_point_checks"), points)
        if points_covered is None:
            problems[index] = f'"key_point_checks" must copy each of its {len(points)} key points, in order.'
            continue
        if points and len(points_covered) < len(points):
            # The prompt reserves 9-10 for answers covering every key point.
            score = min(score, MAX_SCORE_WITH_MISSED_POINT)
        grades[index] = {
            "score": score,
            "covered": _optional_text(item.get("covered"), 400),
            "missed": _optional_text(item.get("missed"), 400),
            "wrong": _optional_text(item.get("wrong_claims"), 400),
            "evidence": own,
            "points_covered": points_covered,
        }
        problems.pop(index, None)
    for index in expected - set(grades) - set(problems):
        problems[index] = 'it was missing from "questions": every answered question needs exactly one entry.'
    return grades, problems


def _lenient_text(value, limit):
    """Model prose, trimmed to `limit` at a sentence or word end; "" if absent."""
    if not isinstance(value, str):
        return ""
    text = value.strip()
    if len(text) <= limit:
        return text
    cut = text[:limit]
    end = max(cut.rfind(". "), cut.rfind(".\n"))
    return (cut[:end + 1] if end > limit // 2 else cut.rsplit(" ", 1)[0]).strip()


def _check_summary(result, *, detailed):
    """The interview-level part of a grade: dimension scores, feedback and,
    when `detailed`, topics and improvement areas. Returns (summary, problem);
    malformed topics or improvements are skipped, not fatal."""
    summary = {}
    for key in DIMENSION_FIELDS:
        try:
            summary[key] = _validated_score(result.get(key))
        except ValueError:
            return None, f'"{key}" must be an integer from 0 to 10.'
    summary["feedback"] = _lenient_text(result.get("feedback"), 2600)
    if not summary["feedback"]:
        return None, '"feedback" must be a 2-4 sentence summary.'
    if detailed:
        topics = []
        for topic in result.get("topics") if isinstance(result.get("topics"), list) else []:
            if not isinstance(topic, dict) or not _lenient_text(topic.get("name"), 120):
                continue
            try:
                score = _validated_score(topic.get("score"))
            except ValueError:
                continue
            topics.append({
                "name": _lenient_text(topic["name"], 120), "score": score,
                "note": _lenient_text(topic.get("note"), 600),
            })
        improvements = [
            {"area": _lenient_text(item.get("area"), 160), "suggestion": _lenient_text(item.get("suggestion"), 650)}
            for item in (result.get("improvement_areas") if isinstance(result.get("improvement_areas"), list) else [])
            if isinstance(item, dict) and _lenient_text(item.get("area"), 160) and _lenient_text(item.get("suggestion"), 650)
        ]
        summary["topics"] = topics[:6]
        summary["improvement_areas"] = improvements[:4]
    return summary, ""


def _grading_reply(messages, *, model, temperature, max_tokens):
    """One grading call, parsed as a JSON object. A fallback model that the
    provider rejects falls back to the default model."""
    try:
        raw = chat_completion(
            messages, model=model, max_tokens=max_tokens, temperature=temperature, timeout=GRADING_TIMEOUT,
            json_object=True,
        )
    except RuntimeError:
        if model == GRADING_MODEL:
            raise
        logger.warning("Fallback grading model %s failed; using %s", model, GRADING_MODEL)
        raw = chat_completion(
            messages, model=GRADING_MODEL, max_tokens=max_tokens, temperature=temperature,
            timeout=GRADING_TIMEOUT, json_object=True,
        )
    clean = raw.strip().removeprefix("```json").removeprefix("```").removesuffix("```").strip()
    result = json.loads(clean)
    if not isinstance(result, dict):
        raise ValueError("Invalid grading result")
    return result


def _prepare_grading(transcript, questions):
    evidence = _grading_evidence(transcript)
    answers = {
        index: turn["text"] for index, turn in enumerate(evidence)
        if turn.get("role") == "user" and turn.get("kind") not in {"skip", "no_response"}
        and _normalize_for_check(turn["text"]) not in _NON_ANSWER_PHRASES
    }
    turn_questions = _turn_questions(evidence, questions)
    status = _question_status(evidence, turn_questions, answers, len(questions))
    return evidence, answers, turn_questions, status


def _auto_question_grade(index, question, answers, turn_questions):
    """A zero-cost estimate for one answered question, from how much of its
    key points (or reference answer) the answers put into words. Only used
    when the AI grade could not be had, and always shown as automatic."""
    from apps.careers.practice import score_answer

    text = " ".join(answer for ref, answer in sorted(answers.items()) if turn_questions.get(ref) == index)
    points = question.get("rubric_points") or []
    covered = []
    for point_index, point in enumerate(points):
        result = score_answer(text, point)
        total = len(result["covered"]) + len(result["missing"])
        if total and len(result["covered"]) / total >= 0.5:
            covered.append(point_index)
    reference = " ".join([question.get("ideal_answer") or "", *points]).strip() or question["question_text"]
    score = score_answer(text, reference)["score"]
    if points:
        score = (score + 10 * len(covered) / len(points)) / 2
    # 9-10 needs a judgement of depth and precision that word overlap can't make.
    score = min(score, MAX_SCORE_WITH_MISSED_POINT)
    return {
        "score": int(round(score)), "covered": "", "missed": "", "wrong": "", "evidence": [],
        "points_covered": covered, "auto": True,
    }


def _question_results(questions, status, grades):
    results = []
    for index, question in enumerate(questions):
        grade = grades.get(index, {})
        row = {
            "index": index,
            "question": question["question_text"][:300],
            "type": question["question_type"],
            "status": status[index],
            "score": grade.get("score", 0 if status[index] == "skipped" else None),
            "covered": grade.get("covered", ""),
            "missed": grade.get("missed", ""),
            "wrong": grade.get("wrong", ""),
            "tags": list(question.get("topic_tags") or []),
        }
        if grade.get("auto"):
            row["auto"] = True
        points = question.get("rubric_points") or []
        if points and status[index] == "answered":
            covered = set(grade.get("points_covered", []))
            row["key_points"] = [{"point": point, "covered": i in covered} for i, point in enumerate(points)]
        results.append(row)
    return results


def _overall_score(results, *, strict):
    """Mean of the question scores, with a skipped question counted as 0.

    In a recruiter assessment (`strict`) a question never reached also counts
    as 0, so every candidate is measured against the whole question set. A
    practice interview is measured on the questions it reached.
    """
    counted = [result["score"] or 0 for result in results if strict or result["status"] != "not_reached"]
    return round(sum(counted) / len(counted), 1) if counted else 0


def _session_questions(session):
    round_obj = session.round
    questions = session.question_plan
    if not questions:
        round_obj, questions = _get_round_with_context(session.round_id)
    return _attach_rubrics(round_obj, questions) if questions else [NO_QUESTION_BANK]


def _is_assessment(session):
    return bool(session.round.role.company.organization_id or session.org_invite.exists())


def _grade_session(session, *, attempt=1, final=False):
    round_obj = session.round
    is_enterprise = _is_assessment(session)
    return grade_interview(
        questions=_session_questions(session),
        transcript=session.transcript,
        company_name=round_obj.role.company.name,
        role_title=round_obj.role.title,
        round_title=round_obj.title,
        assessment=is_enterprise,
        detailed=is_enterprise or has_insights(effective_plan(session.user)),
        attempt=attempt,
        # A recruiter must always get a result: on the last attempt, questions
        # the model still can't grade are estimated and the report says so.
        partial_ok=final and is_enterprise,
    )


def provisional_grade(session):
    """A recruiter interview's result when AI grading failed on every attempt:
    every answered question estimated by `_auto_question_grade`, marked
    provisional so the report says so and a retry can replace it. None for a
    practice interview, which keeps its error and the candidate's retry."""
    if not _is_assessment(session):
        return None
    questions = _session_questions(session)
    _, answers, turn_questions, status = _prepare_grading(session.transcript, questions)
    grades = {
        index: _auto_question_grade(index, questions[index], answers, turn_questions)
        for index, value in status.items() if value == "answered"
    }
    results = _question_results(questions, status, grades)
    return {
        "scores": {"overall": _overall_score(results, strict=True)},
        "feedback": (
            "AI grading could not be completed for this interview, so the score is an automatic estimate "
            "from how many of each question's key points the answers mention. Retry the AI assessment for "
            "a full report."
        ),
        "insights": {
            "questions": results,
            "provisional": {"auto_questions": len(grades), "reason": "ai_unavailable"},
        },
    }


def grade_interview(
    *, questions, transcript, company_name, role_title, round_title, assessment, detailed, attempt=1,
    partial_ok=False,
):
    """Grade one interview with the model and validate the result.

    No database access: `_grade_session` supplies the context, and the
    calibration command (`manage.py calibrate_grading`) calls this directly.
    `assessment` is a recruiter interview: stricter evidence rules, and
    unreached questions count as 0. Raises ValueError on an invalid reply.

    A short interview is graded in one call; a long one in batches of
    GRADE_BATCH_SIZE questions plus one summary call. Questions whose grade
    is unusable get one repair call that says what was wrong. A later
    `attempt` raises the temperature, and the last one uses the fallback
    model, so a retry doesn't repeat the same reply. With `partial_ok`,
    questions still ungraded after that are estimated (`_auto_question_grade`)
    and the result is marked provisional instead of failing.
    """
    is_enterprise = assessment
    evidence, answers, turn_questions, status = _prepare_grading(transcript, questions)
    if not answers:
        return {
            "scores": dict.fromkeys(SCORE_FIELDS, 0),
            "feedback": "No assessable answers were submitted for this interview.",
            "insights": {"questions": _question_results(questions, status, {})},
        }

    model = FALLBACK_GRADING_MODEL if attempt >= GRADING_ATTEMPTS else GRADING_MODEL
    temperature = 0 if attempt <= 1 else 0.3
    context = dict(
        transcript=evidence, company_name=company_name, role_title=role_title, round_title=round_title,
        questions=questions, question_status=status, turn_questions=turn_questions, detailed=detailed,
        require_evidence=is_enterprise,
    )

    def ask(part, only=None, corrections=None, max_tokens=4000):
        return _grading_reply(
            build_feedback_prompt(**context, part=part, only_questions=only, corrections=corrections),
            model=model, temperature=temperature, max_tokens=max_tokens,
        )

    def check(result, only=None):
        return _check_question_grades(
            result.get("questions"), status, answers, turn_questions, require_evidence=is_enterprise,
            questions=questions, only=only,
        )

    answered = sorted(index for index, value in status.items() if value == "answered")
    if len(answered) <= GRADE_BATCH_SIZE + 1:
        result = ask("all")
        grades, problems = check(result)
        summary, summary_problem = _check_summary(result, detailed=detailed)
    else:
        # The batches and the summary are independent calls: run them at once,
        # so a long interview takes about as long as a short one.
        batches = [answered[start:start + GRADE_BATCH_SIZE] for start in range(0, len(answered), GRADE_BATCH_SIZE)]
        with ThreadPoolExecutor(max_workers=len(batches) + 1) as pool:
            summary_reply = pool.submit(ask, "summary", max_tokens=2000)
            batch_replies = [pool.submit(ask, "questions", batch, max_tokens=3000) for batch in batches]
            grades, problems = {}, {}
            for batch, reply in zip(batches, batch_replies):
                batch_grades, batch_problems = check(reply.result(), batch)
                grades.update(batch_grades)
                problems.update(batch_problems)
            summary, summary_problem = _check_summary(summary_reply.result(), detailed=detailed)

    if problems:
        # One repair pass for just the questions that came back unusable.
        repaired, problems = check(ask("questions", sorted(problems), problems, max_tokens=3000), sorted(problems))
        grades.update(repaired)
    if summary is None:
        summary, summary_problem = _check_summary(ask("summary", max_tokens=2000), detailed=detailed)

    if problems and not partial_ok:
        first = min(problems)
        raise ValueError(f"Invalid question grades for {len(problems)} question(s); question {first}: {problems[first]}")
    for index in problems:
        grades[index] = _auto_question_grade(index, questions[index], answers, turn_questions)
    question_results = _question_results(questions, status, grades)
    overall = _overall_score(question_results, strict=is_enterprise)
    if summary is None:
        if not partial_ok:
            raise ValueError(f"Invalid grading summary: {summary_problem}")
        summary = {
            **dict.fromkeys(DIMENSION_FIELDS, overall),
            "feedback": "The AI could not write a summary for this interview. See the question-by-question results.",
            **({"topics": [], "improvement_areas": []} if detailed else {}),
        }
        problems = problems or {"summary": summary_problem}

    scores = {key: summary[key] for key in DIMENSION_FIELDS}
    scores["overall"] = overall

    quotes = []
    if is_enterprise:
        for index in sorted(grades):
            for ref in grades[index]["evidence"]:
                excerpt = answers[ref].strip()[:260]
                if excerpt not in quotes and len(quotes) < 8:
                    quotes.append(excerpt)

    insights = {"questions": question_results}
    if detailed:
        insights["topics"] = summary["topics"]
        insights["improvement_areas"] = summary["improvement_areas"]
    if quotes:
        insights["evidence"] = quotes
    if problems:
        insights["provisional"] = {
            "auto_questions": sum(1 for index in problems if type(index) is int), "reason": "partial",
        }

    return {"scores": scores, "feedback": summary["feedback"], "insights": insights}


class BeginInterviewView(APIView):
    """
    POST /api/interviews/<id>/begin/ — starts the clock on a session that is
    waiting for the candidate (see InterviewSession.awaiting_begin). Calling
    it again, or on a session that never waited, changes nothing.
    """

    permission_classes = [IsAuthenticated]
    throttle_classes = [InterviewThrottle]

    def post(self, request, session_id):
        from .scoring import abandon_if_invite_expired

        with transaction.atomic():
            try:
                session = InterviewSession.objects.select_for_update().get(pk=session_id, user=request.user)
            except InterviewSession.DoesNotExist:
                return Response({"detail": "Not found."}, status=404)
            if abandon_if_invite_expired(session):
                return Response({"detail": "This invite has expired.", "code": "invite_expired"}, status=410)
            if session.status != InterviewSession.Status.IN_PROGRESS:
                return Response({"detail": "Session is not in progress.", "code": "session_ended"}, status=409)
            if session.awaiting_begin:
                now = datetime.now(timezone.utc)
                session.awaiting_begin = False
                session.started_at = now
                session.deadline_at = now + timedelta(minutes=session.duration_minutes)
                session.save(update_fields=["awaiting_begin", "started_at", "deadline_at"])
        return Response(InterviewSessionSerializer(session).data)


class EndInterviewView(APIView):
    """Submit an interview for scoring. Repeated requests return the same job."""

    permission_classes = [IsAuthenticated]
    throttle_classes = [InterviewThrottle]

    def post(self, request, session_id):
        from .scoring import request_scoring

        serializer = EndInterviewInput(data=request.data)
        serializer.is_valid(raise_exception=True)
        try:
            session = request_scoring(session_id, request.user.pk, reason=serializer.validated_data["reason"])
        except InterviewSession.DoesNotExist:
            return Response({"detail": "Not found."}, status=404)
        if session.status not in (InterviewSession.Status.COMPLETED, InterviewSession.Status.SCORING):
            return Response({"detail": "Session cannot be ended."}, status=409)
        response_status = 200 if session.status == InterviewSession.Status.COMPLETED else 202
        return Response(InterviewSessionSerializer(session).data, status=response_status)


class ProgressView(APIView):
    """
    GET /api/interviews/progress/

    Aggregates a user's completed sessions into a progress-over-time view:
    score trendlines, momentum (recent rate of change), consistency
    (variance-based label), topic-level rollups, and per-company readiness.

    Free plan gets a minimal locked payload (just the raw overall-score
    history — capped at 2/month anyway) with `locked: true`, nudging
    upgrade. Paid plans (has_insights) get the full breakdown.
    """

    permission_classes = [IsAuthenticated]

    def get(self, request):
        user = request.user
        detailed = has_insights(effective_plan(user))

        sessions = list(
            InterviewSession.objects.filter(
                user=user, status=InterviewSession.Status.COMPLETED,
                round__role__company__organization__isnull=True, org_invite__isnull=True,
            )
            .select_related("round__role__company")
            .order_by("started_at")
        )

        history = [
            {
                "id": s.pk,
                "date": s.started_at.isoformat(),
                "company": s.round.role.company.name,
                "role": s.round.role.title,
                "round": s.round.title,
                "scores": s.scores or {},
                "time_expired": s.time_expired,
            }
            for s in sessions
        ]

        overall_series = [
            h["scores"].get("overall")
            for h in history
            if isinstance(h["scores"].get("overall"), (int, float))
        ]

        result = {
            "total_completed": len(history),
            "overall_trend": overall_series,
            "momentum": _momentum(overall_series),
            "consistency": _consistency_label(overall_series),
            "locked": not detailed,
        }

        if not detailed:
            result["history"] = [
                {
                    "date": h["date"],
                    "company": h["company"],
                    "overall": h["scores"].get("overall"),
                }
                for h in history
            ]
            return Response(result)

        dims = ["communication", "technical", "problem_solving", "overall"]
        result["dimension_trends"] = {
            d: [h["scores"].get(d) for h in history] for d in dims
        }
        result["history"] = history
        topics = candidate_topic_rollups(sessions)
        attach_practice_rounds(topics, effective_plan(user), [s.round_id for s in sessions])
        result["topics"] = public_topics(topics)
        result["companies"] = _company_rollups(history)

        return Response(result)


def _momentum(series, window=3):
    """Average change per session across the last `window` scores."""
    recent = series[-window:]
    if len(recent) < 2:
        return None
    diffs = [recent[i + 1] - recent[i] for i in range(len(recent) - 1)]
    return round(sum(diffs) / len(diffs), 2)


def _consistency_label(series, window=5):
    """Low variance across recent sessions = 'high' consistency, etc."""
    recent = series[-window:]
    if len(recent) < 2:
        return None
    mean = sum(recent) / len(recent)
    variance = sum((x - mean) ** 2 for x in recent) / len(recent)
    stdev = variance ** 0.5
    if stdev <= 0.75:
        return "high"
    if stdev <= 1.75:
        return "medium"
    return "low"


def _company_rollups(history):
    """Average overall score per company + a simple 'ready' flag (avg of
    last 3 attempts at that company is >= 7)."""
    company_map = {}
    for h in history:
        v = h["scores"].get("overall")
        if isinstance(v, (int, float)):
            company_map.setdefault(h["company"], []).append(v)

    companies = []
    for name, vals in company_map.items():
        avg = sum(vals) / len(vals)
        recent = vals[-3:]
        ready = len(recent) >= 3 and (sum(recent) / len(recent)) >= 7
        companies.append(
            {
                "company": name,
                "average": round(avg, 1),
                "attempts": len(vals),
                "ready": ready,
            }
        )
    companies.sort(key=lambda c: -c["average"])
    return companies


class RealInterviewReportListCreateView(APIView):
    """
    GET  /api/interviews/real-reports/?page= — list the authenticated user's own
         submitted real-interview reports (any plan — so a user who's since
         downgraded can still see the status of past submissions).
    POST /api/interviews/real-reports/ — submit a new report. Available to
         paid-plan (pro/premium/max) users only. Optionally shown right
         after a session completes (pass `session`), or filled on-demand
         from the dashboard at any time (omit `session`). Captures a real
         interview the candidate recently gave elsewhere — company, role,
         rounds, and topics — to feed the question-sourcing pipeline.
         A user may submit any number of reports over time; each one that
         an admin approves grants 5 bonus interview credits (see
         apps.interviews.admin). Separately, any literal questions the
         candidate reports being asked (rounds[].questions) become pending
         InterviewQuestion rows; once an admin verifies (approves) at least
         one of them, the submitter is granted 5 more bonus interviews,
         once per report — but only if they currently hold a paid plan
         (see apps.companies.admin.approve_questions).
    """

    permission_classes = [IsAuthenticated]

    def get(self, request):
        reports = RealInterviewReport.objects.filter(user=request.user).order_by("-created_at", "-pk")
        return Response(paginate(request.query_params, reports, lambda r: RealInterviewReportSerializer(r).data,
                                 page_size=5))

    def post(self, request):
        if not has_insights(effective_plan(request.user)):
            return Response(
                {"detail": "This form is available on Pro, Premium, and Max plans."},
                status=status.HTTP_403_FORBIDDEN,
            )

        serializer = RealInterviewReportSerializer(
            data=request.data,
            context={"request": request},
        )
        serializer.is_valid(raise_exception=True)
        serializer.save()
        return Response(serializer.data, status=status.HTTP_201_CREATED)
