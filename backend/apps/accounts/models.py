import secrets
import uuid
from datetime import timedelta

from django.contrib.auth.models import AbstractUser
from django.db import models
from django.utils import timezone


class User(AbstractUser):
    """
    Custom user model (spec Section 4).
    Must be set as AUTH_USER_MODEL before the first migration.
    """

    subscription_plan = models.CharField(
        max_length=20,
        default="free",
        help_text="free | pro | premium | max",
    )
    interviews_this_month = models.IntegerField(default=0)
    subscription_end_date = models.DateTimeField(null=True, blank=True)
    bonus_interviews = models.IntegerField(
        default=0,
        help_text=(
            "Extra interview credits bought mid-cycle via top-up packs. "
            "Consumed before counting against the monthly plan limit, and "
            "do NOT reset on billing renewal — unused credits roll over."
        ),
    )
    current_cycle_start = models.DateTimeField(
        default=timezone.now,
        help_text="Start of the current 30-day usage cycle.",
    )

    # --- Institutional sponsorship (college partnerships) ---
    # Fully parallel to the fields above — never overwritten by, and never
    # overwrites, the user's own subscription_plan/interviews_this_month.
    sponsorship_campaign = models.ForeignKey(
        "subscriptions.SponsorshipCampaign",
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="students",
    )
    sponsorship_cycle_start = models.DateTimeField(null=True, blank=True)
    sponsorship_interviews_used = models.IntegerField(default=0)

    can_view_analytics = models.BooleanField(
        default=False,
        help_text=(
            "Allows access to the in-app product analytics dashboard at "
            "/analytics (PostHog-backed). Grant explicitly; not tied to is_staff."
        ),
    )

    # --- Marketing attribution (first/last-touch UTM, click ids, referrer) ---
    # Captured by the frontend and sent once at signup; see attribution.py.
    signup_source = models.CharField(
        max_length=64,
        blank=True,
        default="",
        db_index=True,
        help_text="First-touch utm_source (or referrer host / 'direct') at signup.",
    )
    signup_attribution = models.JSONField(default=dict, blank=True)

    # --- Product tours (frontend walkthroughs) ---
    # One entry per tour key in TOUR_KEYS, e.g.
    # {"candidate": {"status": "completed", "version": 1, "step": 9, "at": "..."}}.
    # Missing key = the user has never been offered that tour. Written only
    # through POST /api/auth/tour/ (TourStateView), which validates the shape.
    tour_state = models.JSONField(default=dict, blank=True)

    def sync_subscription_state(self):
        """Lazily downgrade lapsed subscriptions, roll the monthly interview
        counter over every 30 days, and attach/expire/roll any institutional
        sponsorship. Called on request since there is no Celery/cron worker
        in this project. Returns changed fields."""
        changed = []
        now = timezone.now()

        if (
            self.subscription_plan != "free"
            and self.subscription_end_date is not None
            and self.subscription_end_date <= now
        ):
            self.subscription_plan = "free"
            self.subscription_end_date = None
            changed += ["subscription_plan", "subscription_end_date"]

        if now >= self.current_cycle_start + timedelta(days=30):
            self.interviews_this_month = 0
            elapsed_cycles = max((now - self.current_cycle_start).days // 30, 1)
            self.current_cycle_start = self.current_cycle_start + timedelta(
                days=30 * elapsed_cycles
            )
            changed += ["interviews_this_month", "current_cycle_start"]

        from apps.subscriptions.models import SponsorshipCampaign, SponsorshipMember

        if self.sponsorship_campaign_id is None:
            email = (self.email or "").strip().lower()
            # An explicitly uploaded email wins over a domain-wide campaign, so
            # a named list can grant a different tier/limit than the blanket
            # deal covering the same college.
            member = (
                SponsorshipMember.objects.filter(
                    email=email,
                    campaign__is_active=True,
                    campaign__sponsor_covers_until__gt=now,
                )
                .select_related("campaign")
                .first()
                if email
                else None
            )
            if member:
                campaign = member.campaign
            else:
                domain = email.rsplit("@", 1)[-1] if email else ""
                campaign = (
                    SponsorshipCampaign.objects.filter(
                        email_domain=domain,
                        is_active=True,
                        sponsor_covers_until__gt=now,
                    ).first()
                    if domain
                    else None
                )
            if campaign:
                self.sponsorship_campaign = campaign
                self.sponsorship_cycle_start = now
                self.sponsorship_interviews_used = 0
                changed += [
                    "sponsorship_campaign",
                    "sponsorship_cycle_start",
                    "sponsorship_interviews_used",
                ]
        else:
            campaign = self.sponsorship_campaign
            if not campaign.is_active or now >= campaign.sponsor_covers_until:
                self.sponsorship_campaign = None
                self.sponsorship_cycle_start = None
                self.sponsorship_interviews_used = 0
                changed += [
                    "sponsorship_campaign",
                    "sponsorship_cycle_start",
                    "sponsorship_interviews_used",
                ]
            elif self.sponsorship_cycle_start is None:
                self.sponsorship_cycle_start = now
                changed.append("sponsorship_cycle_start")
            elif now >= self.sponsorship_cycle_start + timedelta(days=campaign.cycle_days):
                self.sponsorship_interviews_used = 0
                elapsed_cycles = max(
                    (now - self.sponsorship_cycle_start).days // campaign.cycle_days, 1
                )
                self.sponsorship_cycle_start = self.sponsorship_cycle_start + timedelta(
                    days=campaign.cycle_days * elapsed_cycles
                )
                changed += ["sponsorship_interviews_used", "sponsorship_cycle_start"]

        return changed

    # --- Email verification / auth provider tracking ---
    is_email_verified = models.BooleanField(default=False)
    auth_provider = models.CharField(
        max_length=20,
        default="email",
        help_text="email | google",
    )
    google_sub = models.CharField(
        max_length=255,
        blank=True,
        null=True,
        unique=True,
        help_text="Google's stable account id ('sub' claim), set for Google sign-ins.",
    )
    # Access/refresh tokens issued before this moment are refused (set on a
    # password reset, so a stolen session stops working). Null = no cutoff.
    tokens_valid_after = models.DateTimeField(null=True, blank=True)

    class Meta:
        verbose_name = "User"
        verbose_name_plural = "Users"

    def __str__(self) -> str:
        return self.email or self.username


class UserActivity(models.Model):
    user = models.ForeignKey(User, on_delete=models.CASCADE, related_name="activity_events")
    event_id = models.UUIDField(default=uuid.uuid4, editable=False)
    kind = models.CharField(max_length=16)
    name = models.CharField(max_length=48)
    occurred_at = models.DateTimeField(default=timezone.now, db_index=True)

    class Meta:
        indexes = [models.Index(fields=["user", "-occurred_at", "-id"], name="ix_activity_user_time")]
        constraints = [models.UniqueConstraint(fields=["user", "event_id"], name="ix_activity_user_event")]


class ReferralVisit(models.Model):
    source = models.CharField(max_length=30, db_index=True)
    visited_at = models.DateTimeField(auto_now_add=True, db_index=True)

    class Meta:
        ordering = ["-visited_at"]

    def __str__(self):
        return f"{self.source} — {self.visited_at:%Y-%m-%d}"


class _OneTimeCodeMixin:
    """Shared guess-limiting for EmailOTP and PasswordResetOTP.

    A code allows MAX_ATTEMPTS guesses, but requesting a new code resets that
    budget, so on its own the per-code limit only slows a brute force down
    (8 codes/hour x 5 guesses = 40 guesses/hour, forever). The account-wide
    daily cap below is what bounds it: after MAX_FAILED_ATTEMPTS_PER_DAY
    guesses across all of a user's codes in 24h, no code of that kind can be
    used or issued until the window passes.
    """

    MAX_FAILED_ATTEMPTS_PER_DAY = 20

    @classmethod
    def issued_too_many(cls, user) -> bool:
        """True once MAX_CODES_PER_HOUR codes were issued in the last hour —
        each new code resets the 5-guess budget, so issuance must be capped."""
        since = timezone.now() - timedelta(hours=1)
        return cls.objects.filter(user=user, created_at__gte=since).count() >= cls.MAX_CODES_PER_HOUR

    @classmethod
    def guesses_exhausted_today(cls, user) -> bool:
        """True once the user has spent MAX_FAILED_ATTEMPTS_PER_DAY guesses on
        codes of this kind in the last 24 hours."""
        since = timezone.now() - timedelta(hours=24)
        used = cls.objects.filter(user=user, created_at__gte=since).aggregate(
            total=models.Sum("attempts")
        )["total"] or 0
        return used >= cls.MAX_FAILED_ATTEMPTS_PER_DAY

    def consume_attempt(self) -> bool:
        """Atomically spend one guess on this code before comparing it.

        Returns False when the code had no guesses left. Doing the check and
        the increment in one UPDATE stops parallel requests from each reading
        attempts=4 and all getting a fifth guess.
        """
        updated = type(self).objects.filter(pk=self.pk, attempts__lt=self.MAX_ATTEMPTS).update(
            attempts=models.F("attempts") + 1
        )
        self.refresh_from_db(fields=["attempts"])
        return bool(updated)

    def register_failed_attempt(self) -> int:
        """Atomically count one wrong guess; returns the new total."""
        type(self).objects.filter(pk=self.pk).update(attempts=models.F("attempts") + 1)
        self.refresh_from_db(fields=["attempts"])
        return self.attempts


class EmailOTP(_OneTimeCodeMixin, models.Model):
    """One-time code used to verify a user's email address before they can log in."""

    OTP_LENGTH = 6
    OTP_VALIDITY_MINUTES = 10
    MAX_ATTEMPTS = 5
    MAX_CODES_PER_HOUR = 8

    user = models.ForeignKey(
        User, on_delete=models.CASCADE, related_name="email_otps"
    )
    code = models.CharField(max_length=OTP_LENGTH)
    created_at = models.DateTimeField(auto_now_add=True)
    is_used = models.BooleanField(default=False)
    attempts = models.PositiveSmallIntegerField(default=0)
    # Ties the code to the browser that asked for it (sign-up or sign-in).
    # The code works only together with this token, so whoever triggers a
    # code for someone else's address can't use it, and the real owner's
    # code isn't spent by someone else signing up with their email.
    signup_token = models.CharField(max_length=64, blank=True, db_index=True)
    # A sign-up over an existing unverified account: the username and
    # (hashed) password to apply once this code proves the mailbox. Blank =
    # keep the account's current ones.
    pending_username = models.CharField(max_length=150, blank=True)
    pending_password = models.CharField(max_length=128, blank=True)

    class Meta:
        ordering = ["-created_at"]

    def __str__(self) -> str:
        return f"OTP for {self.user.email} ({'used' if self.is_used else 'active'})"

    @staticmethod
    def new_signup_token() -> str:
        return secrets.token_urlsafe(32)

    @classmethod
    def generate_for_user(cls, user: "User", signup_token: str = "", pending_username: str = "",
                          pending_password: str = "") -> "EmailOTP":
        # A new code replaces only earlier codes of the same sign-up, never
        # another browser's.
        cls.objects.filter(user=user, is_used=False, signup_token=signup_token).update(is_used=True)
        code = "".join(secrets.choice("0123456789") for _ in range(cls.OTP_LENGTH))
        return cls.objects.create(user=user, code=code, signup_token=signup_token,
                                  pending_username=pending_username, pending_password=pending_password)

    @property
    def is_expired(self) -> bool:
        return timezone.now() > self.created_at + timedelta(
            minutes=self.OTP_VALIDITY_MINUTES
        )

    def is_valid(self) -> bool:
        return not self.is_used and not self.is_expired and self.attempts < self.MAX_ATTEMPTS


class PasswordResetOTP(_OneTimeCodeMixin, models.Model):
    """One-time code used to authorize a password reset. Kept separate from
    EmailOTP so a pending email-verification code and a pending
    password-reset code never invalidate each other."""

    OTP_LENGTH = 6
    OTP_VALIDITY_MINUTES = 10
    MAX_ATTEMPTS = 5
    MAX_CODES_PER_HOUR = 8

    user = models.ForeignKey(
        User, on_delete=models.CASCADE, related_name="password_reset_otps"
    )
    code = models.CharField(max_length=OTP_LENGTH)
    created_at = models.DateTimeField(auto_now_add=True)
    is_used = models.BooleanField(default=False)
    attempts = models.PositiveSmallIntegerField(default=0)

    class Meta:
        ordering = ["-created_at"]

    def __str__(self) -> str:
        return f"Password reset OTP for {self.user.email} ({'used' if self.is_used else 'active'})"


    @classmethod
    def generate_for_user(cls, user: "User") -> "PasswordResetOTP":
        cls.objects.filter(user=user, is_used=False).update(is_used=True)
        code = "".join(secrets.choice("0123456789") for _ in range(cls.OTP_LENGTH))
        return cls.objects.create(user=user, code=code)

    @property
    def is_expired(self) -> bool:
        return timezone.now() > self.created_at + timedelta(
            minutes=self.OTP_VALIDITY_MINUTES
        )

    def is_valid(self) -> bool:
        return not self.is_used and not self.is_expired and self.attempts < self.MAX_ATTEMPTS
