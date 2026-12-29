import csv
import io
import logging
import random
from uuid import uuid4

from django import forms
from django.db import transaction
from django.db.models import Count, F, FloatField, Q
from django.db.models.fields.json import KeyTextTransform, KeyTransform
from django.db.models.functions import Cast, Lower
from django.http import HttpResponse
from django.utils import timezone
from django.utils.text import slugify
from rest_framework import serializers, status
from rest_framework.exceptions import NotFound, PermissionDenied
from rest_framework.parsers import FormParser, MultiPartParser
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.throttling import ScopedRateThrottle
from rest_framework.views import APIView

from apps.careers import talent

from apps.companies.models import Role, Round
from apps.interviews.engine import opening_turn, response_for_turn
from apps.interviews.models import InterviewSession
from apps.interviews.serializers import InterviewSessionSerializer
from apps.interviews.scoring import WORKER_GRACE, abandon_if_invite_expired, rescue_stalled_scoring, scoring_runs_inline
from apps.interviews.throttles import InterviewThrottle
from apps.interviews.topics import round_topic_rollups
from apps.interviews.views import (
    MAX_INTERVIEW_MINUTES,
    MIN_INTERVIEW_MINUTES,
    _get_round_with_context,
    _now_iso,
)
from core.paging import paginate, requested_page_size
from core.read_cache import (
    get_cached_enterprise_dashboard_aggregates,
    invalidate_enterprise_dashboard_cache,
    set_cached_enterprise_dashboard_aggregates,
)

from .dashboard import interview_table_columns, invite_dashboard_counts, invite_series, recent_activity
from .emails import send_candidate_invite_email
from .imports import OrgImportError, get_or_create_org_company, import_org_questions
from .invite_list import filter_and_sort
from .models import Organization, OrgCandidateInvite, OrganizationMember, ProctoringEvent
from .serializers import (
    OrganizationSerializer,
    OrgCandidateInviteListSerializer,
    OrgCandidateInviteSerializer,
    OrgRoleSerializer,
    ProctoringEventSerializer,
)

logger = logging.getLogger(__name__)
MAX_BULK_INVITES = 2000
# Most invites the list's ?ids= filter takes in one request (rows a recruiter's
# page polls while they are live or being scored).
MAX_POLLED_INVITES = 200

# Clips are short, triggered captures (up to 15s from the flagged moment),
# not full-session recordings — this cap just guards against a
# runaway/misbehaving client.
MAX_PROCTORING_CLIP_BYTES = 15 * 1024 * 1024
# Ceilings on what one interview session may store (abuse guard, far above
# what a real proctored interview produces).
MAX_PROCTORING_EVENTS_PER_SESSION = 2000
MAX_PROCTORING_CLIPS_PER_SESSION = 150


class UploadQuestionsForm(forms.Form):
    file = forms.FileField()


def _normalize_candidate_email(email: str) -> str:
    return email.strip().lower()


def _reserve_candidate_quota(organization_id, emails):
    """Serialize seat accounting with invite creation for an organization."""
    organization = Organization.objects.select_for_update().get(pk=organization_id)
    if not organization.is_covered:
        return False
    emails = {_normalize_candidate_email(email) for email in emails}
    existing = set(
        organization.invites.annotate(normalized_email=Lower("candidate_email"))
        .filter(normalized_email__in=emails).values_list("normalized_email", flat=True)
    )
    new_seats = len(emails - existing)
    if organization.candidates_used + new_seats > organization.candidate_quota:
        return False
    if new_seats:
        organization.candidates_used += new_seats
        organization.save(update_fields=["candidates_used"])
    return True


def _parse_invite_ids(raw):
    """The invite list's ?ids= filter: None when absent, False when malformed
    or too long, else the list of ids."""
    if raw is None:
        return None
    parts = [part.strip() for part in raw.split(",") if part.strip()]
    if not parts or len(parts) > MAX_POLLED_INVITES or not all(part.isdigit() and len(part) <= 18 for part in parts):
        return False
    return [int(part) for part in parts]


def _get_membership(user):
    """A user's org membership, or None. v1 assumes one org per admin user —
    see OrganizationMember docstring for why this is a separate join model
    rather than a FK directly on User."""
    return (
        OrganizationMember.objects.select_related("organization")
        .filter(user=user)
        .first()
    )


