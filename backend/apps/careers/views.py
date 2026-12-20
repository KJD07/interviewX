from datetime import timedelta

from django.db import IntegrityError, transaction
from django.db.models import Count, F, Q, Window
from django.db.models.functions import Lower, RowNumber
from django.http import FileResponse, HttpResponse
from django.utils.text import slugify
from django.utils import timezone
from rest_framework import status
from rest_framework.parsers import FormParser, JSONParser, MultiPartParser
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.throttling import ScopedRateThrottle
from rest_framework.views import APIView

from apps.companies.models import InterviewQuestion
from apps.subscriptions.plans import can_email_recruiter, effective_plan, tailor_daily_limit

from . import feeds, latex_resume, search
from .graphs import jobs_used_today, over_quota, quota, run_ats_check
from .matching import candidate_filter, match_score, signals_for
from .models import CandidateProfile, Job, JobApplication, JobFeedState, JobSnapshot, SavedJob, TailoredResume
from .practice import score_answer
from .recruiter_email import build_email, resolve_contact, with_contact_kind
from .role_practice import build_practice_set, library_question, question_dict
from .profile_parser import parse_resume
from .resume_parser import MAX_BYTES, ResumeParseError, extract_text
from .serializers import (
    ApplicationUpdateSerializer, CandidateProfileSerializer, ManualApplicationSerializer, job_dict, tracked_dict,
)

PAGE_SIZE = 20
MIN_MATCH = 45     # "Best match" drops jobs scoring below this (title-word overlap alone isn't a match)
MATCH_POOL = 2000  # newest candidate jobs scored in Python for "Best match"
POSTED_WITHIN = {"1", "3", "7", "30"}
# Postings of the same role at the same company (same title, usually many locations) are stacked
# into one card so they can't fill whole pages; different roles still list separately.
MAX_TERMS = 10   # roles / locations accepted per search
EXP_TOP = 15     # the experience slider's last stop means "15+" (no upper bound)


def _profile(user):
    return CandidateProfile.objects.filter(user=user).first()


def _tracking(user, job_ids):
    saved = set(SavedJob.objects.filter(user=user, job_id__in=job_ids).values_list("job_id", flat=True))
    applied = dict(JobApplication.objects.filter(user=user, job_id__in=job_ids).values_list("job_id", "status"))
    return saved, applied


def _terms(params, key):
    """Repeated (?q=a&q=b) or comma-free multi-value param -> cleaned, de-duplicated terms."""
    seen, out = set(), []
    for raw in params.getlist(key):
        t = raw.strip()
        if t and t.lower() not in seen:
            seen.add(t.lower())
            out.append(t)
    return out[:MAX_TERMS]


def _int_param(params, key, lo, hi):
    try:
        return max(lo, min(hi, int(params.get(key))))
    except (TypeError, ValueError):
        return None


# Cities that boards spell more than one way; a location filter matches any spelling.
PLACE_ALIASES = [
    {"bengaluru", "bangalore"}, {"gurugram", "gurgaon"}, {"mumbai", "bombay"}, {"chennai", "madras"},
    {"kolkata", "calcutta"}, {"pune", "poona"}, {"thiruvananthapuram", "trivandrum"}, {"kochi", "cochin"},
    {"mysuru", "mysore"}, {"vadodara", "baroda"}, {"new delhi", "delhi"},
]


def _place_names(term):
    t = term.lower()
    for names in PLACE_ALIASES:
        if t in names:
            return sorted(names)
    return [term]


