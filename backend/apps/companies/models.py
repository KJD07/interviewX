from django.conf import settings
from django.db import models


class Company(models.Model):
    class Kind(models.TextChoices):
        COMPANY = "company", "Company"
        SKILL = "skill", "Skill"
        ENTERPRISE = "enterprise", "Enterprise (org-private)"

    name = models.CharField(max_length=100)
    tone_style = models.CharField(
        max_length=50,
        help_text='e.g. "formal_strict", "casual_friendly"',
    )
    description = models.TextField(blank=True)
    is_free = models.BooleanField(
        default=False,
        help_text="If true, free-plan users can access this company. Paid plans always see all companies.",
    )
    kind = models.CharField(
        max_length=10,
        choices=Kind.choices,
        default=Kind.COMPANY,
        help_text="'company' = a real company interview. 'skill' = a skill-based practice interview.",
    )
    category = models.CharField(
        max_length=100,
        blank=True,
        help_text="Grouping label for skills (e.g. 'Frontend', 'Backend', 'DevOps'). Unused for companies.",
    )
    organization = models.ForeignKey(
        "enterprise.Organization",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
        related_name="companies",
        help_text=(
            "Set only for kind='enterprise' rows: the org this private question "
            "bank belongs to. Public companies/skills endpoints always exclude "
            "rows with this set — see apps.companies.views."
        ),
    )

    class Meta:
        verbose_name_plural = "Companies"
        ordering = ["name"]

    def __str__(self) -> str:
        return self.name

    def is_accessible_by(self, plan: str) -> bool:
        """Whether a user on the given subscription plan can access this entry."""
        from apps.subscriptions.plans import has_skills

        if self.kind == self.Kind.SKILL:
            return has_skills(plan)
        return plan != "free" or self.is_free


class Role(models.Model):
    company = models.ForeignKey(
        Company,
        on_delete=models.CASCADE,
        related_name="roles",
    )
    title = models.CharField(max_length=100)

    class Meta:
        ordering = ["title"]

    def __str__(self) -> str:
        return f"{self.company.name} — {self.title}"


class Round(models.Model):
    class RoundType(models.TextChoices):
        TECHNICAL = "technical", "Technical"
        BEHAVIORAL = "behavioral", "Behavioral"
        SYSTEM_DESIGN = "system_design", "System Design"
        HR = "hr", "HR"

    role = models.ForeignKey(
        Role,
        on_delete=models.CASCADE,
        related_name="rounds",
    )
    title = models.CharField(max_length=100)
    order = models.IntegerField(default=0)
    round_type = models.CharField(
        max_length=20,
        choices=RoundType.choices,
        default=RoundType.TECHNICAL,
        help_text="Drives the badge/styling on the frontend round picker.",
    )

    class Meta:
        ordering = ["order"]

    @classmethod
    def infer_round_type(cls, title: str) -> str:
        """Best-effort guess of round_type from a human-written round title,
        used by the seed commands so existing seed data doesn't need every
        entry hand-annotated."""
        t = title.lower()
        if "hr" in t or "leadership" in t or "googleyness" in t:
            return cls.RoundType.HR
        if "system design" in t or "design" in t or "architecture" in t or "scalab" in t:
            return cls.RoundType.SYSTEM_DESIGN
        if "behav" in t or "culture" in t or "manager" in t:
            return cls.RoundType.BEHAVIORAL
        return cls.RoundType.TECHNICAL

    def __str__(self) -> str:
        return f"{self.role} / {self.title}"


