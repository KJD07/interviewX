import json
import logging
import math
import random
from uuid import UUID
from datetime import datetime, timedelta, timezone

from django.contrib.auth import get_user_model
from django.core.exceptions import RequestDataTooBig
from django.db import transaction
from django.db.models import Exists, OuterRef
from rest_framework import status
from rest_framework.parsers import JSONParser
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.companies.models import Round
from apps.subscriptions.plans import (
    effective_monthly_limit,
    effective_plan,
    has_insights,
    plan_limit_message,
)
from core.openrouter_client import (
    build_feedback_prompt,
    build_interviewer_turn_prompt,
    chat_completion,
)

from .engine import (
    FALLBACK_CLARIFICATION,
    MAX_CLARIFICATIONS,
    MAX_FOLLOW_UPS,
    MAX_NUDGES,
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
    deadline = session.deadline_at or session.started_at + timedelta(minutes=session.duration_minutes)
    return (deadline - datetime.now(timezone.utc)).total_seconds()


# ── existing CRUD views (unchanged) ──────────────────────────────────────────

class InterviewSessionListCreateView(APIView):
    """
    GET  /api/interviews/  — list the authenticated user's sessions (flat).
    """

    permission_classes = [IsAuthenticated]

    def get(self, request):
        sessions = InterviewSession.objects.filter(
            user=request.user, round__role__company__organization__isnull=True, org_invite__isnull=True,
        ).select_related(
            "round", "round__role", "round__role__company"
        ).defer("transcript", "feedback", "insights").order_by("-started_at")
        serializer = InterviewSessionListSerializer(sessions, many=True)
        return Response(serializer.data)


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
    "no clue", "no comment", "n/a", "na", "no response",
}


def _normalize_for_check(text: str) -> str:
    return "".join(ch for ch in text.strip().lower() if ch.isalnum() or ch.isspace()).strip()


def _analyze_candidate_engagement(transcript: list[dict]) -> dict:
    """
    Deterministically measure how much the candidate actually engaged with
    the interview, independent of the LLM grader. Used to (a) give the LLM
    hard numbers to anchor its scoring against, and (b) clamp the final
    scores as a hard guardrail so a blank/non-attempt interview can never
    surface a misleadingly generous mid-range score.
    """
    candidate_turns = [t for t in transcript if t.get("role") == "user"]
    total_turns = len(candidate_turns)

    word_counts = [len(t.get("text", "").split()) for t in candidate_turns]
    total_words = sum(word_counts)

    non_answer_count = sum(
        1 for t in candidate_turns
        if _normalize_for_check(t.get("text", "")) in _NON_ANSWER_PHRASES
    )
    # Also count answers that are just a couple of throwaway words (e.g. "idk lol")
    trivial_count = sum(1 for wc in word_counts if wc <= 2)

    substantive_turns = max(total_turns - max(non_answer_count, trivial_count), 0)
    substantive_ratio = (substantive_turns / total_turns) if total_turns else 0.0

    summary_lines = [
        f"- Candidate turns: {total_turns}",
        f"- Total words typed/spoken by candidate across all answers: {total_words}",
        f"- Non-answers (blank, 'I don't know', 'skip', etc.): {non_answer_count}/{total_turns}",
        f"- Turns with 2 words or fewer: {trivial_count}/{total_turns}",
        f"- Estimated substantive answers: {substantive_turns}/{total_turns}",
    ]

    return {
        "total_turns": total_turns,
        "total_words": total_words,
        "non_answer_count": non_answer_count,
        "trivial_count": trivial_count,
        "substantive_ratio": substantive_ratio,
        "summary_text": "\n".join(summary_lines),
    }


def _clamp_scores_to_engagement(scores: dict, engagement: dict) -> dict:
    """
    Hard guardrail: if the candidate barely engaged at all, cap every score
    low regardless of what the LLM returned. This protects against LLM
    leniency (e.g. defaulting to a "neutral" 5-6 out of politeness) when
    there is nothing to actually evaluate.
    """
    total_turns = engagement["total_turns"]
    if total_turns == 0:
        return {k: 0 for k in scores}

    # No real engagement at all -> hard clamp near zero.
    if engagement["total_words"] == 0 or engagement["non_answer_count"] == total_turns:
        cap = 1
    # Almost everything was a non-answer or trivial throwaway -> very low cap.
    elif engagement["substantive_ratio"] <= 0.2:
        cap = 2
    elif engagement["substantive_ratio"] <= 0.4:
        cap = 4
    else:
        cap = 10  # no clamp needed

    if cap == 10:
        return scores
    return {k: min(v, cap) if isinstance(v, (int, float)) else v for k, v in scores.items()}


SCORE_FIELDS = ("communication", "technical", "problem_solving", "overall")


def _grading_evidence(transcript):
    """Only submitted work counts. Legacy sessions may lack explicit turn metadata."""
    evidence = []
    workspace_open = False
    for turn in transcript:
        workspace = turn.get("workspace") or {}
        if turn.get("role") == "ai":
            workspace_open = workspace_open or bool(workspace)
            evidence.append(turn)
            continue
        if turn.get("kind") in {"draft", "clarification", "skip"} or workspace.get("draft"):
            if turn.get("kind") == "skip":
                workspace_open = False
            continue
        if workspace_open and not workspace and not turn.get("kind"):
            continue
        if workspace:
            workspace_open = False
            turn = {**turn, "text": workspace.get("content", "")}
        evidence.append(turn)
    return evidence