def _filtered_jobs(params):
    qs = Job.objects.defer("description")  # list views never show it; it's most of each row
    if params.get("region") == "india":
        qs = qs.filter(in_india=True)
    places = Q()  # any of the locations, under any of the city's names
    for t in _terms(params, "location"):
        for name in _place_names(t):
            places |= Q(location__icontains=name)
    qs = qs.filter(places)
    company = params.get("company", "").strip()
    if company:
        qs = qs.filter(company__iexact=company)
    modes = [m for m in params.get("work_mode", "").split(",") if m in Job.WorkMode.values]
    if modes:
        qs = qs.filter(work_mode__in=modes)
    levels = [lv for lv in params.get("level", "").split(",") if lv in Job.Level.values]
    if levels:
        qs = qs.filter(level__in=levels)
    # Experience range in years: keep jobs whose stated range overlaps it. Jobs that
    # don't state their experience (exp_min NULL) are left out once the range is
    # narrowed: we can't tell whether they fit. exp_max NULL means "N+ years".
    lo, hi = _int_param(params, "exp_min", 0, EXP_TOP), _int_param(params, "exp_max", 0, EXP_TOP)
    if lo is not None and hi is not None and lo > hi:
        lo, hi = hi, lo
    capped = hi is not None and hi < EXP_TOP
    if lo or capped:
        qs = qs.filter(exp_min__isnull=False)
    if lo:
        qs = qs.filter(Q(exp_max__isnull=True) | Q(exp_max__gte=lo))
    if capped:
        qs = qs.filter(exp_min__lte=hi)
    posted = params.get("posted", "")
    if posted in POSTED_WITHIN:
        qs = qs.filter(posted_at__gte=timezone.now() - timedelta(days=int(posted)))
    if params.get("has_email") == "1":
        qs = with_contact_kind(qs).filter(recruiter_email_kind__isnull=False)
    return qs


def _apply_search(qs, terms):
    """Keyword search (careers/search.py): every keyword of a term must match; if that leaves
    nothing, let one keyword miss. Returns (qs, relaxed)."""
    if not terms:
        return qs, False
    strict = qs.filter(search.search_q(terms))
    if search.can_relax(terms) and not strict.exists():
        return qs.filter(search.search_q(terms, allow_missing=1)), True
    return strict, False


def _stack_key(job):
    return job.company, job.title.strip().lower()


def _stack_same_role(qs):
    """Newest posting of each (company, title), still newest-first overall."""
    ranked = qs.annotate(rn=Window(RowNumber(), partition_by=[F("company"), Lower("title")],
                                   order_by=F("posted_at").desc()))
    return qs.model.objects.filter(pk__in=ranked.filter(rn=1).values("pk")).defer("description")


def _stacked_counts(qs, rows):
    """{(company, title): further postings of that role hidden behind the shown one} for this page."""
    companies = {j.company for _, j in rows}
    totals = qs.filter(company__in=companies).order_by().annotate(tkey=Lower("title")) \
        .values_list("company", "tkey").annotate(n=Count("pk"))
    return {(c, t.strip()): n - 1 for c, t, n in totals if n > 1}


