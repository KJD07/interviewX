"""
Job openings: public posting page, candidate apply, recruiter management and
applicant review, and inviting applicants to interviews.

Recruiter-facing responses never include an applicant's email or phone
(openings.applicant_card / applicant_detail). Inviting reads the account
email on the server and only returns counts.
"""

import json

from django.db import IntegrityError, transaction
from django.db.models import Count, F, Q
from django.utils import timezone
from rest_framework import serializers, status
from rest_framework.parsers import FormParser, JSONParser, MultiPartParser
from rest_framework.permissions import AllowAny, IsAuthenticated
from rest_framework.response import Response
from rest_framework.throttling import ScopedRateThrottle
from rest_framework.views import APIView

from apps.careers import feeds
from apps.careers.models import CandidateProfile, Job, JobApplication, JobSnapshot
from apps.careers.resume_parser import MAX_BYTES, ResumeParseError, extract_text
from apps.companies.models import Round
from core.paging import paginate
from core.read_cache import invalidate_enterprise_dashboard_cache

from . import openings
from .models import JobOpening, JobOpeningApplication, OrgCandidateInvite
from .views import MAX_BULK_INVITES, _get_membership, _reserve_candidate_quota

PAGE_SIZE = 20
EDITABLE_FIELDS = ("title", "location", "work_mode", "employment_type", "exp_min", "exp_max", "description", "skills")


def _public_opening(o: JobOpening) -> dict:
    return {
        "id": o.id, "title": o.title, "organization": o.organization.name, "location": o.location,
        "work_mode": o.work_mode, "employment_type": o.employment_type, "exp_min": o.exp_min,
        "exp_max": o.exp_max, "description": o.description, "skills": o.skills,
        "questions": o.questions, "published_at": o.published_at,
        # For the page's schema.org JobPosting: when it stops being live, and
        # "IN" only when the location itself names India (never guessed).
        "valid_through": openings.live_until(o),
        "country_code": "IN" if feeds.mentions_india(o.location) else "",
    }


def _recruiter_opening(o: JobOpening, counts=None) -> dict:
    return {
        **_public_opening(o), "status": o.status, "archived_at": o.archived_at, "created_at": o.created_at,
        "updated_at": o.updated_at, "days_left": openings.days_left(o),
        "applicant_count": getattr(o, "applicant_count", None) if counts is None else counts.get("total", 0),
        "counts": counts,
    }


def _live_opening(opening_id):
    return (JobOpening.objects.select_related("organization")
            .filter(pk=opening_id, status=JobOpening.Status.LIVE).first())


# ------------------------------------------------------------- public + apply

SITEMAP_LIMIT = 5000


class PublicOpeningListView(APIView):
    """GET /api/openings/ — every live posting's id, words for its URL and last
    change, for the frontend's sitemap.xml. Nothing a public page doesn't show."""

    permission_classes = [AllowAny]
    authentication_classes = []

    def get(self, request):
        rows = (JobOpening.objects.filter(status=JobOpening.Status.LIVE)
                .order_by("-published_at")
                .values("id", "title", "organization__name", "updated_at")[:SITEMAP_LIMIT])
        return Response({"results": [
            {"id": r["id"], "title": r["title"], "organization": r["organization__name"], "updated_at": r["updated_at"]}
            for r in rows
        ]})


class PublicOpeningView(APIView):
    """GET /api/openings/<id>/ — a live posting, for anyone."""

    permission_classes = [AllowAny]
    authentication_classes = []

    def get(self, request, opening_id):
        opening = _live_opening(opening_id)
        if opening is None:
            return Response({"detail": "This job opening is closed or doesn't exist."}, status=404)
        return Response(_public_opening(opening))


