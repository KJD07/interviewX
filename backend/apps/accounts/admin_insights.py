from collections import Counter
from datetime import datetime, time, timedelta

from django.core import signing
from django.core.paginator import Paginator
from django.db.models import Count, Exists, F, Max, OuterRef, Q, Subquery, Sum
from django.db.models.functions import Coalesce, Greatest, TruncDate
from django.http import Http404
from django.utils import timezone
from django.utils.dateparse import parse_datetime
from rest_framework.exceptions import ValidationError
from rest_framework.permissions import BasePermission
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.careers.models import CandidateProfile, JobApplication, ResumeCheck, SavedJob, TailoredResume
from apps.companies.models import Company
from apps.enterprise.models import EnterprisePayment, OrgCandidateInvite, Organization, OrganizationMember, ReferralPartner
from apps.interviews.models import InterviewSession, RealInterviewReport
from apps.reviews.models import Review
from apps.subscriptions.models import PaymentOrder
from apps.subscriptions.plans import PAID_PLANS, PLANS

from .models import ReferralVisit, User, UserActivity

PAGE_SIZE = 25
DAYS = (7, 30, 90, 365)
TIMELINE_CATEGORIES = ("account", "interviews", "careers", "billing", "enterprise")
TIMELINE_PAGE_SIZE = 10
CURSOR_SALT = "accounts.admin.user-traction.v2"


class CanInspectUsers(BasePermission):
    def has_permission(self, request, view):
        user = request.user
        return (
            user.is_authenticated and user.is_staff
            and user.has_perms(("accounts.view_user", "accounts.view_useractivity"))
        )


def _during(queryset, field, start, end):
    return queryset.filter(**{f"{field}__gte": start, f"{field}__lt": end})


def _groups(queryset, field, limit=None):
    rows = queryset.order_by().values(field).annotate(count=Count("pk")).order_by("-count", field)
    return list(rows[:limit])


def _series(queryset, field, amount=None):
    rows = queryset.order_by().annotate(day=TruncDate(field)).values("day")
    return dict(rows.annotate(value=Sum(amount) if amount else Count("pk")).values_list("day", "value"))


def _activity_sources():
    yield UserActivity.objects.filter(user__is_staff=False), "occurred_at", "user_id"
    yield User.objects.filter(is_staff=False), "last_login", "id"
    yield InterviewSession.objects.filter(user__is_staff=False), "started_at", "user_id"
    yield InterviewSession.objects.filter(user__is_staff=False), "ended_at", "user_id"
    yield ResumeCheck.objects.filter(user__is_staff=False), "created_at", "user_id"
    yield SavedJob.objects.filter(user__is_staff=False), "created_at", "user_id"
    yield JobApplication.objects.filter(user__is_staff=False), "applied_at", "user_id"
    yield TailoredResume.objects.filter(user__is_staff=False), "created_at", "user_id"
    yield PaymentOrder.objects.filter(user__is_staff=False, status=PaymentOrder.Status.PAID), "paid_at", "user_id"


def _active_rows(start, end, *, daily=False):
    queries = []
    for queryset, field, user in _activity_sources():
        rows = _during(queryset, field, start, end).order_by()
        if daily:
            rows = rows.annotate(active_day=TruncDate(field)).values_list("active_day", user)
        else:
            rows = rows.values_list(user, flat=True)
        queries.append(rows)
    return queries[0].union(*queries[1:])