class JobListView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request):
        feeds.refresh_if_stale()
        params = request.query_params
        qs = _filtered_jobs(params)
        try:
            page = max(1, int(params.get("page", 1)))
        except ValueError:
            page = 1
        start, end = (page - 1) * PAGE_SIZE, page * PAGE_SIZE
        sig = signals_for(_profile(request.user))
        sort = "match" if params.get("sort") == "match" and sig.usable else "recent"
        # "Best match" keeps only jobs that actually fit the profile (score >= MIN_MATCH); Sort then orders
        # them: by match % (ties newest first) or by recency (so: newest of the good matches).
        best_match = params.get("best_match") == "1" and sig.usable
        if best_match or sort == "match":
            qs = qs.filter(candidate_filter(sig))
        exact_title = params.get("exact_title", "").strip()
        if exact_title:  # drilling into one stacked role shows all of its postings
            qs = qs.filter(title__iexact=exact_title)
        stacked = not exact_title
        terms = _terms(params, "q")
        qs, relaxed = _apply_search(qs, terms)

        if best_match or sort == "match":
            pool = search.annotate_relevance(with_contact_kind(qs), terms).order_by("-relevance", "-posted_at")[:MATCH_POOL]
            scored = [(match_score(j, sig), j) for j in pool]
            if best_match:
                scored = [row for row in scored if row[0] >= MIN_MATCH]
            # When searching, closer title matches come first; Sort orders within each tier.
            if sort == "match":
                scored.sort(key=lambda p: (-p[1].relevance, -p[0], -p[1].posted_at.timestamp()))
            else:
                scored.sort(key=lambda p: (-p[1].relevance, -p[1].posted_at.timestamp(), -p[0]))
            more = {}
            if stacked:
                seen, kept = set(), []
                for row in scored:
                    key = _stack_key(row[1])
                    if key in seen:
                        more[key] = more.get(key, 0) + 1
                    else:
                        seen.add(key)
                        kept.append(row)
                scored = kept
            total = len(scored)
            page_rows = scored[start:end]
        else:
            listing = with_contact_kind(_stack_same_role(qs) if stacked else qs)
            if terms:
                listing = search.annotate_relevance(listing, terms).order_by("-relevance", "-posted_at")
            # Counting the ranked listing repeats the window sort and join for
            # every page. Count the same (company, lower(title)) keys directly.
            total = (qs.order_by().values("company", title_key=Lower("title")).distinct().count()
                     if stacked else listing.count())
            page_rows = [(match_score(j, sig), j) for j in listing[start:end]]
            more = _stacked_counts(qs, page_rows) if stacked else {}

        saved, applied = _tracking(request.user, [j.id for _, j in page_rows])
        state = JobFeedState.objects.filter(pk=1).first()
        limit, used, _ = quota(request.user)
        tailor_limit, tailor_used, _ = tailor_quota(request.user)
        return Response({
            "results": [job_dict(j, saved=j.id in saved, application=applied.get(j.id), match=m, stack_more=more.get(_stack_key(j), 0))
                        for m, j in page_rows],
            "count": total, "page": page, "page_size": PAGE_SIZE, "sort": sort, "best_match": best_match,
            "search_relaxed": relaxed,
            "last_refreshed_at": (state.last_finished_at or state.last_refreshed_at) if state else None,
            "refreshing": feeds.is_sweeping(state),
            "stats": {"jobs": state.jobs_count if state else 0, "companies": state.companies_count if state else 0,
                      "india_jobs": state.india_jobs_count if state else 0,
                      "india_companies": state.india_companies_count if state else 0},
            "has_profile": sig.usable,
            "ats_quota": {"limit": limit, "used": used},
            "tailor_quota": {"limit": tailor_limit, "used": tailor_used},
        })


class JobDetailView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request, job_id):
        job = Job.objects.select_related("board").filter(pk=job_id).first()
        if not job:
            return Response({"detail": "Job not found."}, status=status.HTTP_404_NOT_FOUND)
        feeds.ensure_description(job)
        _, job.recruiter_email_kind = resolve_contact(job)
        saved, applied = _tracking(request.user, [job.id])
        sig = signals_for(_profile(request.user))
        return Response(job_dict(job, with_description=True, saved=job.id in saved,
                                 application=applied.get(job.id), match=match_score(job, sig)))


class RecruiterEmailView(APIView):
    permission_classes = [IsAuthenticated]
    throttle_classes = [ScopedRateThrottle]
    throttle_scope = "careers_recruiter_email"

    def post(self, request, job_id):
        headers = {"Cache-Control": "private, no-store"}
        if not can_email_recruiter(request.user):
            return Response({"code": "paid_only", "detail": "Emailing recruiters requires a paid plan."},
                            status=403, headers=headers)
        job = Job.objects.select_related("board").filter(pk=job_id).first()
        if job:
            feeds.ensure_description(job)
        address, kind = resolve_contact(job) if job else ("", None)
        if not address:
            return Response({"code": "no_contact", "detail": "This job has no published hiring address."},
                            status=404, headers=headers)
        profile = _profile(request.user)
        if not profile or not profile.resume_file:
            return Response({"code": "no_resume", "detail": "Upload a resume on your profile first."},
                            status=400, headers=headers)
        subject, body = build_email(job, profile, kind)
        return Response({"to": address, "to_kind": kind, "subject": subject, "body": body}, headers=headers)


