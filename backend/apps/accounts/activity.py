"""First-party activity with a small, validated event vocabulary."""

import logging
from uuid import NAMESPACE_URL, uuid5

from django.db import DatabaseError, transaction
from django.utils import timezone
from rest_framework import serializers
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.throttling import UserRateThrottle
from rest_framework.views import APIView

from .models import UserActivity

logger = logging.getLogger(__name__)

PAGES = (
    "home", "dashboard", "companies", "skills", "interview", "progress", "jobs",
    "profile", "pricing", "enterprise", "enterprise_talent", "candidate_portal",
    "account", "other",
)
FEATURES_BY_CATEGORY = {
    "account": ("tour_started", "tour_completed", "tour_skipped"),
    "careers": ("tailored_resume_downloaded", "resume_uploaded", "latex_resume_uploaded"),
    "enterprise": ("enterprise_talent_search", "enterprise_invite_sent", "enterprise_dashboard_viewed"),
    "billing": ("checkout_started",),
}
FEATURES = frozenset(event for names in FEATURES_BY_CATEGORY.values() for event in names)


class ActivityInput(serializers.Serializer):
    id = serializers.UUIDField()
    kind = serializers.ChoiceField(choices=("page_view", "feature"))
    name = serializers.CharField(max_length=48)

    def validate(self, attrs):
        choices = PAGES if attrs["kind"] == "page_view" else FEATURES
        if attrs["name"] not in choices:
            raise serializers.ValidationError({"name": "Unknown activity."})
        return attrs


class ActivityThrottle(UserRateThrottle):
    scope = "account_activity"
    rate = "180/min"


class RecordActivityView(APIView):
    permission_classes = [IsAuthenticated]
    throttle_classes = [ActivityThrottle]

    def post(self, request):
        event = ActivityInput(data=request.data)
        event.is_valid(raise_exception=True)
        if not request.user.is_staff:
            data = event.validated_data
            occurred_at = timezone.now()
            event_id = data["id"]
            if data["kind"] == "page_view":
                # Keep the first visit to each section per user per product day.
                day = timezone.localdate(occurred_at)
                event_id = uuid5(NAMESPACE_URL, f"evalulabs.com/activity/page/{day}/{data['name']}")
            UserActivity.objects.get_or_create(
                user=request.user, event_id=event_id,
                defaults={"kind": data["kind"], "name": data["name"], "occurred_at": occurred_at},
            )
        return Response(status=204)


def record_login(user, occurred_at):
    if not user.is_staff:
        try:
            with transaction.atomic():
                UserActivity.objects.create(user=user, kind="login", name="login", occurred_at=occurred_at)
        except DatabaseError:
            logger.exception("Could not record login activity for user %s", user.pk)