class AdminOverviewView(APIView):
    permission_classes = [CanInspectUsers]

    def get(self, request):
        try:
            days = int(request.query_params.get("days", 30))
        except ValueError:
            days = 0
        if days not in DAYS:
            raise ValidationError({"days": "Choose 7, 30, 90, or 365 days."})
        now = timezone.now()
        today = timezone.localdate(now)
        first_day = today - timedelta(days=days - 1)
        start = timezone.make_aware(datetime.combine(first_day, time.min))
        prior_start = timezone.make_aware(datetime.combine(first_day - timedelta(days=days), time.min))

        users = User.objects.filter(is_staff=False)
        signups = _during(users, "date_joined", start, now)
        active = users.filter(pk__in=_active_rows(start, now))
        prior_active = users.filter(pk__in=_active_rows(prior_start, start))
        sessions = InterviewSession.objects.filter(user__is_staff=False)
        enterprise_sessions = sessions.filter(Exists(OrgCandidateInvite.objects.filter(session_id=OuterRef("pk"))))
        practice_sessions = sessions.exclude(pk__in=enterprise_sessions.order_by().values("pk"))
        started = _during(sessions, "started_at", start, now)
        completed = _during(sessions.filter(status=InterviewSession.Status.COMPLETED), "ended_at", start, now)
        orders = PaymentOrder.objects.filter(user__is_staff=False)
        paid = _during(orders.filter(status=PaymentOrder.Status.PAID), "paid_at", start, now)
        checkout = _during(orders, "created_at", start, now).aggregate(
            created=Count("pk"),
            paid=Count("pk", filter=Q(status=PaymentOrder.Status.PAID)),
            failed=Count("pk", filter=Q(status=PaymentOrder.Status.FAILED)),
        )
        enterprise_paid = _during(EnterprisePayment.objects.all(), "paid_at", start, now)
        activities = _during(UserActivity.objects.filter(user__is_staff=False), "occurred_at", start, now)
        cohort_started = started.filter(user_id=OuterRef("pk"), started_at__gte=OuterRef("date_joined"))
        cohort_completed = sessions.filter(
            user_id=OuterRef("pk"), status=InterviewSession.Status.COMPLETED,
            ended_at__gte=OuterRef("date_joined"), ended_at__lt=now,
        )
        cohort_purchased = paid.filter(
            user_id=OuterRef("pk"), plan__in=PAID_PLANS, paid_at__gte=OuterRef("date_joined"),
        )
        cohort = signups.aggregate(
            joined=Count("pk"),
            started=Count("pk", filter=Exists(cohort_started)),
            completed=Count("pk", filter=Exists(cohort_completed)),
            purchased=Count("pk", filter=Exists(cohort_purchased)),
            both=Count("pk", filter=Exists(cohort_completed) & Exists(cohort_purchased)),
        )
        daily_active = Counter(day for day, _ in _active_rows(start, now, daily=True).iterator())
        daily_signups = _series(signups, "date_joined")
        daily_started = _series(started, "started_at")
        daily_completed = _series(completed, "ended_at")
        daily_paid = _series(paid, "paid_at", "amount")
        daily_enterprise = _series(enterprise_paid, "paid_at", "amount_paise")
        daily = []
        for offset in range(days):
            day = first_day + timedelta(days=offset)
            daily.append({
                "date": day,
                "signups": daily_signups.get(day, 0),
                "active": daily_active[day],
                "interviews_started": daily_started.get(day, 0),
                "interviews_completed": daily_completed.get(day, 0),
                "consumer_revenue": daily_paid.get(day, 0),
                "enterprise_revenue": daily_enterprise.get(day, 0),
            })

        def interview_counts(queryset):
            return {
                "started": _during(queryset, "started_at", start, now).count(),
                "completed": _during(
                    queryset.filter(status=InterviewSession.Status.COMPLETED), "ended_at", start, now,
                ).count(),
            }

        career_usage = [
            {"name": name, "count": _during(
                model.objects.filter(user__is_staff=False), field, start, now,
            ).count()}
            for name, model, field in (
                ("resume_checks", ResumeCheck, "created_at"),
                ("saved_jobs", SavedJob, "created_at"),
                ("job_applications", JobApplication, "applied_at"),
                ("tailored_resumes", TailoredResume, "created_at"),
            )
        ]
        return Response({
            "days": days,
            "first_day": first_day,
            "last_day": today,
            "total_accounts": users.count(),
            "signups": cohort["joined"],
            "active": active.count(),
            "previous_active": prior_active.count(),
            "returning": active.filter(pk__in=_active_rows(prior_start, start)).count(),
            "cohort": cohort,
            "daily": daily,
            "practice": interview_counts(practice_sessions),
            "enterprise": {
                **interview_counts(enterprise_sessions),
                "invites": _during(OrgCandidateInvite.objects.all(), "created_at", start, now).count(),
                "revenue": sum(daily_enterprise.values()),
            },
            "consumer_revenue": sum(daily_paid.values()),
            "paid_orders": paid.count(),
            "checkout": checkout,
            "inventory": {
                "companies": Company.objects.filter(kind=Company.Kind.COMPANY).count(),
                "active_organizations": Organization.objects.filter(is_active=True, contract_ends__gt=now).count(),
            },
            "plans": _groups(users, "subscription_plan"),
            "signup_sources": _groups(signups, "signup_source", 15),
            "referral_visits": _groups(_during(ReferralVisit.objects.all(), "visited_at", start, now), "source"),
            "pages": _groups(activities.filter(kind="page_view"), "name", 12),
            "features": _groups(activities.filter(kind="feature"), "name", 12),
            "careers": career_usage,
            "first_recorded_activity": UserActivity.objects.exclude(kind="login").order_by(
                "occurred_at",
            ).values_list("occurred_at", flat=True).first(),
        })