class JobSaveView(APIView):
    permission_classes = [IsAuthenticated]

    def post(self, request, job_id):
        job = Job.objects.filter(pk=job_id).first()
        if not job:
            return Response({"detail": "Job not found."}, status=status.HTTP_404_NOT_FOUND)
        SavedJob.objects.get_or_create(user=request.user, job=job, defaults=JobSnapshot.snapshot_of(job))
        return Response({"saved": True})

    def delete(self, request, job_id):
        SavedJob.objects.filter(user=request.user, job_id=job_id).delete()
        return Response({"saved": False})


class SavedJobListView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request):
        rows = SavedJob.objects.filter(user=request.user).select_related("job")
        return Response([tracked_dict(r) for r in rows])

    def delete(self, request):
        """Remove a saved row by its own id (works after the posting closed)."""
        SavedJob.objects.filter(user=request.user, pk=request.query_params.get("id")).delete()
        return Response(status=status.HTTP_204_NO_CONTENT)


class ApplicationListView(APIView):
    """GET: the candidate's tracker. POST {job_id} records applying to a live
    job (idempotent); POST {title, company, ...} tracks a role found elsewhere."""

    permission_classes = [IsAuthenticated]

    def get(self, request):
        rows = JobApplication.objects.filter(user=request.user).select_related("job")
        return Response([tracked_dict(r) for r in rows])

    def post(self, request):
        job_id = request.data.get("job_id")
        if job_id:
            job = Job.objects.filter(pk=job_id).first()
            if not job:
                return Response({"detail": "Job not found."}, status=status.HTTP_404_NOT_FOUND)
            try:
                with transaction.atomic():
                    app, created = JobApplication.objects.get_or_create(
                        user=request.user, job=job, defaults=JobSnapshot.snapshot_of(job))
            except IntegrityError:  # double-click race
                app, created = JobApplication.objects.get(user=request.user, job=job), False
            return Response(tracked_dict(app), status=status.HTTP_201_CREATED if created else status.HTTP_200_OK)
        ser = ManualApplicationSerializer(data=request.data)
        ser.is_valid(raise_exception=True)
        app = JobApplication.objects.create(user=request.user, **ser.validated_data)
        return Response(tracked_dict(app), status=status.HTTP_201_CREATED)


class ApplicationDetailView(APIView):
    permission_classes = [IsAuthenticated]

    def _get(self, request, pk):
        return JobApplication.objects.filter(user=request.user, pk=pk).select_related("job").first()

    def patch(self, request, pk):
        app = self._get(request, pk)
        if not app:
            return Response({"detail": "Application not found."}, status=status.HTTP_404_NOT_FOUND)
        ser = ApplicationUpdateSerializer(app, data=request.data, partial=True)
        ser.is_valid(raise_exception=True)
        ser.save()
        return Response(tracked_dict(app))

    def delete(self, request, pk):
        JobApplication.objects.filter(user=request.user, pk=pk).delete()
        return Response(status=status.HTTP_204_NO_CONTENT)


class ProfileView(APIView):
    permission_classes = [IsAuthenticated]

    def _profile(self, user):
        profile, _ = CandidateProfile.objects.get_or_create(user=user, defaults={"email": user.email or ""})
        return profile

    def get(self, request):
        return Response(CandidateProfileSerializer(self._profile(request.user)).data)

    def patch(self, request):
        ser = CandidateProfileSerializer(self._profile(request.user), data=request.data, partial=True)
        ser.is_valid(raise_exception=True)
        ser.save()
        return Response(ser.data)


