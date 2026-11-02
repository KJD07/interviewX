from django.conf import settings
from django.db import models

from .plans import PAID_PLANS


class PaymentOrder(models.Model):
    """Tracks a PayU payment transaction lifecycle."""

    class Status(models.TextChoices):
        CREATED = "created", "Created"
        PAID = "paid", "Paid"
        FAILED = "failed", "Failed"

    user = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="payment_orders",
    )
    payu_txnid = models.CharField(max_length=100, unique=True)
    payu_payment_id = models.CharField(max_length=100, blank=True)
    payu_hash = models.CharField(max_length=255, blank=True)
    plan = models.CharField(
        max_length=20,
        default="max",
        blank=True,
        help_text="Plan this order is for: pro | premium | max. Blank for top-up orders.",
    )
    billing = models.CharField(
        max_length=10,
        default="monthly",
        blank=True,
        help_text="monthly | yearly — how long a plan order's subscription runs. Ignored for top-ups.",
    )
    topup_pack = models.CharField(
        max_length=20,
        blank=True,
        default="",
        help_text="Top-up pack this order is for: spark | boost | power. Blank for plan orders.",
    )
    topup_credits = models.IntegerField(
        default=0,
        help_text="Interview credits granted by this order, if it's a top-up.",
    )
    amount = models.IntegerField(help_text="Amount in paise, e.g. 19900 = ₹199")
    list_amount_paise = models.IntegerField(
        default=0,
        help_text="Pre-discount amount in paise; 0 when no discount was applied.",
    )
    partner_code = models.CharField(
        max_length=40,
        blank=True,
        default="",
        help_text="Partner referral / coupon code applied to this order, if any.",
    )
    discount_percent = models.PositiveSmallIntegerField(
        default=0,
        help_text="Partner discount percent applied to the list price for this order.",
    )
    status = models.CharField(
        max_length=20, choices=Status.choices, default=Status.CREATED
    )
    created_at = models.DateTimeField(auto_now_add=True)
    paid_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ["-created_at"]

    def __str__(self):
        return f"{self.user.email} — {self.payu_txnid} ({self.status})"


class SponsorshipCampaign(models.Model):
    """
    A college/institution partnership: every covered user gets `granted_plan`'s
    feature set while `sponsor_covers_until` is in the future, capped at
    `interview_limit` interviews per `cycle_days`. Created and managed entirely
    through the Django admin — there is no public-facing signup flow or API.

    Coverage is defined two ways, and a campaign may use either or both:
      * `email_domain` — everyone on that domain (e.g. thapar.edu)
      * `SponsorshipMember` rows — an explicit list of individual emails,
        bulk-uploaded from a spreadsheet on the campaign's admin page.
    An explicit member row wins over a domain match (see
    `User.sync_subscription_state()`).

    Attachment/expiry/rollover is evaluated lazily in
    `User.sync_subscription_state()`, the same on-request pattern used for
    regular paid subscriptions (no Celery/cron worker exists in this stack).
    """

    GRANTED_PLAN_CHOICES = [(key, PAID_PLANS[key]["label"]) for key in PAID_PLANS]

    name = models.CharField(max_length=200)
    email_domain = models.CharField(
        max_length=255,
        blank=True,
        default="",
        help_text=(
            "e.g. thapar.edu — everyone with this email domain is covered. "
            "Leave blank for a campaign that covers only the uploaded email list."
        ),
    )
    granted_plan = models.CharField(max_length=20, choices=GRANTED_PLAN_CHOICES)
    interview_limit = models.PositiveIntegerField(
        default=20,
        help_text="Interviews allowed per cycle, independent of granted_plan's own monthly limit.",
    )
    cycle_days = models.PositiveIntegerField(default=30)
    sponsor_covers_until = models.DateTimeField(
        help_text="Coverage ends at this moment unless extended (e.g. the college pays for another cycle)."
    )
    is_active = models.BooleanField(default=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-created_at"]

    def save(self, *args, **kwargs):
        self.email_domain = self.email_domain.strip().lstrip("@").lower()
        super().save(*args, **kwargs)

    def __str__(self):
        return f"{self.name} ({self.email_domain or 'email list'})"


class SponsorshipMember(models.Model):
    """One email explicitly covered by a campaign, independent of its domain.

    Deliberately keyed on the raw email rather than a User FK: the list is
    uploaded before the students sign up, so most rows have no account yet.
    Matching happens by email on each request in
    `User.sync_subscription_state()`, which means a member who registers later
    is picked up on their first authenticated request with no signup hook and
    no pending/attached state to keep in sync.
    """

    campaign = models.ForeignKey(
        SponsorshipCampaign,
        on_delete=models.CASCADE,
        related_name="members",
    )
    email = models.EmailField(db_index=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["email"]
        constraints = [
            models.UniqueConstraint(
                fields=["campaign", "email"], name="unique_email_per_campaign"
            )
        ]

    def save(self, *args, **kwargs):
        self.email = self.email.strip().lower()
        super().save(*args, **kwargs)

    def __str__(self):
        return f"{self.email} → {self.campaign.name}"