class InterviewQuestion(models.Model):
    class Status(models.TextChoices):
        PENDING = "pending", "Pending review"
        APPROVED = "approved", "Approved"
        REJECTED = "rejected", "Rejected"

    QUESTION_TYPES = [
        ("mcq", "MCQ"),
        ("coding", "Coding"),
        ("system_design", "System Design"),
        ("behavioral", "Behavioral"),
        ("other", "Other"),
    ]

    # Null for a candidate-submitted question not yet linked to a curated
    # Round (see submitted_* fields below) — an admin attaches the real
    # Round manually once they've verified the submission.
    round = models.ForeignKey(
        Round,
        on_delete=models.CASCADE,
        related_name="questions",
        null=True,
        blank=True,
    )
    question_text = models.TextField()
    question_type = models.CharField(max_length=20, choices=QUESTION_TYPES)
    ideal_answer = models.TextField(blank=True)
    # Coding questions only — pre-filled into the in-interview code editor so
    # the candidate writes just the function body, not surrounding boilerplate.
    starter_code = models.TextField(
        blank=True,
        help_text="Coding questions only: function stub pre-filled into the code editor.",
    )
    language = models.CharField(
        max_length=20,
        blank=True,
        default="javascript",
        help_text="Coding questions only: editor syntax-highlighting language.",
    )
    source_url = models.CharField(max_length=255, blank=True)
    generated_by_ai = models.BooleanField(
        default=False,
        help_text="True if sourced automatically from the web via AI, rather than entered by an admin.",
    )
    # Candidate-submission tracking. Admin/AI-sourced rows leave these unset
    # and default straight to APPROVED so they behave exactly as before.
    status = models.CharField(
        max_length=10,
        choices=Status.choices,
        default=Status.APPROVED,
        help_text="Candidate-submitted questions start 'pending' until an admin verifies them.",
    )
    submitted_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="submitted_questions",
    )
    source_report = models.ForeignKey(
        "interviews.RealInterviewReport",
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="submitted_questions",
        help_text="The real-interview-report submission this question came from, if any.",
    )
    # Free-text company/role/round names as reported by the candidate, kept
    # only until an admin resolves and attaches the real Round above.
    submitted_company_name = models.CharField(max_length=200, blank=True)
    submitted_role_title = models.CharField(max_length=200, blank=True)
    submitted_round_name = models.CharField(max_length=200, blank=True)

    # Generated by the interview worker from the question and its ideal answer
    # (apps/companies/rubrics.py), so a recruiter only uploads questions. Topic
    # tags group questions for weak-topic rollups; rubric points are the short
    # checklist a complete answer covers, which the grader marks per question.
    class RubricStatus(models.TextChoices):
        PENDING = "pending", "Pending"
        READY = "ready", "Ready"
        FAILED = "failed", "Failed"

    topic_tags = models.JSONField(default=list, blank=True)
    rubric_points = models.JSONField(default=list, blank=True)
    rubric_status = models.CharField(
        max_length=10, choices=RubricStatus.choices, default=RubricStatus.PENDING, db_index=True,
    )
    rubric_attempts = models.PositiveSmallIntegerField(default=0)
    rubric_available_at = models.DateTimeField(null=True, blank=True)

    RUBRIC_INPUT_FIELDS = ("question_text", "question_type", "ideal_answer")
    RUBRIC_FIELDS = ("topic_tags", "rubric_points", "rubric_status", "rubric_attempts", "rubric_available_at")

    class Meta:
        ordering = ["id"]

    def __str__(self) -> str:
        return f"[{self.question_type}] {self.question_text[:60]}"

    def save(self, *args, **kwargs):
        # Editing what the rubric was generated from queues a fresh one.
        update_fields = kwargs.get("update_fields")
        if self.pk and self.rubric_status != self.RubricStatus.PENDING and (
            update_fields is None or set(update_fields) & set(self.RUBRIC_INPUT_FIELDS)
        ):
            before = type(self).objects.filter(pk=self.pk).values_list(*self.RUBRIC_INPUT_FIELDS).first()
            if before is not None and before != tuple(getattr(self, name) for name in self.RUBRIC_INPUT_FIELDS):
                self.topic_tags, self.rubric_points = [], []
                self.rubric_status = self.RubricStatus.PENDING
                self.rubric_attempts, self.rubric_available_at = 0, None
                if update_fields is not None:
                    kwargs["update_fields"] = {*update_fields, *self.RUBRIC_FIELDS}
        super().save(*args, **kwargs)