class ProfileResumeView(APIView):
    """POST: upload a resume once -> text extracted and parsed into the profile
    (fields the parser found overwrite; the rest are kept). GET downloads it."""

    permission_classes = [IsAuthenticated]
    parser_classes = [MultiPartParser, FormParser, JSONParser]
    throttle_scope = "careers_profile_resume"

    def get_throttles(self):
        return [ScopedRateThrottle()] if self.request.method == "POST" else []

    def post(self, request):
        upload = request.FILES.get("resume_file")
        if not upload:
            return Response({"detail": "Choose a resume file to upload."}, status=status.HTTP_400_BAD_REQUEST)
        if upload.size > MAX_BYTES:
            return Response({"detail": "File is too large (max 5 MB)."}, status=status.HTTP_400_BAD_REQUEST)
        data = upload.read()
        try:
            text = extract_text(upload.name, data)
        except ResumeParseError as exc:
            return Response({"detail": str(exc)}, status=status.HTTP_400_BAD_REQUEST)
        parsed, parser = parse_resume(text)

        profile, _ = CandidateProfile.objects.get_or_create(user=request.user)
        for field, value in parsed.items():
            if value not in ("", None, []):
                setattr(profile, field, value)
        if not profile.email:
            profile.email = request.user.email or ""
        if profile.resume_file:
            profile.resume_file.delete(save=False)
        upload.seek(0)
        profile.resume_file.save(upload.name, upload, save=False)
        profile.resume_filename = upload.name[:200]
        profile.resume_text = text
        profile.resume_uploaded_at = timezone.now()
        profile.resume_parsed_by = parser
        profile.save()
        return Response(CandidateProfileSerializer(profile).data)

    def get(self, request):
        profile = _profile(request.user)
        if not profile or not profile.resume_file:
            return Response({"detail": "No resume uploaded."}, status=status.HTTP_404_NOT_FOUND)
        return FileResponse(profile.resume_file.open("rb"), as_attachment=True,
                            filename=profile.resume_filename or "resume")

    def delete(self, request):
        profile = _profile(request.user)
        if profile:
            if profile.resume_file:
                profile.resume_file.delete(save=False)
            profile.resume_filename = profile.resume_text = profile.resume_parsed_by = ""
            profile.resume_uploaded_at = None
            profile.save()
        return Response(status=status.HTTP_204_NO_CONTENT)


class ResumeCheckView(APIView):
    permission_classes = [IsAuthenticated]
    throttle_classes = [ScopedRateThrottle]
    throttle_scope = "careers_ats"

    def post(self, request, job_id):
        upload = request.FILES.get("resume_file")
        if upload and upload.size > MAX_BYTES:
            return Response({"detail": "File is too large (max 5 MB)."}, status=status.HTTP_400_BAD_REQUEST)
        code, body, _ = run_ats_check(
            request.user, job_id,
            upload=(upload.name, upload.read()) if upload else None,
            resume_text=request.data.get("resume_text") or "",
        )
        return Response(body, status=code)


class PracticeQuestionListView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request):
        plan = effective_plan(request.user)
        qs = (InterviewQuestion.objects
              .filter(status=InterviewQuestion.Status.APPROVED, round__isnull=False)
              .exclude(ideal_answer="").exclude(question_type="mcq")
              .select_related("round__role__company"))
        qtype = request.query_params.get("type")
        if qtype:
            qs = qs.filter(question_type=qtype)
        q = request.query_params.get("q", "").strip()
        if q:
            qs = qs.filter(Q(question_text__icontains=q) | Q(round__role__company__name__icontains=q))
        out = []
        for item in qs.order_by("?")[:60]:
            company = item.round.role.company
            if not company.is_accessible_by(plan):
                continue
            source = company.name if company.kind == company.Kind.SKILL else f"{company.name} · {item.round.role.title}"
            out.append({**question_dict(item, source, company.name), "company": company.name,
                        "role": item.round.role.title})
            if len(out) == 20:
                break
        return Response(out)