def _account_summary(user):
    return {
        "id": user.pk,
        "email": user.email,
        "username": user.username,
        "name": user.get_full_name(),
        "plan": user.subscription_plan,
        "source": user.signup_source,
        "is_active": user.is_active,
        "is_staff": user.is_staff,
        "verified": user.is_email_verified,
        "joined": user.date_joined,
        "last_login": user.last_login,
        "last_activity": user.last_activity,
    }


def _accounts(queryset):
    latest = [
        Subquery(model.objects.filter(user_id=OuterRef("pk")).order_by(f"-{field}").values(field)[:1])
        for model, field in (
            (UserActivity, "occurred_at"), (InterviewSession, "started_at"), (ResumeCheck, "created_at"),
            (SavedJob, "created_at"), (JobApplication, "applied_at"), (TailoredResume, "created_at"),
        )
    ]
    return queryset.annotate(last_activity=Greatest(
        F("date_joined"), Coalesce("last_login", "date_joined"),
        *(Coalesce(field, "date_joined") for field in latest),
        Coalesce(Subquery(InterviewSession.objects.filter(user_id=OuterRef("pk"), ended_at__isnull=False)
                          .order_by("-ended_at").values("ended_at")[:1]), "date_joined"),
        Coalesce(Subquery(PaymentOrder.objects.filter(user_id=OuterRef("pk"), status=PaymentOrder.Status.PAID,
                                                     paid_at__isnull=False).order_by("-paid_at").values("paid_at")[:1]),
                 "date_joined"),
    ))


class AdminUserDirectoryView(APIView):
    permission_classes = [CanInspectUsers]

    def get(self, request):
        params = request.query_params
        users = User.objects.all()
        search = params.get("q", "").strip()[:200]
        if search:
            query = Q()
            for part in search.split():
                query &= (Q(email__icontains=part) | Q(username__icontains=part)
                          | Q(first_name__icontains=part) | Q(last_name__icontains=part))
            number = search.removeprefix("#")
            if number.isascii() and number.isdecimal() and len(number) <= 18:
                query |= Q(pk=int(number))
            users = users.filter(query)
        plan = params.get("plan")
        if plan in PLANS:
            users = users.filter(subscription_plan=plan)
        status = params.get("status")
        if status in ("active", "disabled"):
            users = users.filter(is_active=status == "active")
        elif status == "unverified":
            users = users.filter(is_email_verified=False)
        elif status == "staff":
            users = users.filter(is_staff=True)
        source = params.get("source", "").strip()
        if source:
            users = users.filter(signup_source__iexact=source)
        order = "-last_activity" if params.get("sort") == "recent" else "-date_joined"
        page = Paginator(_accounts(users).order_by(order, "-pk"), PAGE_SIZE).get_page(params.get("page", 1))
        return Response({
            "results": [_account_summary(user) for user in page],
            "page": page.number,
            "pages": page.paginator.num_pages,
            "total": page.paginator.count,
        })


