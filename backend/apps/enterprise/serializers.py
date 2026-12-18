from django.utils import timezone
from rest_framework import serializers

from apps.companies.models import InterviewQuestion, Role, Round
from apps.interviews.models import InterviewSession

from .models import Organization, OrgCandidateInvite, ProctoringEvent, EnterpriseLead


class OrganizationSerializer(serializers.ModelSerializer):
    class Meta:
        model = Organization
        fields = [
            "id", "name", "candidate_quota", "candidates_used",
            "contract_ends", "is_active", "live_camera_enabled",
        ]
        read_only_fields = fields


class OrgQuestionSerializer(serializers.ModelSerializer):
    class Meta:
        model = InterviewQuestion
        fields = ["id", "question_text", "question_type", "ideal_answer", "starter_code", "language"]


class OrgRoundSerializer(serializers.ModelSerializer):
    questions = OrgQuestionSerializer(many=True, read_only=True)

    class Meta:
        model = Round
        fields = ["id", "title", "order", "round_type", "questions"]


class OrgRoleSerializer(serializers.ModelSerializer):
    rounds = OrgRoundSerializer(many=True, read_only=True)

    class Meta:
        model = Role
        fields = ["id", "title", "rounds"]


class OrgCandidateInviteSerializer(serializers.ModelSerializer):
    round_title = serializers.CharField(source="round.title", read_only=True)
    role_title = serializers.CharField(source="round.role.title", read_only=True)
    # Pending/Live/Finished/Expired for the dashboard — derived rather than
    # trusting invite.status alone, since invite.status only ever transitions
    # pending -> started (see OrgInviteStartView) and started -> completed is
    # driven by the linked InterviewSession's own status instead (see
    # apps.interviews.scoring).
    candidate_status = serializers.SerializerMethodField()
    # Only populated once the linked session has actually been scored.
    scores = serializers.SerializerMethodField()
    # AI feedback and (paid-plan-gated at grading time) topic/improvement
    # insights — same fields InterviewSessionSerializer exposes, surfaced
    # here too so the dashboard can show a per-candidate detail dropdown
    # without a second request.
    feedback = serializers.SerializerMethodField()
    insights = serializers.SerializerMethodField()
    session_status = serializers.CharField(source="session.status", read_only=True, default=None)
    scoring_error = serializers.SerializerMethodField()
    # The published score is (partly) an automatic estimate: AI grading
    # failed, and a retry can replace it. See InterviewSession.scoring_provisional.
    scoring_provisional = serializers.SerializerMethodField()
    email_delivery = serializers.SerializerMethodField()
    end_reason = serializers.SerializerMethodField()
    # How long the candidate spent in the interview, from pressing Begin to
    # the end, in whole seconds. None until it has ended (or if it never began).
    duration_seconds = serializers.SerializerMethodField()

    class Meta:
        model = OrgCandidateInvite
        fields = [
            "id", "candidate_email", "round", "round_title", "role_title",
            "token", "status", "candidate_status", "scores", "feedback",
            "insights", "session", "created_at", "expires_at", "scoring_error", "scoring_provisional", "email_delivery", "end_reason",
            "session_status", "duration_seconds", "decision",
        ]
        read_only_fields = [
            "id", "token", "status", "candidate_status", "scores", "feedback",
            "insights", "session", "created_at", "round_title", "role_title", "scoring_error", "scoring_provisional", "email_delivery", "end_reason",
            "session_status", "duration_seconds", "decision",
        ]

    def get_duration_seconds(self, obj):
        session = obj.session if obj.session_id else None
        if (
            session is None or session.awaiting_begin or not session.ended_at
            or session.status in (InterviewSession.Status.IN_PROGRESS, InterviewSession.Status.ABANDONED)
        ):
            return None
        return max(0, int((session.ended_at - session.started_at).total_seconds()))

    def get_candidate_status(self, obj):
        # Opened but never begun: the candidate hasn't started, whatever the row says.
        if obj.session_id and (
            obj.session.awaiting_begin or obj.session.status == InterviewSession.Status.ABANDONED
        ):
            return "expired" if obj.is_expired else "pending"
        if obj.status == OrgCandidateInvite.Status.PENDING:
            return "expired" if obj.is_expired else "pending"
        if obj.status == OrgCandidateInvite.Status.EXPIRED:
            return "expired"
        if obj.session_id and obj.session.status == "in_progress":
            return "live"
        return "finished"

    def get_end_reason(self, obj):
        if not obj.session_id or obj.session.status == InterviewSession.Status.IN_PROGRESS:
            return None
        if obj.session.end_reason:
            return obj.session.get_end_reason_display()
        if obj.session.time_expired:
            return InterviewSession.EndReason.TIME_EXPIRED.label
        if obj.session.status == InterviewSession.Status.ABANDONED:
            return "Invite expired before the interview was started"
        return None

    def get_scores(self, obj):
        if obj.session_id and obj.session.status == "completed":
            return obj.session.scores
        return None

    def get_feedback(self, obj):
        if obj.session_id and obj.session.status == "completed":
            return obj.session.feedback
        return None

    def get_insights(self, obj):
        if obj.session_id and obj.session.status == "completed":
            return obj.session.insights
        return None

    def get_scoring_error(self, obj):
        return obj.session.scoring_error if obj.session_id else ""

    def get_scoring_provisional(self, obj):
        return bool(obj.session_id and obj.session.status == "completed" and obj.session.scoring_provisional)

    def get_email_delivery(self, obj):
        if obj.email_failed:
            return "failed"
        if obj.email_sent_at:
            return "sent"
        if obj.email_available_at:
            return "pending"
        return None

    def validate_expires_at(self, value):
        if value <= timezone.now():
            raise serializers.ValidationError("Choose a future expiry date.")
        return value

    def validate_round(self, round_obj):
        organization = self.context["organization"]
        if round_obj.role.company.organization_id != organization.id:
            raise serializers.ValidationError("This round doesn't belong to your organization.")
        return round_obj