class RolePracticeView(APIView):
    """GET: every practice question for one tracked application — the
    company's bank, matching skill tracks and the static library. No LLM call."""

    permission_classes = [IsAuthenticated]

    def get(self, request, pk):
        app = JobApplication.objects.filter(user=request.user, pk=pk).select_related("job").first()
        if not app:
            return Response({"detail": "Application not found."}, status=status.HTTP_404_NOT_FOUND)
        return Response(build_practice_set(app, request.user))


class PracticeValidateView(APIView):
    permission_classes = [IsAuthenticated]
    throttle_classes = [ScopedRateThrottle]
    throttle_scope = "careers_practice"

    def post(self, request):
        answer = (request.data.get("answer") or "").strip()
        if len(answer) > 20_000:
            return Response({"detail": "Answer is too long."}, status=status.HTTP_400_BAD_REQUEST)
        qid = request.data.get("question_id")
        if isinstance(qid, str) and qid.startswith("lib:"):  # static library (careers/practice_library.py)
            item = library_question(qid[4:])
            if not item:
                return Response({"detail": "Question not found."}, status=status.HTTP_404_NOT_FOUND)
            result = score_answer(answer, item["ideal_answer"])
            result["ideal_answer"] = item["ideal_answer"]
            return Response(result)
        if not str(qid or "").isdigit():
            return Response({"detail": "Question not found."}, status=status.HTTP_404_NOT_FOUND)
        question = (InterviewQuestion.objects
                    .filter(pk=int(qid), status=InterviewQuestion.Status.APPROVED)
                    .exclude(ideal_answer="").select_related("round__role__company").first())
        if not question or not question.round_id or \
                not question.round.role.company.is_accessible_by(effective_plan(request.user)):
            return Response({"detail": "Question not found."}, status=status.HTTP_404_NOT_FOUND)
        result = score_answer(answer, question.ideal_answer)
        result["ideal_answer"] = question.ideal_answer
        return Response(result)


# ---------------------------------------------------------------------------
# LaTeX resume + "Match this JD" (careers/latex_resume.py — no LLM / API cost)
# ---------------------------------------------------------------------------

def _latex_status(profile):
    return {"has_latex_resume": bool(profile and profile.resume_latex),
            "latex_resume_filename": profile.resume_latex_filename if profile else "",
            "latex_resume_uploaded_at": profile.resume_latex_uploaded_at if profile else None,
            "pdf_available": bool(latex_resume.pdflatex_path())}


class ProfileLatexView(APIView):
    """POST a .tex file (latex_file) or pasted source ({latex}) as the profile's
    LaTeX resume; GET downloads it; DELETE removes it. Tailoring never edits it."""

    permission_classes = [IsAuthenticated]
    parser_classes = [MultiPartParser, FormParser, JSONParser]
    throttle_scope = "careers_profile_latex"

    def get_throttles(self):
        return [ScopedRateThrottle()] if self.request.method == "POST" else []

    def post(self, request):
        upload = request.FILES.get("latex_file")
        if upload:
            if upload.size > latex_resume.MAX_LATEX_BYTES:
                return Response({"detail": "That LaTeX file is too large (max 200 KB)."}, status=status.HTTP_400_BAD_REQUEST)
            try:
                source = upload.read().decode("utf-8")
            except UnicodeDecodeError:
                return Response({"detail": "Upload the .tex source file (UTF-8 text), not a PDF or zip."},
                                status=status.HTTP_400_BAD_REQUEST)
            filename = upload.name
        else:
            source, filename = str(request.data.get("latex") or ""), "resume.tex"
        try:
            source = latex_resume.validate_latex(source)
        except latex_resume.LatexError as exc:
            return Response({"detail": str(exc)}, status=status.HTTP_400_BAD_REQUEST)

        warning = ""
        if latex_resume.pdflatex_path():  # tell the candidate now, not at download time
            try:
                latex_resume.compile_cached(source)  # also warms the cache for Match this JD
            except (latex_resume.LatexCompileError, latex_resume.LatexUnavailable) as exc:
                warning = f"Saved, but {str(exc)[0].lower()}{str(exc)[1:]}"
        profile, _ = CandidateProfile.objects.get_or_create(user=request.user, defaults={"email": request.user.email or ""})
        profile.resume_latex = source
        profile.resume_latex_filename = (filename or "resume.tex")[-200:]
        profile.resume_latex_uploaded_at = timezone.now()
        profile.save(update_fields=["resume_latex", "resume_latex_filename", "resume_latex_uploaded_at", "updated_at"])
        return Response({**_latex_status(profile), "warning": warning})

    def get(self, request):
        profile = _profile(request.user)
        if not profile or not profile.resume_latex:
            return Response({"detail": "No LaTeX resume uploaded."}, status=status.HTTP_404_NOT_FOUND)
        resp = HttpResponse(profile.resume_latex, content_type="application/x-tex; charset=utf-8")
        resp["Content-Disposition"] = f'attachment; filename="{_safe_name(profile.resume_latex_filename, "resume")}.tex"'
        return resp

    def delete(self, request):
        profile = _profile(request.user)
        if profile:
            profile.resume_latex = profile.resume_latex_filename = ""
            profile.resume_latex_uploaded_at = None
            profile.save(update_fields=["resume_latex", "resume_latex_filename", "resume_latex_uploaded_at", "updated_at"])
        return Response(status=status.HTTP_204_NO_CONTENT)