def _record(model, pk):
    return {"app_label": model._meta.app_label, "model": model._meta.model_name, "id": pk}


def _timeline_sources(user):
    user_row = User.objects.filter(pk=user.pk)
    activity = UserActivity.objects.filter(user=user)
    yield "account", user_row, "date_joined", lambda row: ("Account created", "", False)
    # Frequent career and recruiter actions contribute one row per product day.
    # The max id breaks timestamp ties in the same way as individual records.
    def daily(queryset, field, title, *, link=True):
        groups = queryset.order_by().annotate(day=TruncDate(field)).values("day").annotate(
            latest=Max(field), event_id=Max("pk"), total=Count("pk"),
        )
        return groups, "latest", lambda row: (
            title, f"{row['total']} that day", link and row["total"] == 1,
        )

    yield "enterprise", *daily(
        activity.filter(kind="feature", name="enterprise_invite_sent"), "occurred_at",
        "Invitation batches sent", link=False,
    )
    yield "careers", *daily(
        activity.filter(kind="feature", name="tailored_resume_downloaded"), "occurred_at",
        "Tailored resumes downloaded", link=False,
    )
    sessions = InterviewSession.objects.filter(user=user).select_related("round").annotate(
        enterprise=Exists(OrgCandidateInvite.objects.filter(session_id=OuterRef("pk"))),
    )

    def interview(row, action):
        product = "Enterprise" if row.enterprise else "Practice"
        return (f"{product} interview {action}", row.round.title, True)

    yield "interviews", sessions, "started_at", lambda row: interview(row, "started")
    yield "interviews", sessions.filter(ended_at__isnull=False), "ended_at", lambda row: interview(
        row, "completed" if row.status == InterviewSession.Status.COMPLETED else row.get_status_display().lower(),
    )
    orders = PaymentOrder.objects.filter(user=user).defer("payu_hash")
    yield "billing", orders.filter(status=PaymentOrder.Status.FAILED), "created_at", lambda row: (
        "Failed checkout", row.plan or row.topup_pack, True,
    )
    yield "billing", orders.filter(status=PaymentOrder.Status.PAID, paid_at__isnull=False), "paid_at", lambda row: (
        "Payment received", row.plan or row.topup_pack, True,
    )
    for model, field, label in (
        (ResumeCheck, "created_at", "ATS resume checks"),
        (TailoredResume, "created_at", "Resumes tailored"),
        (JobApplication, "applied_at", "Applications tracked"),
    ):
        yield "careers", *daily(model.objects.filter(user=user), field, label)
    yield "account", Review.objects.filter(user=user).only("created_at", "rating"), "created_at", lambda row: (
        "Review submitted", f"{row.rating} / 5", True,
    )
    yield "interviews", RealInterviewReport.objects.filter(user=user).only(
        "created_at", "company_name",
    ), "created_at", lambda row: ("Real interview report submitted", row.company_name, True)
    yield "enterprise", OrganizationMember.objects.filter(user=user).select_related("organization"), "created_at", lambda row: (
        "Joined organization", row.organization.name, True,
    )
    invites = Q(session__user=user)
    if user.email and user.is_email_verified and not User.objects.filter(
        email__iexact=user.email, is_email_verified=True,
    ).exclude(pk=user.pk).exists():
        invites |= Q(session__isnull=True, candidate_email__iexact=user.email)
    yield "enterprise", OrgCandidateInvite.objects.filter(invites).select_related("organization"), "created_at", lambda row: (
        "Interview invitation", row.organization.name, True,
    )