INVITE_DETAIL_ONLY_FIELDS = ("feedback", "insights")


class OrgCandidateInviteListSerializer(OrgCandidateInviteSerializer):
    """The recruiter's table: one row per invite, without the AI feedback and
    insights, which the table only shows for an expanded row. Those come from
    OrgCandidateInviteDetailView, one invite at a time, so the list (fetched
    again every few seconds while an interview is live or being scored) stays
    small however many candidates an organization has invited."""

    class Meta(OrgCandidateInviteSerializer.Meta):
        fields = [f for f in OrgCandidateInviteSerializer.Meta.fields if f not in INVITE_DETAIL_ONLY_FIELDS]
        read_only_fields = [
            f for f in OrgCandidateInviteSerializer.Meta.read_only_fields if f not in INVITE_DETAIL_ONLY_FIELDS
        ]


class ProctoringEventSerializer(serializers.ModelSerializer):
    class Meta:
        model = ProctoringEvent
        fields = ["id", "event_type", "confidence", "note", "clip", "occurred_at"]
        read_only_fields = ["id", "occurred_at"]


class EnterpriseLeadCreateSerializer(serializers.Serializer):
    company_name = serializers.CharField(max_length=200)
    contact_name = serializers.CharField(max_length=120, required=False, allow_blank=True, default="")
    contact_email = serializers.EmailField()
    seats_needed = serializers.IntegerField(required=False, min_value=1, max_value=10000, default=50)
    referral_code = serializers.CharField(required=False, allow_blank=True, max_length=40, default="")
    message = serializers.CharField(required=False, allow_blank=True, max_length=2000, default="")

    def create(self, validated_data):
        from .referrals import create_enterprise_lead

        return create_enterprise_lead(**validated_data)


class PartnerRegisterSerializer(serializers.Serializer):
    name = serializers.CharField(required=False, allow_blank=True, max_length=200, default="")
    contact_phone = serializers.CharField(max_length=40)
    contact_email = serializers.EmailField(required=False, allow_blank=True, default="")
    preferred_code = serializers.CharField(required=False, allow_blank=True, max_length=40, default="")
    payout_notes = serializers.CharField(required=False, allow_blank=True, max_length=2000, default="")