class OpeningApplyView(APIView):
    """GET: the apply form's prefill from the candidate's profile.
    POST (multipart): profile edits (JSON in `profile`), answers (JSON in
    `answers`), and `use_profile_resume=1` or a `resume_file`."""

    permission_classes = [IsAuthenticated]
    parser_classes = [MultiPartParser, FormParser, JSONParser]
    throttle_scope = "opening_apply"

    def get_throttles(self):
        return [ScopedRateThrottle()] if self.request.method == "POST" else []

    def get(self, request, opening_id):
        opening = _live_opening(opening_id)
        if opening is None:
            return Response({"detail": "This job opening is closed or doesn't exist."}, status=404)
        profile = CandidateProfile.objects.filter(user=request.user).first()
        prefill = openings.profile_snapshot(profile, request.user, {})
        applied = JobOpeningApplication.objects.filter(opening=opening, user=request.user).first()
        return Response({
            "opening": _public_opening(opening),
            "profile": prefill,
            "profile_resume": profile.resume_filename or "resume" if profile and (profile.resume_text or "").strip() else "",
            "applied_at": applied.created_at if applied else None,
        })

    def post(self, request, opening_id):
        opening = _live_opening(opening_id)
        if opening is None:
            return Response({"detail": "This job opening is closed or doesn't exist."}, status=404)
        if JobOpeningApplication.objects.filter(opening=opening, user=request.user).exists():
            return Response({"detail": "You've already applied to this job."}, status=409)

        edits, raw_answers = _json_field(request.data.get("profile")), _json_field(request.data.get("answers"))
        if edits is None or raw_answers is None:
            return Response({"detail": "The application form is not valid."}, status=400)
        try:
            answers = openings.clean_answers(opening.questions or [], raw_answers)
        except ValueError as exc:
            return Response({"answers": str(exc)}, status=400)

        profile = CandidateProfile.objects.filter(user=request.user).first()
        # Only the resume's text is kept (contacts redacted below); the file
        # itself is read and dropped, never stored with the application.
        upload = request.FILES.get("resume_file")
        if upload:
            if upload.size > MAX_BYTES:
                return Response({"resume_file": "File is too large (max 5 MB)."}, status=400)
            try:
                resume_text = extract_text(upload.name, upload.read())
            except ResumeParseError as exc:
                return Response({"resume_file": str(exc)}, status=400)
            filename = upload.name
        elif str(request.data.get("use_profile_resume")) in ("1", "true") and profile and (profile.resume_text or "").strip():
            resume_text, filename = profile.resume_text, profile.resume_filename or "resume"
        else:
            return Response({"resume_file": "Add your resume."}, status=400)

        snapshot = openings.profile_snapshot(profile, request.user, edits)
        if not snapshot["full_name"].strip():
            return Response({"profile": "Add your name."}, status=400)
        score, matched = openings.score_application(opening, resume_text, snapshot.get("skills"))
        app = JobOpeningApplication(
            opening=opening, user=request.user, profile=snapshot, answers=answers,
            resume_text=openings.redact_contacts(resume_text)[:100_000], resume_filename=filename[:200],
            match_score=score, matched_skills=matched,
        )
        try:
            with transaction.atomic():
                app.save()
                job = Job.objects.filter(source=openings.MIRROR_SOURCE, external_id=str(opening.pk)).first()
                if job:  # the candidate's own tracker (Profile -> Applications)
                    JobApplication.objects.get_or_create(
                        user=request.user, job=job, defaults=JobSnapshot.snapshot_of(job))
        except IntegrityError:
            return Response({"detail": "You've already applied to this job."}, status=409)
        return Response({"applied_at": app.created_at}, status=201)


def _json_field(value):
    """Multipart sends nested data as JSON strings; JSON bodies send objects."""
    if value in (None, ""):
        return {}
    if isinstance(value, dict):
        return value
    try:
        parsed = json.loads(value)
    except (TypeError, ValueError):
        return None
    return parsed if isinstance(parsed, dict) else None


# ------------------------------------------------------------------ recruiter

def _membership_or_404(request):
    membership = _get_membership(request.user)
    if membership is None:
        return None, Response({"detail": "Not a member of any organization."}, status=404)
    return membership, None


def _apply_edits(opening: JobOpening, data) -> str:
    """Copy editable fields from request data onto the opening. '' or an error."""
    for field in EDITABLE_FIELDS:
        if field not in data:
            continue
        value = data.get(field)
        if field in ("exp_min", "exp_max"):
            if value in (None, ""):
                value = None
            elif not (isinstance(value, int) and 0 <= value <= 50):
                return "Experience must be a whole number of years (0–50)."
        elif field == "skills":
            if not isinstance(value, list):
                return "Skills must be a list."
            value = list(dict.fromkeys(str(s).strip()[:60] for s in value if str(s).strip()))[:30]
        elif field == "work_mode":
            if value not in ("", *JobOpening.WorkMode.values):
                return "Choose a work mode."
        elif field == "employment_type":
            if value not in JobOpening.EmploymentType.values:
                return "Choose an employment type."
        else:
            limit = 20_000 if field == "description" else 200
            value = str(value or "").strip()[:limit]
        setattr(opening, field, value)
    if opening.exp_min is not None and opening.exp_max is not None and opening.exp_min > opening.exp_max:
        return "Minimum experience can't be more than maximum."
    if "questions" in data:
        try:
            opening.questions = openings.clean_questions(data.get("questions"))
        except ValueError as exc:
            return str(exc)
    if not opening.title.strip():
        return "Add a job title."
    return ""