def _timeline(user, category, token):
    before = None
    if token:
        try:
            account, scope, timestamp, rank, pk = signing.loads(token, salt=CURSOR_SALT)
            moment = parse_datetime(timestamp)
            if account != user.pk or scope != category or not moment:
                raise ValueError
            before = (moment, rank, pk)
        except (signing.BadSignature, TypeError, ValueError):
            raise ValidationError({"cursor": "Invalid activity cursor."})

    events = []
    for rank, (kind, queryset, field, describe) in enumerate(_timeline_sources(user)):
        if category and kind != category:
            continue
        grouped = field == "latest"
        id_field = "event_id" if grouped else "pk"
        if before:
            moment, prior_rank, pk = before
            cutoff = Q(**{f"{field}__lt": moment})
            if rank < prior_rank:
                cutoff |= Q(**{field: moment})
            if rank == prior_rank:
                cutoff |= Q(**{field: moment, f"{id_field}__lt": pk})
            queryset = queryset.filter(cutoff)
        for row in queryset.order_by(f"-{field}", f"-{id_field}")[:TIMELINE_PAGE_SIZE + 1]:
            moment = row[field] if grouped else getattr(row, field)
            pk = row[id_field] if grouped else row.pk
            title, detail, link = describe(row)
            events.append(((moment, rank, pk), {
                "id": f"{rank}-{pk}", "at": moment, "category": kind, "title": title, "detail": detail,
                "record": _record(queryset.model, pk) if link else None,
            }))
    events.sort(key=lambda event: event[0], reverse=True)
    cursor = None
    if len(events) > TIMELINE_PAGE_SIZE:
        moment, rank, pk = events[TIMELINE_PAGE_SIZE - 1][0]
        cursor = signing.dumps((user.pk, category, moment.isoformat(), rank, pk), salt=CURSOR_SALT)
    return {"events": [event for _, event in events[:TIMELINE_PAGE_SIZE]], "next_cursor": cursor}


class AdminUserActivityView(APIView):
    permission_classes = [CanInspectUsers]

    def get(self, request, user_id):
        user = _accounts(User.objects.select_related("sponsorship_campaign")).filter(pk=user_id).first()
        if user is None:
            raise Http404("User not found")
        category = request.query_params.get("category", "")
        if category and category not in TIMELINE_CATEGORIES:
            raise ValidationError({"category": "Unknown activity category."})
        cursor = request.query_params.get("cursor")
        timeline = _timeline(user, category, cursor)
        if cursor:
            return Response(timeline)
        orders = PaymentOrder.objects.filter(user=user, status=PaymentOrder.Status.PAID)
        sessions = InterviewSession.objects.filter(user=user)
        profile = CandidateProfile.objects.filter(user=user).values_list("pk", flat=True).first()
        partner = ReferralPartner.objects.filter(user=user).values_list("pk", flat=True).first()
        return Response({
            **timeline,
            "user": {
                **_account_summary(user),
                "auth_provider": user.auth_provider,
                "subscription_end": user.subscription_end_date,
                "interviews_used": user.interviews_this_month,
                "bonus_interviews": user.bonus_interviews,
                "sponsorship": str(user.sponsorship_campaign) if user.sponsorship_campaign_id else "",
                "signup_campaign": str((user.signup_attribution or {}).get("first_touch", {}).get("utm_campaign", ""))
                if isinstance(user.signup_attribution, dict) and isinstance(user.signup_attribution.get("first_touch"), dict)
                else "",
            },
            "totals": {
                "interviews": sessions.count(),
                "completed": sessions.filter(status=InterviewSession.Status.COMPLETED).count(),
                "paid_orders": orders.count(),
                "paid_amount": orders.aggregate(amount=Sum("amount"))["amount"] or 0,
                "applications": JobApplication.objects.filter(user=user).count(),
            },
            "related": [
                {"label": label, **_record(model, pk)}
                for label, model, pk in (
                    ("Candidate profile", CandidateProfile, profile), ("Referral partner", ReferralPartner, partner),
                )
                if pk is not None
            ],
        })