class OrgDashboardView(APIView):
    """GET /api/enterprise/dashboard/ — the requesting user's org, quota
    usage, question-bank summary, weekly invite counts, and a recent-activity
    feed. 404s (not 403) for non-members so an org's existence isn't leaked
    to accounts outside it."""

    permission_classes = [IsAuthenticated]

    def get(self, request):
        membership = _get_membership(request.user)
        if membership is None:
            return Response({"detail": "Not a member of any organization."}, status=status.HTTP_404_NOT_FOUND)

        organization = membership.organization
        company = get_or_create_org_company(organization)
        roles = Role.objects.filter(company=company).prefetch_related("rounds__questions")

        aggregates = get_cached_enterprise_dashboard_aggregates(organization.pk)
        if aggregates is None:
            aggregates = {
                "invite_counts": invite_dashboard_counts(organization),
                "invite_series": invite_series(organization),
                "recent_activity": recent_activity(organization),
            }
            set_cached_enterprise_dashboard_aggregates(organization.pk, aggregates)

        return Response(
            {
                "organization": OrganizationSerializer(organization).data,
                "role": membership.role,
                "question_bank": OrgRoleSerializer(roles, many=True).data,
                "interview_columns": interview_table_columns(organization),
                **aggregates,
            }
        )


class OrgTopicInsightsView(APIView):
    """GET /api/enterprise/topic-insights/ — for each round, the topics its
    finished candidates score lowest on, from the per-question grades. A topic
    appears once at least two candidates have been graded on it."""

    permission_classes = [IsAuthenticated]

    def get(self, request):
        membership = _get_membership(request.user)
        if membership is None:
            return Response({"detail": "Not a member of any organization."}, status=status.HTTP_404_NOT_FOUND)
        sessions = (
            InterviewSession.objects.filter(
                org_invite__organization=membership.organization,
                status=InterviewSession.Status.COMPLETED,
                # An automatic estimate would skew the weak-topic rollups.
                scoring_provisional=False,
            )
            .select_related("round__role")
            .only("id", "round_id", "insights", "round__title", "round__role__title")
        )
        return Response({"rounds": round_topic_rollups(sessions)})


class OrgQuestionTemplateView(APIView):
    """GET /api/enterprise/question-bank/template/ — downloadable .xlsx with the
    expected upload columns and one example row."""

    permission_classes = [IsAuthenticated]

    def get(self, request):
        membership = _get_membership(request.user)
        if membership is None:
            return Response({"detail": "Not a member of any organization."}, status=status.HTTP_404_NOT_FOUND)

        from openpyxl import Workbook

        from .imports import REQUIRED_COLUMNS

        workbook = Workbook()
        sheet = workbook.active
        sheet.title = "Question bank"
        sheet.append(REQUIRED_COLUMNS)
        sheet.append([
            "Software Engineer",
            "Technical Screen",
            "technical",
            "Explain the difference between a stack and a queue.",
            "conceptual",
            "A stack is LIFO; a queue is FIFO.",
        ])

        buffer = io.BytesIO()
        workbook.save(buffer)
        buffer.seek(0)
        response = HttpResponse(
            buffer.getvalue(),
            content_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        )
        response["Content-Disposition"] = 'attachment; filename="evalulabs-question-bank-template.xlsx"'
        return response


class OrgQuestionUploadView(APIView):
    """POST /api/enterprise/question-bank/upload/ — self-serve CSV/XLSX/JSON
    upload of an org's own question bank (see apps.enterprise.imports).
    Admin-assisted upload of the same file shape is the launch-day fallback,
    done directly through Django admin rather than a separate endpoint."""

    permission_classes = [IsAuthenticated]
    parser_classes = [MultiPartParser, FormParser]

    def post(self, request):
        membership = _get_membership(request.user)
        if membership is None:
            return Response({"detail": "Not a member of any organization."}, status=status.HTTP_404_NOT_FOUND)

        form = UploadQuestionsForm(request.POST, request.FILES)
        if not form.is_valid() or not form.cleaned_data.get("file"):
            return Response({"detail": "A file is required."}, status=status.HTTP_400_BAD_REQUEST)

        try:
            result = import_org_questions(membership.organization, form.cleaned_data["file"])
        except OrgImportError as exc:
            return Response({"detail": str(exc)}, status=status.HTTP_400_BAD_REQUEST)

        return Response(
            {
                "rows_seen": result.rows_seen,
                "rows_skipped": result.rows_skipped,
                "skipped_examples": result.skipped_examples,
                "roles_created": result.roles_created,
                "rounds_created": result.rounds_created,
                "questions_created": result.questions_created,
                "questions_skipped_duplicate": result.questions_skipped_duplicate,
            },
            status=status.HTTP_201_CREATED,
        )