def _safe_name(name, fallback):
    stem = (name or "").rsplit(".", 1)[0] if "." in (name or "") else (name or "")
    return slugify(stem)[:80] or fallback


def _evidence(profile):
    """Everything else the candidate has told us about their skills."""
    parts = [", ".join(profile.skills or []), ", ".join(profile.certifications or []), profile.headline,
             profile.summary, profile.resume_text]
    for entry in (profile.experience or []) + (profile.projects or []):
        if isinstance(entry, dict):
            parts += [str(v) for v in entry.values()]
    return "\n".join(p for p in parts if p)


def _score_summary(result):
    return {k: result.get(k) for k in ("ats_score", "breakdown", "matched_keywords", "missing_keywords")}


def tailor_quota(user, job_id=None):
    """(limit|None, jobs_used_today, job_id_already_used_today) for Match this JD."""
    used, seen = jobs_used_today(TailoredResume.objects.filter(user=user), job_id)
    return tailor_daily_limit(user), used, seen


def _tailor_limit_response(limit, used):
    return Response(
        {"detail": f"You've matched your resume to {limit} jobs today, the free daily limit. Get ATS Unlimited "
                   f"(₹199/month or ₹1,990/year) for unlimited Match this JD.",
         "code": "tailor_daily_limit", "tailor_quota": {"limit": limit, "used": used}},
        status=status.HTTP_429_TOO_MANY_REQUESTS,
    )


