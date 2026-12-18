from datetime import timedelta

from django.conf import settings
from django.db import models
from django.db.models import Q
from django.utils import timezone

from apps.companies.models import Round


class InterviewSession(models.Model):
    class Status(models.TextChoices):
        IN_PROGRESS = "in_progress", "In Progress"
        SCORING = "scoring", "Scoring"
        COMPLETED = "completed", "Completed"
        ABANDONED = "abandoned", "Abandoned"

    class EndReason(models.TextChoices):
        QUESTIONS_COMPLETED = "questions_completed", "All interview questions completed"
        CANDIDATE_ENDED = "candidate_ended", "Ended by the candidate"
        TIME_EXPIRED = "time_expired", "Time limit reached"
        TURN_LIMIT = "turn_limit", "Interview response limit reached"
        FULLSCREEN_EXIT = "fullscreen_exit", "Full-screen session interrupted (browser reported)"
        TAB_HIDDEN = "tab_hidden", "Tab switched or window minimized (browser reported)"
        CAMERA_REQUIRED = "camera_required", "Required camera access unavailable (browser reported)"
        PROCTORING_LIMIT = "proctoring_limit", "Proctoring warning limit reached (browser reported)"

    user = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="sessions",
    )
    round = models.ForeignKey(
        Round,
        on_delete=models.CASCADE,
    )
    status = models.CharField(
        max_length=20,
        choices=Status.choices,
        default=Status.IN_PROGRESS,
    )
    # [{"role": "user"/"ai", "text": "...", "ts": "..."}]
    transcript = models.JSONField(default=list)
    # Private snapshot so mid-interview edits to the question bank cannot
    # change what a candidate is asked or how their submission is assessed.
    question_plan = models.JSONField(default=list, blank=True)
    question_position = models.PositiveSmallIntegerField(default=0)
    # {"communication": 8, "technical": 7, "problem_solving": 9}
    scores = models.JSONField(default=dict)
    feedback = models.TextField(blank=True)
    # Paid-plan-only AI insights: topic-level breakdown + improvement areas.
    # {"topics": [{"name": "...", "score": 7, "note": "..."}],
    #  "improvement_areas": [{"area": "...", "suggestion": "..."}]}
    # Left as {} for free-plan users — we don't even ask the AI for this
    # extra detail on their sessions, to keep their interviews cheap to run.
    insights = models.JSONField(default=dict, blank=True)
    # Time limit for this session, in minutes. Randomized 45-60 at start.
    duration_minutes = models.PositiveIntegerField(default=45)
    started_at = models.DateTimeField(auto_now_add=True)
    deadline_at = models.DateTimeField(null=True, blank=True)
    # Recruiter invites create the session when the candidate opens the
    # interview, but the clock only starts when they press the full-screen
    # start button (BeginInterviewView). Until then there is no deadline and
    # no answers are accepted, so opening the link to look around costs nothing.
    awaiting_begin = models.BooleanField(default=False)
    ended_at = models.DateTimeField(null=True, blank=True)
    end_reason = models.CharField(max_length=24, choices=EndReason.choices, blank=True, default="")
    # Set when the interview is auto-ended because the time limit was hit.
    time_expired = models.BooleanField(default=False)
    # Populated when background scoring fails; user can retry POST .../end/.
    scoring_error = models.TextField(blank=True, default="")
    scoring_available_at = models.DateTimeField(null=True, blank=True)
    scoring_claim = models.UUIDField(null=True, blank=True)
    scoring_attempts = models.PositiveSmallIntegerField(default=0)
    # Why the latest grading attempt failed (exception and check), kept after a
    # later success. Internal: shown in Django admin, never to users.
    scoring_last_error = models.TextField(blank=True, default="")
    # The published result is (partly) an automatic estimate because AI
    # grading failed on the last attempt; insights["provisional"] says how
    # much. A recruiter can retry it (request_scoring(regrade=True)).
    scoring_provisional = models.BooleanField(default=False)

    class Meta:
        ordering = ["-started_at"]
        indexes = [
            models.Index(
                fields=["scoring_available_at", "id"], name="interview_scoring_ready",
                condition=Q(status="scoring", scoring_available_at__isnull=False),
            ),
            models.Index(
                fields=["deadline_at", "id"], name="interview_deadline_ready",
                condition=Q(status="in_progress", deadline_at__isnull=False),
            ),
        ]

    def save(self, *args, **kwargs):
        if self._state.adding and self.deadline_at is None and not self.awaiting_begin:
            self.deadline_at = timezone.now() + timedelta(minutes=self.duration_minutes)
        super().save(*args, **kwargs)

    def __str__(self) -> str:
        return f"Session #{self.pk} — {self.user} / {self.round}"


