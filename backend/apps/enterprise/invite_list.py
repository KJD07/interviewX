"""Stage, decision, search and sort for the recruiter's Interviews table, as
database queries so the table can be paged. candidate_stage() must stay equal
to OrgCandidateInviteSerializer.get_candidate_status, and the duration and
score rules to its get_duration_seconds / get_scores (test_invite_list.py
compares them)."""

from django.db.models import Case, CharField, DurationField, ExpressionWrapper, F, FloatField, IntegerField, Q, Value, When
from django.db.models.fields.json import KeyTextTransform
from django.db.models.functions import Cast, Collate, Concat, Extract, Floor, Greatest
from django.utils import timezone

from apps.interviews.models import InterviewSession

from .models import OrgCandidateInvite

STAGES = ("live", "pending", "finished", "expired")  # in the order "Status" sorts them
NEWEST = ("-created_at", "-pk")
# Alphabetical the way people expect (case and accents aside), whatever the
# database's own collation is. Ships with Postgres.
ALPHABETICAL = "en-x-icu"

_Session = InterviewSession.Status
_COMPLETED = Q(session__status=_Session.COMPLETED)


def candidate_stage():
    # Opened but never begun: the candidate hasn't started, whatever the row says.
    not_started = (
        Q(status=OrgCandidateInvite.Status.PENDING) | Q(session__awaiting_begin=True) | Q(session__status=_Session.ABANDONED)
    )
    return Case(
        When(not_started & Q(expires_at__lte=timezone.now()), then=Value("expired")),
        When(not_started, then=Value("pending")),
        When(status=OrgCandidateInvite.Status.EXPIRED, then=Value("expired")),
        When(session__status=_Session.IN_PROGRESS, then=Value("live")),
        default=Value("finished"), output_field=CharField(),
    )


def _rank(field, values):
    return Case(*[When(**{field: value}, then=Value(i)) for i, value in enumerate(values)],
                default=Value(len(values)), output_field=IntegerField())


def _seconds():
    """Whole seconds from Begin to the end; NULL until the interview has ended."""
    elapsed = ExpressionWrapper(F("session__ended_at") - F("session__started_at"), output_field=DurationField())
    return Case(
        When(Q(session__awaiting_begin=False, session__ended_at__isnull=False)
             & ~Q(session__status__in=[_Session.IN_PROGRESS, _Session.ABANDONED]),
             then=Greatest(Floor(Extract(elapsed, "epoch", output_field=FloatField())), Value(0.0),
                           output_field=FloatField())),
        default=None, output_field=FloatField(),
    )


def _sorted(rows, key, descending):
    def by(expression):
        return expression.desc() if descending else expression.asc()

    if key == "score":
        # No score always goes last, and a provisional (automatic) score is
        # never ranked among the AI-graded ones, whichever way it is sorted.
        rows = rows.annotate(sort_score=Case(
            When(_COMPLETED, then=Cast(KeyTextTransform("overall", "session__scores"), FloatField())),
            default=None, output_field=FloatField(),
        )).annotate(sort_group=Case(
            When(sort_score__isnull=True, then=Value(2)), When(session__scoring_provisional=True, then=Value(1)),
            default=Value(0), output_field=IntegerField(),
        ))
        return rows.order_by("sort_group", by(F("sort_score")), *NEWEST)
    if key == "duration":
        rows = rows.annotate(sort_seconds=_seconds())
        nulls = {"nulls_last": True}
        order = F("sort_seconds").desc(**nulls) if descending else F("sort_seconds").asc(**nulls)
        return rows.order_by(order, *NEWEST)
    if key == "candidate":
        return rows.order_by(by(Collate(F("candidate_email"), ALPHABETICAL)), *NEWEST)
    if key == "role":
        name = Concat("round__role__title", Value(" "), "round__title", output_field=CharField())
        return rows.order_by(by(Collate(name, ALPHABETICAL)), *NEWEST)
    if key == "status":
        return rows.order_by(by(_rank("stage", STAGES)), *NEWEST)
    if key == "decision":  # selected first, then undecided, then rejected
        return rows.order_by(by(_rank("decision", ("selected", "", "rejected"))), *NEWEST)
    if key == "expires":
        return rows.order_by(by(F("expires_at")), *NEWEST)
    return rows.order_by(*NEWEST) if descending else rows.order_by("created_at", "pk")


def filter_and_sort(rows, params):
    """`params`: stage, decision (selected|rejected|undecided), q, and sort as
    "<column>-asc|desc". Anything unknown is ignored; newest first by default."""
    rows = rows.annotate(stage=candidate_stage())
    if params.get("stage") in STAGES:
        rows = rows.filter(stage=params["stage"])
    decision = params.get("decision")
    if decision in OrgCandidateInvite.Decision.values:
        rows = rows.filter(decision=decision)
    elif decision == "undecided":
        rows = rows.filter(_COMPLETED, decision="")
    query = params.get("q", "").strip()[:200]
    if query:
        space = Value(" ")
        rows = rows.annotate(search_text=Concat(
            "candidate_email", space, "round__role__title", space, "round__title", space, "stage", output_field=CharField(),
        )).filter(search_text__icontains=query)
    key, _, direction = params.get("sort", "").partition("-")
    return _sorted(rows, key, descending=direction != "asc")