class OrgOpeningListView(APIView):
    """GET (?status=live|draft|archived&page=) / POST /api/enterprise/openings/.
    GET ?picker=1 is for dropdowns: id, title and applicant count of every
    opening that has applicants, not paged."""

    permission_classes = [IsAuthenticated]

    def get(self, request):
        membership, error = _membership_or_404(request)
        if error:
            return error
        openings.run_retention_if_due()
        rows = (JobOpening.objects.filter(organization=membership.organization)
                .select_related("organization").annotate(applicant_count=Count("applications")))
        rows = rows.order_by("-created_at", "-pk")
        if request.query_params.get("picker") == "1":
            return Response({"results": list(
                rows.filter(applicant_count__gt=0).values("id", "title", "applicant_count"))})
        wanted = request.query_params.get("status")
        if wanted in JobOpening.Status.values:
            rows = rows.filter(status=wanted)
        counts = dict(JobOpening.objects.filter(organization=membership.organization)
                      .values_list("status").annotate(n=Count("pk")).values_list("status", "n"))
        return Response({
            **paginate(request.query_params, rows, _recruiter_opening),
            "status_counts": {s: counts.get(s, 0) for s in JobOpening.Status.values},
            "purge_days": openings.purge_days(), "max_live_days": openings.max_live_days(),
        })

    def post(self, request):
        membership, error = _membership_or_404(request)
        if error:
            return error
        opening = JobOpening(organization=membership.organization, created_by=request.user)
        problem = _apply_edits(opening, request.data)
        if problem:
            return Response({"detail": problem}, status=400)
        opening.save()
        return Response(_recruiter_opening(opening, counts={"total": 0}), status=201)


class OrgOpeningDetailView(APIView):
    """GET / PATCH / DELETE /api/enterprise/openings/<id>/."""

    permission_classes = [IsAuthenticated]

    def _get(self, request, opening_id):
        membership, error = _membership_or_404(request)
        if error:
            return None, error
        opening = (JobOpening.objects.select_related("organization")
                   .filter(pk=opening_id, organization=membership.organization).first())
        if opening is None:
            return None, Response({"detail": "Not found."}, status=404)
        return opening, None

    def get(self, request, opening_id):
        opening, error = self._get(request, opening_id)
        if error:
            return error
        by_status = dict(opening.applications.values_list("status").annotate(n=Count("pk")).values_list("status", "n"))
        counts = {"total": sum(by_status.values()), **{s: by_status.get(s, 0) for s in JobOpeningApplication.Status.values}}
        return Response(_recruiter_opening(opening, counts=counts))

    def patch(self, request, opening_id):
        opening, error = self._get(request, opening_id)
        if error:
            return error
        problem = _apply_edits(opening, request.data)
        if problem:
            return Response({"detail": problem}, status=400)
        if opening.status == JobOpening.Status.LIVE and openings.can_go_live(opening):
            return Response({"detail": openings.can_go_live(opening)}, status=400)
        with transaction.atomic():
            opening.save()
            openings.sync_mirror(opening)
        return self.get(request, opening_id)

    def delete(self, request, opening_id):
        opening, error = self._get(request, opening_id)
        if error:
            return error
        with transaction.atomic():
            Job.objects.filter(source=openings.MIRROR_SOURCE, external_id=str(opening.pk)).delete()
            opening.delete()
        return Response(status=204)


class OrgOpeningStatusView(APIView):
    """POST /api/enterprise/openings/<id>/status/ {status: live|archived|draft}."""

    permission_classes = [IsAuthenticated]

    def post(self, request, opening_id):
        membership, error = _membership_or_404(request)
        if error:
            return error
        opening = (JobOpening.objects.select_related("organization")
                   .filter(pk=opening_id, organization=membership.organization).first())
        if opening is None:
            return Response({"detail": "Not found."}, status=404)
        new_status = request.data.get("status")
        if new_status not in JobOpening.Status.values:
            return Response({"status": "Use live, archived or draft."}, status=400)
        if new_status == JobOpening.Status.LIVE:
            if not membership.organization.is_covered:
                return Response({"detail": "Your organization's contract has ended."}, status=403)
            problem = openings.can_go_live(opening)
            if problem:
                return Response({"detail": problem}, status=400)
        openings.set_status(opening, new_status)
        return Response(_recruiter_opening(opening))