def _validated_score(value):
    if type(value) not in (int, float) or not 0 <= value <= 10 or not math.isfinite(value):
        raise ValueError("Invalid grading score")
    return value


def _validated_text(value, limit):
    if not isinstance(value, str) or not value.strip() or len(value) > limit:
        raise ValueError("Invalid grading text")
    return value.strip()


def _grade_session(session):
    round_obj = session.round
    questions = session.question_plan
    if not questions:
        round_obj, questions = _get_round_with_context(session.round_id)
    is_enterprise = bool(round_obj.role.company.organization_id or session.org_invite.exists())
    detailed = is_enterprise or has_insights(effective_plan(session.user))
    evidence = _grading_evidence(session.transcript)
    engagement = _analyze_candidate_engagement(evidence)
    if engagement["total_turns"] == 0:
        return {
            "scores": dict.fromkeys(SCORE_FIELDS, 0),
            "feedback": "No answers were submitted for this interview.",
            "insights": {},
        }

    messages = build_feedback_prompt(
        transcript=evidence,
        company_name=round_obj.role.company.name,
        role_title=round_obj.role.title,
        round_title=round_obj.title,
        questions=questions,
        detailed=detailed,
        engagement_summary=engagement["summary_text"],
        require_evidence=is_enterprise,
    )
    raw = chat_completion(messages, max_tokens=1600, temperature=0)
    clean = raw.strip().removeprefix("```json").removeprefix("```").removesuffix("```").strip()
    result = json.loads(clean)
    if not isinstance(result, dict):
        raise ValueError("Invalid grading result")
    scores = {key: _validated_score(result.get(key)) for key in SCORE_FIELDS}
    quotes = []
    if is_enterprise and any(score > 2 for score in scores.values()):
        quotes = result.get("evidence")
        answers = [turn["text"] for turn in evidence if turn.get("role") == "user"]
        if not isinstance(quotes, list) or not 1 <= len(quotes) <= 8:
            raise ValueError("Missing grading evidence")
        for quote in quotes:
            quote = _validated_text(quote, 260)
            if len(quote) < 8 or not any(quote in answer for answer in answers):
                raise ValueError("Grading cited text the candidate did not submit")

    scores_before_clamp = dict(scores)
    scores = _clamp_scores_to_engagement(scores, engagement)
    was_clamped = scores != scores_before_clamp

    feedback_text = _validated_text(result.get("feedback"), 2600)
    if was_clamped and engagement["total_words"] == 0:
        feedback_text = (
            "No answers were provided during this interview, so no real assessment "
            "of your skills could be made. Try the interview again and answer each "
            "question — even a partial or uncertain attempt is scored far better "
            "than no answer at all."
        )
    elif was_clamped:
        feedback_text = (
            (feedback_text + " " if feedback_text else "")
            + "Note: most questions received little to no substantive answer, "
            "so scores reflect that limited engagement rather than technical ability alone."
        )

    insights = {}
    if detailed:
        raw_topics = result.get("topics", [])
        raw_improvements = result.get("improvement_areas", [])
        if not isinstance(raw_topics, list) or not isinstance(raw_improvements, list):
            raise ValueError("Invalid grading insights")
        cap = max(scores.values()) if was_clamped else 10
        topics = [
            {
                "name": _validated_text(topic["name"], 120),
                "score": min(_validated_score(topic["score"]), cap),
                "note": _validated_text(topic["note"], 600),
            }
            for topic in raw_topics[:6]
        ]
        improvement_areas = [
            {
                "area": _validated_text(item["area"], 160),
                "suggestion": _validated_text(item["suggestion"], 650),
            }
            for item in raw_improvements[:4]
        ]
        insights = {
            "topics": topics,
            "improvement_areas": improvement_areas,
            **({"evidence": quotes} if quotes else {}),
        }

    return {"scores": scores, "feedback": feedback_text, "insights": insights}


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
        result["topics"] = _topic_rollups(sessions)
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


def _topic_rollups(sessions):
    """Average + recent trend per topic name, across all sessions that had
    detailed insights. Sorted weakest-first so it doubles as a
    'what to practice next' list."""
    topic_map = {}
    for s in sessions:
        for t in (s.insights or {}).get("topics", []):
            name = (t or {}).get("name")
            score = (t or {}).get("score")
            if not name or not isinstance(score, (int, float)):
                continue
            topic_map.setdefault(name, []).append(score)

    topics = [
        {
            "name": name,
            "average": round(sum(vals) / len(vals), 1),
            "attempts": len(vals),
            "trend": vals[-3:],
        }
        for name, vals in topic_map.items()
    ]
    topics.sort(key=lambda t: t["average"])
    return topics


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
    GET  /api/interviews/real-reports/ — list the authenticated user's own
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
        reports = RealInterviewReport.objects.filter(user=request.user)
        serializer = RealInterviewReportSerializer(reports, many=True)
        return Response(serializer.data)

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