class TailorResumeView(APIView):
    """POST {confirmed_skills?: [...]}: a copy of the profile's LaTeX resume
    tailored to this posting, scored before/after. Deterministic, free."""

    permission_classes = [IsAuthenticated]
    throttle_classes = [ScopedRateThrottle]
    throttle_scope = "careers_tailor"

    def post(self, request, job_id):
        profile = _profile(request.user)
        if not profile or not profile.resume_latex:
            return Response({"detail": "Add your resume's LaTeX source on your profile to use Match this JD.",
                             "code": "no_latex_resume"}, status=status.HTTP_400_BAD_REQUEST)
        job = Job.objects.filter(pk=job_id).first()
        if not job:
            return Response({"detail": "Job not found."}, status=status.HTTP_404_NOT_FOUND)
        limit, used, seen = tailor_quota(request.user, job.pk)
        if over_quota(limit, used, seen):  # cheap pre-check before the tailoring work
            return _tailor_limit_response(limit, used)
        feeds.ensure_description(job)
        confirmed = request.data.get("confirmed_skills") or []
        if not isinstance(confirmed, list):
            return Response({"detail": "confirmed_skills must be a list."}, status=status.HTTP_400_BAD_REQUEST)

        result = latex_resume.tailor(profile.resume_latex, job, evidence_text=_evidence(profile),
                                     confirmed=[str(c)[:100] for c in confirmed[:50]],
                                     add_summary_section=request.data.get("add_summary_section") is True)
        if result["before"]["ats_score"] is None:
            return Response({"detail": "This posting lists no recognisable skills to tailor your resume to."},
                            status=status.HTTP_422_UNPROCESSABLE_ENTITY)
        report = {
            "before": _score_summary(result["before"]), "after": _score_summary(result["after"]),
            "changes": result["changes"], "added_skills": result["added_skills"], "respelled": result["respelled"],
            "confirmable": result["confirmable"], "unchanged_reasons": result["unchanged_reasons"],
            "layout": result["layout"], "suggested_summary": result["suggested_summary"],
        }
        # Serialise per user so parallel requests can't slip past the daily cap.
        with transaction.atomic():
            user = type(request.user).objects.select_for_update().get(pk=request.user.pk)
            limit, used, seen = tailor_quota(user, job.pk)
            if over_quota(limit, used, seen):
                return _tailor_limit_response(limit, used)
            row = TailoredResume.objects.create(
                user=user, job=job, latex=result["latex"], original_score=result["before"]["ats_score"],
                tailored_score=result["after"]["ats_score"], report=report, **JobSnapshot.snapshot_of(job))
        # Today's rows are the daily-quota ledger, so only older ones are pruned.
        stale = (TailoredResume.objects.filter(user=request.user)
                 .exclude(created_at__date=timezone.localdate())
                 .values_list("pk", flat=True)[TailoredResume.KEEP_PER_USER:])
        TailoredResume.objects.filter(pk__in=list(stale)).delete()
        return Response({"id": row.id, "job_id": job.id, "title": row.title, "company": row.company,
                         "pdf_available": bool(latex_resume.pdflatex_path()), "created_at": row.created_at,
                         "tailor_quota": {"limit": limit, "used": used if seen else used + 1}, **report},
                        status=status.HTTP_201_CREATED)


class TailoredResumeFileView(APIView):
    """GET the tailored resume as PDF (compiled with local pdflatex) or as .tex."""

    permission_classes = [IsAuthenticated]

    def get_throttles(self):
        if self.kwargs.get("fmt") == "pdf":
            self.throttle_scope = "careers_tailor_pdf"
            return [ScopedRateThrottle()]
        return []

    def get(self, request, pk, fmt):
        if fmt not in ("pdf", "tex"):
            return Response({"detail": "Unknown format."}, status=status.HTTP_404_NOT_FOUND)
        row = TailoredResume.objects.filter(user=request.user, pk=pk).first()
        if not row:
            return Response({"detail": "Tailored resume not found."}, status=status.HTTP_404_NOT_FOUND)
        profile = _profile(request.user)
        stem = "-".join(filter(None, [_safe_name(profile.full_name if profile else "", ""), "resume",
                                      _safe_name(row.company, "")]))
        if fmt == "tex":
            resp = HttpResponse(row.latex, content_type="application/x-tex; charset=utf-8")
            resp["Content-Disposition"] = f'attachment; filename="{stem}.tex"'
            return resp
        try:  # usually already built (and layout-checked) by TailorResumeView
            pdf = latex_resume.compile_cached(row.latex)
        except latex_resume.LatexUnavailable as exc:
            return Response({"detail": str(exc), "code": "pdf_unavailable"}, status=status.HTTP_503_SERVICE_UNAVAILABLE)
        except latex_resume.LatexCompileError as exc:
            return Response({"detail": str(exc), "code": "latex_compile_error", "log": exc.log[-1500:]},
                            status=status.HTTP_422_UNPROCESSABLE_ENTITY)
        resp = HttpResponse(pdf, content_type="application/pdf")
        resp["Content-Disposition"] = f'attachment; filename="{stem}.pdf"'
        return resp