class OrgOpeningApplicationsView(APIView):
    """GET /api/enterprise/openings/<id>/applications/?status=&q=&sort=match|recent&page=
    Slim applicant cards (no answers, no contact details), PAGE_SIZE a page."""

    permission_classes = [IsAuthenticated]

    def get(self, request, opening_id):
        membership, error = _membership_or_404(request)
        if error:
            return error
        if not JobOpening.objects.filter(pk=opening_id, organization=membership.organization).exists():
            return Response({"detail": "Not found."}, status=404)
        rows = JobOpeningApplication.objects.filter(opening_id=opening_id).defer("resume_text", "answers")
        wanted = request.query_params.get("status")
        if wanted in JobOpeningApplication.Status.values:
            rows = rows.filter(status=wanted)
        query = (request.query_params.get("q") or "").strip()[:100]
        if query:
            rows = rows.filter(Q(profile__full_name__icontains=query) | Q(profile__headline__icontains=query))
        if request.query_params.get("sort") == "recent":
            rows = rows.order_by("-created_at", "-pk")
        else:
            rows = rows.order_by(F("match_score").desc(nulls_last=True), "-created_at", "-pk")
        try:
            page = max(1, int(request.query_params.get("page", 1)))
        except ValueError:
            page = 1
        total = rows.count()
        start = (page - 1) * PAGE_SIZE
        return Response({
            "results": [openings.applicant_card(a) for a in rows[start:start + PAGE_SIZE]],
            "count": total, "page": page, "page_size": PAGE_SIZE,
        })


def _org_application(request, app_id):
    membership, error = _membership_or_404(request)
    if error:
        return None, error
    app = (JobOpeningApplication.objects.select_related("opening")
           .filter(pk=app_id, opening__organization=membership.organization).first())
    if app is None:
        return None, Response({"detail": "Not found."}, status=404)
    return app, None


class OrgApplicationDetailView(APIView):
    """GET / PATCH {status: shortlisted|rejected|new} one applicant."""

    permission_classes = [IsAuthenticated]

    def get(self, request, app_id):
        app, error = _org_application(request, app_id)
        return error or Response(openings.applicant_detail(app))

    def patch(self, request, app_id):
        app, error = _org_application(request, app_id)
        if error:
            return error
        new_status = request.data.get("status")
        allowed = (JobOpeningApplication.Status.NEW, JobOpeningApplication.Status.SHORTLISTED,
                   JobOpeningApplication.Status.REJECTED)
        if new_status not in allowed:
            return Response({"status": "Use new, shortlisted or rejected."}, status=400)
        if app.status == JobOpeningApplication.Status.INVITED:
            return Response({"detail": "This applicant has already been invited to an interview."}, status=409)
        app.status = new_status
        app.save(update_fields=["status"])
        return Response(openings.applicant_card(app))


class OrgInviteApplicantsView(APIView):
    """POST /api/enterprise/invites/from-applications/
    {round, application_ids[], expires_at}. Uses each applicant's account
    email on the server; the response has counts only."""

    permission_classes = [IsAuthenticated]

    def post(self, request):
        membership, error = _membership_or_404(request)
        if error:
            return error
        organization = membership.organization
        round_id, ids = request.data.get("round"), request.data.get("application_ids")
        if type(round_id) is not int or not 0 < round_id < 2**63:
            return Response({"round": "Choose a round."}, status=400)
        if not isinstance(ids, list) or not ids or len(ids) > MAX_BULK_INVITES \
                or not all(type(i) is int and 0 < i < 2**63 for i in ids):
            return Response({"application_ids": "Choose applicants to invite."}, status=400)
        round_obj = Round.objects.filter(pk=round_id, role__company__organization_id=organization.pk).first()
        if round_obj is None:
            return Response({"round": "Round not found."}, status=400)
        try:
            expiry = serializers.DateTimeField().run_validation(request.data.get("expires_at"))
        except serializers.ValidationError as exc:
            return Response({"expires_at": exc.detail}, status=400)
        if expiry <= timezone.now():
            return Response({"expires_at": "Choose a future expiry date."}, status=400)

        apps = list(JobOpeningApplication.objects.select_related("user")
                    .filter(pk__in=ids, opening__organization=organization, invite__isnull=True))
        if not apps:
            return Response({"detail": "These applicants were already invited or aren't yours."}, status=400)
        emails = {a.user.email.strip().lower(): a for a in apps if a.user.email}
        with transaction.atomic():
            if not _reserve_candidate_quota(organization.pk, emails.keys()):
                return Response({"detail": "Insufficient candidate quota or organization access."}, status=403)
            created = OrgCandidateInvite.objects.bulk_create([
                OrgCandidateInvite(organization=organization, round=round_obj, candidate_email=email,
                                   expires_at=expiry, email_available_at=timezone.now())
                for email in sorted(emails)
            ], batch_size=250)
            for invite in created:
                app = emails[invite.candidate_email]
                app.invite, app.status = invite, JobOpeningApplication.Status.INVITED
            JobOpeningApplication.objects.bulk_update(list(emails.values()), ["invite", "status"], batch_size=250)
        invalidate_enterprise_dashboard_cache(organization.pk)
        return Response({"created_count": len(created), "skipped_count": len(ids) - len(created)}, status=201)