class RealInterviewReport(models.Model):
    """
    Optional post-interview form (paid plans only) where a candidate can
    report a REAL interview they recently gave elsewhere — company, role,
    rounds, and topics asked. Skippable. Feeds the question-sourcing /
    transcript-mining pipeline with fresh, real-world interview data.
    """

    class HadRecentInterview(models.TextChoices):
        YES = "yes", "Yes"
        NO = "no", "No"

    class Status(models.TextChoices):
        PENDING = "pending", "Pending review"
        APPROVED = "approved", "Approved"
        REJECTED = "rejected", "Rejected"

    # Optional — set when the report was submitted right after a specific
    # EvaluLabs session (for context only); null when submitted on-demand
    # from the dashboard, since the real interview it describes doesn't
    # have to relate to any particular practice session.
    session = models.ForeignKey(
        InterviewSession,
        on_delete=models.CASCADE,
        related_name="real_reports",
        null=True,
        blank=True,
    )
    user = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="real_interview_reports",
    )
    had_recent_interview = models.CharField(
        max_length=3,
        choices=HadRecentInterview.choices,
    )
    # Everything below is blank when had_recent_interview == "no".
    name = models.CharField(max_length=150, blank=True)
    email = models.EmailField(blank=True)
    company_name = models.CharField(max_length=200, blank=True)
    role_title = models.CharField(max_length=200, blank=True)
    round_name = models.CharField(max_length=200, blank=True)
    # [{"round_name": "...", "topics": "...", "questions": ["..."]}, ...] —
    # first entry required when had_recent_interview == "yes", rest
    # optional. "questions" holds the literal questions the candidate was
    # asked in that round (optional) — each becomes a pending
    # InterviewQuestion row (see companies.InterviewQuestion.source_report)
    # for an admin to verify.
    rounds = models.JSONField(default=list, blank=True)
    can_provide_proof = models.BooleanField(default=False)
    # Approving a "yes" report (see admin actions) grants the submitting
    # user 5 bonus interviews, once. Reports with had_recent_interview ==
    # "no" carry no reward and stay pending/rejected only for record-keeping.
    status = models.CharField(
        max_length=10,
        choices=Status.choices,
        default=Status.PENDING,
    )
    reviewed_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    # Separate from `status`/`reviewed_at` above, which track the report
    # text itself. This tracks the CANDIDATE-SUBMITTED QUESTIONS reward: set
    # once an admin has verified (approved) at least one submitted question
    # from this report AND the user held a paid plan at that moment, so a
    # submission with several questions approved in separate admin batches
    # is never rewarded more than once. See apps.companies.admin.
    questions_reward_granted_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ["-created_at"]
        constraints = [
            models.UniqueConstraint(
                fields=["user", "company_name", "round_name"],
                # Literal rather than HadRecentInterview.YES: this runs while
                # the enclosing class body is still executing, so neither the
                # model nor its nested choices class is resolvable yet.
                condition=Q(had_recent_interview="yes"),
                name="unique_real_report_per_user_company_round",
            ),
        ]

    def __str__(self) -> str:
        if self.had_recent_interview == self.HadRecentInterview.NO:
            return f"RealInterviewReport #{self.pk} — {self.user} / no recent interview"
        return f"RealInterviewReport #{self.pk} — {self.user} / {self.company_name} ({self.role_title})"