class OrgCandidateInviteListCreateView(APIView):
    """
    GET /api/enterprise/invites/?page=&page_size=&stage=&decision=&q=&sort= —
    one page of this org's candidate invites, without feedback/insights (see
    OrgCandidateInviteDetailView); filters and sorts are in invite_list.py.
    `total` and `shortlist_counts` (selected, finished candidates per round)
    cover the whole organization, whatever the filters.
    ?ids=1,2,3 instead returns just those invites as a bare list, for polling
    the few rows that are still live or being scored.
    POST /api/enterprise/invites/ — create one, body {round, candidate_email, expires_at}.
    """

    permission_classes = [IsAuthenticated]

    def get(self, request):
        membership = _get_membership(request.user)
        if membership is None:
            return Response({"detail": "Not a member of any organization."}, status=status.HTTP_404_NOT_FOUND)
        ids = _parse_invite_ids(request.query_params.get("ids"))
        if ids is False:
            return Response(
                {"ids": f"Give up to {MAX_POLLED_INVITES} comma-separated invite ids."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        org_invites = OrgCandidateInvite.objects.filter(organization=membership.organization)
        invites = (org_invites if ids is None else org_invites.filter(pk__in=ids)).select_related(
            "round__role", "session"
        ).defer(
            "session__transcript", "session__question_plan", "session__feedback", "session__insights",
        )
        # A candidate may close the page immediately after submission. Let the
        # recruiter list recover one overdue job per poll if the worker is down.
        overdue = org_invites.filter(
            session__status=InterviewSession.Status.SCORING, session__scoring_error="",
            session__scoring_available_at__lte=timezone.now() - WORKER_GRACE,
        ).order_by("session__scoring_available_at", "pk").values_list("session_id", flat=True).first()
        if overdue is not None:
            rescue_stalled_scoring(overdue)
        if ids is not None:
            return Response(OrgCandidateInviteListSerializer(invites, many=True).data)
        params = request.query_params
        shortlist = org_invites.filter(
            decision=OrgCandidateInvite.Decision.SELECTED, session__status=InterviewSession.Status.COMPLETED,
        )
        return Response({
            **paginate(params, filter_and_sort(invites, params), lambda i: OrgCandidateInviteListSerializer(i).data,
                       page_size=requested_page_size(params, 25)),
            "total": org_invites.count(),
            "shortlist_counts": dict(shortlist.order_by().values_list("round_id").annotate(n=Count("pk"))),
        })

    def post(self, request):
        membership = _get_membership(request.user)
        if membership is None:
            return Response({"detail": "Not a member of any organization."}, status=status.HTTP_404_NOT_FOUND)

        # Only rounds under this org's own company are valid targets — a
        # PrimaryKeyRelatedField alone can't scope its queryset per-request,
        # so cross-org membership is rejected in the serializer's
        # validate_round instead (see OrgCandidateInviteSerializer).
        round_id = request.data.get("round")
        if type(round_id) is not int or not 0 < round_id < 2**63:
            return Response({"round": "Round not found."}, status=400)
        try:
            round_obj = Round.objects.select_related("role__company").get(pk=round_id)
        except (Round.DoesNotExist, ValueError, TypeError):
            return Response({"round": "Round not found."}, status=status.HTTP_400_BAD_REQUEST)
        if round_obj.role.company.organization_id != membership.organization_id:
            return Response(
                {"round": "This round doesn't belong to your organization."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        organization = membership.organization
        serializer = OrgCandidateInviteSerializer(
            data=request.data, context={"organization": organization}
        )
        serializer.is_valid(raise_exception=True)
        candidate_email = _normalize_candidate_email(serializer.validated_data["candidate_email"])
        inline = scoring_runs_inline()
        with transaction.atomic():
            if not _reserve_candidate_quota(organization.pk, [candidate_email]):
                return Response({"detail": "Candidate quota or organization access is unavailable."}, status=403)
            invite = serializer.save(
                organization=organization, candidate_email=candidate_email,
                email_available_at=None if inline else timezone.now(),
            )
        if inline:
            send_candidate_invite_email(invite)
        invalidate_enterprise_dashboard_cache(organization.pk)
        return Response(serializer.data, status=status.HTTP_201_CREATED)


class OrgCandidateInviteBulkCreateView(APIView):
    """
    POST /api/enterprise/invites/bulk/ — create many invites at once.
    Body: {round, candidate_emails: string[], expires_at}.
    """

    permission_classes = [IsAuthenticated]

    def post(self, request):
        membership = _get_membership(request.user)
        if membership is None:
            return Response({"detail": "Not a member of any organization."}, status=status.HTTP_404_NOT_FOUND)

        round_id = request.data.get("round")
        if type(round_id) is not int or not 0 < round_id < 2**63:
            return Response({"round": "Round not found."}, status=400)
        raw_emails = request.data.get("candidate_emails") or []
        expires_at = request.data.get("expires_at")

        if not isinstance(raw_emails, list) or not raw_emails:
            return Response(
                {"candidate_emails": "Provide a non-empty list of email addresses."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        if not expires_at:
            return Response({"expires_at": "This field is required."}, status=status.HTTP_400_BAD_REQUEST)

        try:
            round_obj = Round.objects.select_related("role__company").get(pk=round_id)
        except (Round.DoesNotExist, ValueError, TypeError):
            return Response({"round": "Round not found."}, status=status.HTTP_400_BAD_REQUEST)
        if round_obj.role.company.organization_id != membership.organization_id:
            return Response(
                {"round": "This round doesn't belong to your organization."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        if len(raw_emails) > MAX_BULK_INVITES:
            return Response({"candidate_emails": f"Maximum {MAX_BULK_INVITES} addresses per batch."}, status=400)
        try:
            expiry = serializers.DateTimeField().run_validation(expires_at)
        except serializers.ValidationError as exc:
            return Response({"expires_at": exc.detail}, status=400)
        if expiry <= timezone.now():
            return Response({"expires_at": "Choose a future expiry date."}, status=400)

        errors = []
        valid_emails = set()
        email_field = serializers.EmailField(max_length=254)
        for raw in raw_emails:
            if not isinstance(raw, str):
                errors.append({"email": "", "errors": {"candidate_email": ["Enter a valid email address."]}})
                continue
            try:
                valid_emails.add(_normalize_candidate_email(email_field.run_validation(raw)))
            except serializers.ValidationError as exc:
                errors.append({"email": raw[:254], "errors": {"candidate_email": exc.detail}})
        if not valid_emails:
            return Response({"detail": "No invites were created.", "errors": errors}, status=400)

        organization = membership.organization
        # Delivery can take minutes for a large campaign. Persist the outbox
        # entry in the same row as the invitation and let workers deliver it.
        delivery_at = timezone.now()
        with transaction.atomic():
            if not _reserve_candidate_quota(organization.pk, valid_emails):
                return Response({"detail": "Insufficient candidate quota or organization access."}, status=403)
            created = OrgCandidateInvite.objects.bulk_create([
                OrgCandidateInvite(
                    organization=organization, round=round_obj, candidate_email=email,
                    expires_at=expiry, email_available_at=delivery_at,
                )
                for email in sorted(valid_emails)
            ], batch_size=250)

        invalidate_enterprise_dashboard_cache(organization.pk)
        return Response(
            {
                "created": OrgCandidateInviteSerializer(created, many=True).data,
                "created_count": len(created),
                "errors": errors,
            },
            status=status.HTTP_201_CREATED,
        )


class OrgCandidateInviteDetailView(APIView):
    """GET /api/enterprise/invites/<id>/ — one invite with its AI feedback and
    insights, loaded when the recruiter expands that row."""

    permission_classes = [IsAuthenticated]

    def get(self, request, invite_id):
        membership = _get_membership(request.user)
        if membership is None:
            return Response({"detail": "Not found."}, status=status.HTTP_404_NOT_FOUND)
        invite = (
            OrgCandidateInvite.objects.filter(pk=invite_id, organization_id=membership.organization_id)
            .select_related("round__role", "session")
            .defer("session__transcript", "session__question_plan")
            .first()
        )
        if invite is None:
            return Response({"detail": "Not found."}, status=status.HTTP_404_NOT_FOUND)
        return Response(OrgCandidateInviteSerializer(invite).data)


class OrgInviteDecisionView(APIView):
    """PATCH /api/enterprise/invites/<id>/decision/ — body {"decision":
    "selected" | "rejected" | ""}. The recruiter's hiring call on a finished,
    scored interview; "" clears it. Records which member decided. Returns the
    invite as a table row (OrgCandidateInviteListSerializer)."""

    permission_classes = [IsAuthenticated]

    def patch(self, request, invite_id):
        membership = _get_membership(request.user)
        if membership is None:
            return Response({"detail": "Not found."}, status=status.HTTP_404_NOT_FOUND)
        decision = request.data.get("decision")
        if decision not in ("", *OrgCandidateInvite.Decision.values):
            return Response(
                {"decision": "Use \"selected\", \"rejected\" or \"\" to clear."}, status=status.HTTP_400_BAD_REQUEST,
            )
        invite = (
            OrgCandidateInvite.objects.filter(pk=invite_id, organization_id=membership.organization_id)
            .select_related("round__role", "session")
            .defer("session__transcript", "session__question_plan", "session__feedback", "session__insights")
            .first()
        )
        if invite is None:
            return Response({"detail": "Not found."}, status=status.HTTP_404_NOT_FOUND)
        if not invite.session_id or invite.session.status != InterviewSession.Status.COMPLETED:
            return Response(
                {"detail": "Only a finished, scored interview can be selected or rejected."}, status=status.HTTP_409_CONFLICT,
            )
        invite.decision = decision
        invite.decided_by = request.user if decision else None
        invite.save(update_fields=["decision", "decided_by"])
        return Response(OrgCandidateInviteListSerializer(invite).data)


def _csv_safe(value):
    """Spreadsheet apps run a cell starting with = + - @ (or tab/CR) as a
    formula. Topic names come from the AI grader, so prefix those with ' ."""
    text = "" if value is None else str(value)
    return "'" + text if text[:1] in ("=", "+", "-", "@", "\t", "\r") else text


def _topic_names(topics, questions):
    """Names from the grader's topics, else the question tags (the report's
    "By topic"), de-duplicated in order. No scores: the CSV lists topics only."""
    names = [t.get("name") for t in topics or [] if isinstance(t, dict)]
    if not any(names):
        names = [tag for q in questions or [] if isinstance(q, dict) for tag in q.get("tags") or []]
    seen, ordered = set(), []
    for name in names:
        if isinstance(name, str) and name.strip() and name.strip().lower() not in seen:
            seen.add(name.strip().lower())
            ordered.append(name.strip())
    return ordered


class OrgShortlistExportView(APIView):
    """GET /api/enterprise/invites/export/?round=<id> — the shortlist as CSV:
    every Selected, finished interview (optionally one round's), with candidate
    email, round, overall score and topics covered.

    Built here, not in the browser: the table's list carries no insights, and
    the server is the one place that sees every selected candidate. Reads only
    insights→topics and scores→overall (Postgres JSON lookups), never the whole
    report; no model is called. Sizes are bounded by candidate quotas, so the
    file is built in memory (a few hundred KB for thousands of rows)."""

    permission_classes = [IsAuthenticated]
    throttle_classes = [ScopedRateThrottle]
    throttle_scope = "enterprise_export"

    def get(self, request):
        membership = _get_membership(request.user)
        if membership is None:
            return Response({"detail": "Not a member of any organization."}, status=status.HTTP_404_NOT_FOUND)
        round_param = request.query_params.get("round")
        if round_param is not None and not (round_param.isdigit() and len(round_param) <= 18):
            return Response({"round": "Give a round id."}, status=status.HTTP_400_BAD_REQUEST)

        organization = membership.organization
        selected = OrgCandidateInvite.objects.filter(
            organization=organization,
            decision=OrgCandidateInvite.Decision.SELECTED,
            session__status=InterviewSession.Status.COMPLETED,
        )
        round_obj = None
        if round_param is not None:
            # Only this organization's rounds; its name also goes in the file name.
            round_obj = (
                Round.objects.select_related("role")
                .filter(pk=int(round_param), role__company__organization_id=organization.pk)
                .first()
            )
            if round_obj is None:
                return Response({"round": "Round not found."}, status=status.HTTP_404_NOT_FOUND)
            selected = selected.filter(round_id=round_obj.pk)
        rows = list(
            selected.annotate(
                overall=Cast(KeyTextTransform("overall", "session__scores"), FloatField()),
                topics=KeyTransform("topics", "session__insights"),
                role_title=F("round__role__title"),
                round_title=F("round__title"),
            )
            .order_by("role_title", "round_title", F("overall").desc(nulls_last=True), "candidate_email")
            .values("pk", "candidate_email", "role_title", "round_title", "overall", "topics", "session__scoring_provisional")
            .iterator(chunk_size=500)
        )
        # Question tags only for rows whose grader topics are empty (rare), so
        # the whole question-by-question report is never read for the rest.
        needs_tags = [row["pk"] for row in rows if not row["topics"]]
        tags = dict(
            OrgCandidateInvite.objects.filter(pk__in=needs_tags)
            .annotate(questions=KeyTransform("questions", "session__insights"))
            .values_list("pk", "questions")
        ) if needs_tags else {}

        buffer = io.StringIO()
        buffer.write("\ufeff")  # BOM: Excel then reads the file as UTF-8.
        writer = csv.writer(buffer)
        writer.writerow(["Candidate email", "Round", "Overall score", "Topics covered"])
        for row in rows:
            overall = row["overall"]
            writer.writerow([
                _csv_safe(row["candidate_email"]),
                _csv_safe(f"{row['role_title']} — {row['round_title']}"),
                "" if overall is None else f"{overall:g}" + (" (provisional)" if row["session__scoring_provisional"] else ""),
                _csv_safe("; ".join(_topic_names(row["topics"], tags.get(row["pk"])))),
            ])

        # <org>-shortlist[-<role>-<round>]-<YYYY-MM-DD>.csv, e.g.
        # evalulabs-demo-shortlist-backend-engineer-system-design-2026-12-15.csv
        parts = [slugify(organization.name) or "organization", "shortlist"]
        if round_obj is not None:
            parts.append(slugify(f"{round_obj.role.title} {round_obj.title}") or f"round-{round_obj.pk}")
        filename = f"{'-'.join(parts)}-{timezone.localdate():%Y-%m-%d}.csv"
        response = HttpResponse(buffer.getvalue(), content_type="text/csv; charset=utf-8")
        response["Content-Disposition"] = f'attachment; filename="{filename}"'
        response["Cache-Control"] = "no-store"
        return response


class OrgRetryAssessmentView(APIView):
    """POST /api/enterprise/invites/<id>/retry-assessment/ — grade the
    interview again: one whose grading failed, or one whose published result
    is provisional (an automatic estimate after AI grading failed)."""

    permission_classes = [IsAuthenticated]

    def post(self, request, invite_id):
        from apps.interviews.scoring import request_scoring

        membership = _get_membership(request.user)
        if membership is None:
            return Response({"detail": "Not found."}, status=404)
        session = InterviewSession.objects.filter(
            org_invite__pk=invite_id, org_invite__organization_id=membership.organization_id,
        ).only("status", "scoring_error", "scoring_provisional", "user_id").first()
        if session is None:
            return Response({"detail": "Not found."}, status=404)
        failed = session.status == InterviewSession.Status.SCORING and session.scoring_error
        provisional = session.status == InterviewSession.Status.COMPLETED and session.scoring_provisional
        if not (failed or provisional):
            return Response({"detail": "There is no failed or provisional assessment to retry."}, status=409)
        try:
            request_scoring(session.pk, session.user_id, regrade=True)
        except InterviewSession.DoesNotExist:
            return Response({"detail": "Not found."}, status=404)
        return Response({"status": "queued"}, status=202)


def recruiter_transcript(session):
    """The interview as the recruiter reads it: every interviewer and
    candidate turn in order, a code or design submission as what was
    submitted, and no drafts. Question texts only: never the private rubric."""
    turns = []
    for turn in session.transcript or []:
        workspace = turn.get("workspace") or {}
        if turn.get("kind") == "draft" or workspace.get("draft"):
            continue
        candidate = turn.get("role") == "user"
        question = turn.get("question", turn.get("for_question"))
        row = {
            "speaker": "candidate" if candidate else "interviewer",
            "text": (workspace.get("content") if candidate and workspace else turn.get("text")) or "",
            "kind": turn.get("kind") or "",
            "question": question if type(question) is int else None,
            "at": turn.get("ts") or None,
        }
        if candidate and workspace:
            row["workspace"] = {"type": workspace.get("type", ""), "language": workspace.get("language", "")}
        turns.append(row)
    questions = [
        {"index": index, "question": (question.get("question_text") or "")[:1500]}
        for index, question in enumerate(session.question_plan or [])
    ]
    return {"questions": questions, "turns": turns}


class OrgInviteTranscriptView(APIView):
    """GET /api/enterprise/invites/<id>/transcript/ — the finished interview's
    transcript. Shown with the report, and on its own while the assessment is
    being generated or has failed, so the candidate's answers are always there."""

    permission_classes = [IsAuthenticated]

    def get(self, request, invite_id):
        membership = _get_membership(request.user)
        if membership is None:
            return Response({"detail": "Not found."}, status=status.HTTP_404_NOT_FOUND)
        session = InterviewSession.objects.filter(
            org_invite__pk=invite_id, org_invite__organization_id=membership.organization_id,
        ).only("status", "awaiting_begin", "transcript", "question_plan").first()
        if session is None:
            return Response({"detail": "Not found."}, status=status.HTTP_404_NOT_FOUND)
        if session.status == InterviewSession.Status.IN_PROGRESS or session.awaiting_begin:
            return Response(
                {"detail": "The transcript is available once the interview has ended."},
                status=status.HTTP_409_CONFLICT,
            )
        response = Response(recruiter_transcript(session))
        response["Cache-Control"] = "no-store"
        return response


def mask_email(email: str) -> str:
    """"rahul@thapar.edu" -> "r•••@thapar.edu": enough to recognise your own
    address, not enough to read someone else's."""
    local, _, domain = (email or "").strip().partition("@")
    return f"{local[:1]}•••@{domain}" if local and domain else "•••"


def _invite_access_denied(invite, user):
    """None if this signed-in user may use the invite, else the 403 to send.

    The page uses `code` to offer the right way out: WRONG_ACCOUNT -> sign out
    and sign in as the invited address (shown partly hidden, since anyone
    holding the link can see it); EMAIL_NOT_VERIFIED -> verify this account.
    """
    if invite.candidate_email.strip().casefold() != user.email.strip().casefold():
        return Response({
            "detail": "This invite was sent to a different email address. Sign in with that address to open it.",
            "code": "WRONG_ACCOUNT",
            "invited_email": mask_email(invite.candidate_email),
        }, status=403)
    if not user.is_email_verified:
        return Response({
            "detail": "Verify your email address to open this invite.",
            "code": "EMAIL_NOT_VERIFIED",
        }, status=403)
    return None


class OrgInviteStartView(APIView):
    """Start or resume the verified candidate's private assessment."""

    permission_classes = [IsAuthenticated]
    throttle_classes = [InterviewThrottle]

    def get(self, request, token):
        """Interview details for the candidate's landing screen. Changes nothing."""
        invite = (
            OrgCandidateInvite.objects.select_related("organization", "round__role__company", "session")
            .filter(token=token).first()
        )
        if invite is None:
            return Response({"detail": "Invite not found."}, status=404)
        denied = _invite_access_denied(invite, request.user)
        if denied:
            return denied

        session = invite.session if invite.session_id and invite.session.user_id == request.user.pk else None
        if session is None:
            if invite.status == OrgCandidateInvite.Status.EXPIRED or (
                invite.status == OrgCandidateInvite.Status.PENDING and invite.is_expired
            ):
                state = "expired"
            elif invite.status == OrgCandidateInvite.Status.PENDING:
                state = "ready"
            else:
                state = "unavailable"
        elif session.status == InterviewSession.Status.ABANDONED:
            state = "expired"
        elif session.status != InterviewSession.Status.IN_PROGRESS:
            state = "finished"
        elif session.awaiting_begin:
            state = "expired" if invite.is_expired else "ready"
        else:
            state = "in_progress"

        seconds_left = None
        if state == "in_progress" and session.deadline_at:
            seconds_left = max(0, int((session.deadline_at - timezone.now()).total_seconds()))
        if session is not None:
            question_count = len(session.question_plan)
        else:
            question_count = len(_get_round_with_context(invite.round_id)[1])
        round_obj = invite.round
        return Response({
            "state": state,
            "organization_name": invite.organization.name,
            "company_name": round_obj.role.company.name,
            "role_title": round_obj.role.title,
            "round_title": round_obj.title,
            "question_count": question_count,
            "duration_minutes": {"min": MIN_INTERVIEW_MINUTES, "max": MAX_INTERVIEW_MINUTES},
            "expires_at": invite.expires_at,
            "candidate_email": invite.candidate_email,
            "session_id": session.pk if session else None,
            "seconds_left": seconds_left,
        })

    def post(self, request, token):
        with transaction.atomic():
            try:
                invite = OrgCandidateInvite.objects.select_for_update().get(token=token)
            except OrgCandidateInvite.DoesNotExist:
                return Response({"detail": "Invite not found."}, status=404)

            denied = _invite_access_denied(invite, request.user)
            if denied:
                return denied

            if invite.status == OrgCandidateInvite.Status.PENDING and invite.is_expired:
                invite.status = OrgCandidateInvite.Status.EXPIRED
                invite.save(update_fields=["status"])
            if invite.status == OrgCandidateInvite.Status.EXPIRED:
                return Response({"detail": "This invite has expired."}, status=410)

            if invite.session_id:
                session = (
                    InterviewSession.objects.select_for_update()
                    .filter(pk=invite.session_id, user=request.user).first()
                )
                if session is None:
                    return Response({"detail": "Invite not found."}, status=404)
                if abandon_if_invite_expired(session):
                    return Response({"detail": "This invite has expired."}, status=410)
                response = self._session_response(session, {}, status.HTTP_200_OK)
            elif invite.status != OrgCandidateInvite.Status.PENDING:
                return Response({"detail": "This invite is no longer available."}, status=409)
            else:
                response = self._start_invite(invite, request.user)

        if response.status_code == status.HTTP_201_CREATED:
            try:
                invalidate_enterprise_dashboard_cache(invite.organization_id)
            except Exception as exc:
                logger.warning("Invite dashboard cache invalidation failed: error=%s", type(exc).__name__)
        return response

    def _start_invite(self, invite, user):
        if not invite.organization.is_covered:
            return Response({"detail": "This organization's access has expired."}, status=403)
        round_obj, questions = _get_round_with_context(invite.round_id)
        if round_obj.role.company.organization_id != invite.organization_id:
            return Response({"detail": "Round not found."}, status=404)
        if not questions:
            return Response({"detail": "This interview has no approved questions. Contact the hiring team."}, status=409)

        turn = opening_turn(round_obj, questions[0], _now_iso())
        session = InterviewSession.objects.create(
            user=user,
            round=round_obj,
            transcript=[turn],
            question_plan=questions,
            duration_minutes=random.randint(MIN_INTERVIEW_MINUTES, MAX_INTERVIEW_MINUTES),
            awaiting_begin=True,
        )
        invite.session = session
        invite.status = OrgCandidateInvite.Status.STARTED
        invite.save(update_fields=["session", "status"])
        return self._session_response(session, response_for_turn(turn, 1), status.HTTP_201_CREATED)

    @staticmethod
    def _session_response(session, turn_data, status_code):
        return Response(
            {
                "session_id": session.pk,
                "ai_message": "",
                "open_workspace": None,
                **turn_data,
                "session": InterviewSessionSerializer(session).data,
            },
            status=status_code,
        )


class ProctoringEventCreateView(APIView):
    """
    POST /api/enterprise/sessions/<session_id>/proctoring-events/ —
    candidate-facing. Records one flagged moment (and optionally a short
    clip) for a proctored interview.

    404s for anything that isn't the requesting user's own in-progress,
    org-linked session — including a perfectly valid consumer session — so
    this endpoint can never be used to attach proctoring data to a non-
    enterprise interview, which is the actual enforcement point for
    "video capture is enterprise-only" (see ProctoringEvent docstring).
    """

    permission_classes = [IsAuthenticated]
    throttle_classes = [InterviewThrottle]
    parser_classes = [MultiPartParser, FormParser]

    def post(self, request, session_id):
        clip = request.FILES.get("clip")
        if clip is not None:
            if clip.content_type not in {"video/webm", "video/mp4"}:
                return Response({"clip": "Upload an MP4 or WebM clip."}, status=400)
            if clip.size > MAX_PROCTORING_CLIP_BYTES:
                return Response({"clip": "Clip is too large."}, status=400)
            header = clip.read(12)
            clip.seek(0)
            webm = clip.content_type == "video/webm"
            if (webm and header[:4] != bytes.fromhex("1a45dfa3")) or (not webm and header[4:8] != b"ftyp"):
                return Response({"clip": "The clip is not a supported video file."}, status=400)
            clip_name = f"{uuid4().hex}.{'webm' if webm else 'mp4'}"
        serializer = ProctoringEventSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)

        with transaction.atomic():
            try:
                session = InterviewSession.objects.select_for_update().only("status", "deadline_at", "awaiting_begin").get(
                    pk=session_id, user=request.user
                )
            except InterviewSession.DoesNotExist:
                return Response({"detail": "Session not found."}, status=404)
            if not session.org_invite.exists():
                return Response({"detail": "Session not found."}, status=404)
            if (
                session.status != InterviewSession.Status.IN_PROGRESS
                or session.awaiting_begin
                or (session.deadline_at and session.deadline_at <= timezone.now())
            ):
                return Response({"detail": "Session is not in progress."}, status=409)

            events = ProctoringEvent.objects.filter(session=session)
            if events.count() >= MAX_PROCTORING_EVENTS_PER_SESSION:
                return Response({"detail": "Event limit reached for this session."}, status=429)
            if clip is not None and events.filter(
                Q(clip_pending=True) | (~Q(clip="") & Q(clip__isnull=False)),
            ).count() >= MAX_PROCTORING_CLIPS_PER_SESSION:
                return Response({"clip": "Clip limit reached for this session."}, status=429)
            event = serializer.save(session=session, clip=None, clip_pending=clip is not None)

        if clip is not None:
            try:
                event.clip.save(clip_name, clip, save=False)
                event.clip_pending = False
                event.save(update_fields=["clip", "clip_pending"])
            except Exception as exc:
                logger.warning("Proctoring clip upload failed: event=%s error=%s", event.pk, type(exc).__name__)
                ProctoringEvent.objects.filter(pk=event.pk).update(clip_pending=False)
                return Response({"detail": "Event recorded. Clip upload failed."}, status=502)
        return Response(serializer.data, status=status.HTTP_201_CREATED)


TALENT_JD_MAX_CHARS = 20000


class TalentSearchView(APIView):
    """GET suggests profiles before search. POST ranks candidates against a job description."""

    permission_classes = [IsAuthenticated]
    throttle_classes = [ScopedRateThrottle]
    throttle_scope = "enterprise_talent_search"

    def _check_access(self, user):
        membership = _get_membership(user)
        if membership is None:
            raise NotFound("Not a member of any organization.")
        if not membership.organization.is_covered:
            raise PermissionDenied("Your organization's contract has ended. Contact us to renew.")

    def get(self, request):
        self._check_access(request.user)
        return Response({"results": talent.suggestions(exclude_user=request.user)})

    def post(self, request):
        self._check_access(request.user)
        title = str(request.data.get("title") or "")[:200]
        description = str(request.data.get("description") or "")
        if len(description.strip()) < 50:
            return Response({"detail": "Paste the full job description (at least a few lines)."},
                            status=status.HTTP_400_BAD_REQUEST)
        if len(description) > TALENT_JD_MAX_CHARS:
            return Response({"detail": f"Job description is too long (max {TALENT_JD_MAX_CHARS:,} characters)."},
                            status=status.HTTP_400_BAD_REQUEST)
        try:
            limit = int(request.data.get("limit") or 20)
        except (TypeError, ValueError):
            limit = 20
        try:
            data = talent.search(title, description, exclude_user=request.user, limit=limit)
        except talent.NothingToMatch as exc:
            return Response({"detail": str(exc)}, status=status.HTTP_400_BAD_REQUEST)
        return Response(data)
