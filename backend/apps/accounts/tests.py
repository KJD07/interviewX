from datetime import datetime, timedelta

from django.contrib.auth import get_user_model
from django.core.cache import cache
from django.test import TestCase, override_settings
from django.urls import reverse
from django.utils import timezone
from rest_framework.test import APIClient

User = get_user_model()


@override_settings(PLATFORM_FREE=False)  # asserts legacy free-tier behaviour
class SubscriptionCycleTests(TestCase):
    """Covers the bug where interviews_this_month never reset and lapsed
    paid subscriptions never downgraded (nothing ever called
    sync_subscription_state / there was no cron)."""

    def _make_user(self, **kwargs):
        defaults = dict(
            username="candidate",
            email="candidate@example.com",
            is_email_verified=True,
        )
        defaults.update(kwargs)
        user = User(**defaults)
        user.set_password("testpass123")
        user.save()
        return user

    def test_free_user_counter_resets_after_30_days(self):
        user = self._make_user(subscription_plan="free", interviews_this_month=2)
        user.current_cycle_start = timezone.now() - timedelta(days=31)
        user.save()

        changed = user.sync_subscription_state()

        self.assertIn("interviews_this_month", changed)
        self.assertEqual(user.interviews_this_month, 0)

    def test_counter_untouched_within_cycle(self):
        user = self._make_user(subscription_plan="free", interviews_this_month=1)
        user.current_cycle_start = timezone.now() - timedelta(days=5)
        user.save()

        changed = user.sync_subscription_state()

        self.assertEqual(changed, [])
        self.assertEqual(user.interviews_this_month, 1)

    def test_lapsed_paid_subscription_downgrades_to_free(self):
        user = self._make_user(
            subscription_plan="pro",
            subscription_end_date=timezone.now() - timedelta(days=1),
        )

        changed = user.sync_subscription_state()

        self.assertIn("subscription_plan", changed)
        self.assertEqual(user.subscription_plan, "free")
        self.assertIsNone(user.subscription_end_date)

    def test_active_paid_subscription_not_touched(self):
        user = self._make_user(
            subscription_plan="pro",
            subscription_end_date=timezone.now() + timedelta(days=10),
        )

        changed = user.sync_subscription_state()

        self.assertNotIn("subscription_plan", changed)
        self.assertEqual(user.subscription_plan, "pro")

    def test_me_endpoint_reflects_synced_state(self):
        user = self._make_user(
            subscription_plan="pro",
            subscription_end_date=timezone.now() - timedelta(days=1),
        )
        client = APIClient()
        client.force_authenticate(user=user)

        resp = client.get(reverse("auth-me"))

        self.assertEqual(resp.status_code, 200)
        self.assertEqual(resp.data["subscription_plan"], "free")

    def test_login_updates_last_login_for_active_user(self):
        user = self._make_user(email="login@example.com", username="loginuser")
        user.set_password("testpass123")
        user.save()

        client = APIClient()
        response = client.post(
            reverse("auth-login"),
            {"email": "login@example.com", "password": "testpass123"},
            format="json",
        )

        self.assertEqual(response.status_code, 200)
        user.refresh_from_db()
        self.assertIsNotNone(user.last_login)


class SponsorshipTests(TestCase):
    """Covers institutional sponsorship campaigns: lazy attach/expire/roll in
    sync_subscription_state(), and that the interview cap is enforced
    independently of the user's own plan/bonus credits."""

    def _make_user(self, **kwargs):
        defaults = dict(
            username="candidate",
            email="candidate@thapar.edu",
            is_email_verified=True,
        )
        defaults.update(kwargs)
        user = User(**defaults)
        user.set_password("testpass123")
        user.save()
        return user

    def _make_campaign(self, **kwargs):
        from apps.subscriptions.models import SponsorshipCampaign

        defaults = dict(
            name="Thapar University Pilot",
            email_domain="thapar.edu",
            granted_plan="premium",
            interview_limit=20,
            cycle_days=30,
            sponsor_covers_until=timezone.now() + timedelta(days=30),
            is_active=True,
        )
        defaults.update(kwargs)
        return SponsorshipCampaign.objects.create(**defaults)

    def test_auto_attaches_on_first_sync_for_matching_domain(self):
        campaign = self._make_campaign()
        user = self._make_user()

        changed = user.sync_subscription_state()

        self.assertIn("sponsorship_campaign", changed)
        self.assertEqual(user.sponsorship_campaign_id, campaign.id)
        self.assertEqual(user.sponsorship_interviews_used, 0)

    def test_no_attach_for_non_matching_domain(self):
        self._make_campaign(email_domain="thapar.edu")
        user = self._make_user(email="candidate@other.edu")

        changed = user.sync_subscription_state()

        self.assertNotIn("sponsorship_campaign", changed)
        self.assertIsNone(user.sponsorship_campaign_id)

    def test_clears_when_coverage_lapses(self):
        campaign = self._make_campaign(
            sponsor_covers_until=timezone.now() - timedelta(days=1)
        )
        user = self._make_user(
            sponsorship_campaign=campaign,
            sponsorship_cycle_start=timezone.now() - timedelta(days=40),
            sponsorship_interviews_used=15,
        )

        changed = user.sync_subscription_state()

        self.assertIn("sponsorship_campaign", changed)
        self.assertIsNone(user.sponsorship_campaign_id)
        self.assertEqual(user.sponsorship_interviews_used, 0)

    def test_clears_when_campaign_deactivated(self):
        campaign = self._make_campaign(is_active=False)
        user = self._make_user(
            sponsorship_campaign=campaign,
            sponsorship_cycle_start=timezone.now(),
        )

        changed = user.sync_subscription_state()

        self.assertIn("sponsorship_campaign", changed)
        self.assertIsNone(user.sponsorship_campaign_id)

    def test_rolls_cycle_after_cycle_days_while_covered(self):
        campaign = self._make_campaign(cycle_days=30)
        user = self._make_user(
            sponsorship_campaign=campaign,
            sponsorship_cycle_start=timezone.now() - timedelta(days=31),
            sponsorship_interviews_used=18,
        )

        changed = user.sync_subscription_state()

        self.assertIn("sponsorship_interviews_used", changed)
        self.assertEqual(user.sponsorship_interviews_used, 0)
        self.assertEqual(user.sponsorship_campaign_id, campaign.id)

    def _add_member(self, campaign, email):
        from apps.subscriptions.models import SponsorshipMember

        return SponsorshipMember.objects.create(campaign=campaign, email=email)

    def test_attaches_via_uploaded_email_on_a_non_matching_domain(self):
        campaign = self._make_campaign(email_domain="")
        self._add_member(campaign, "candidate@gmail.com")
        user = self._make_user(email="candidate@gmail.com")

        changed = user.sync_subscription_state()

        self.assertIn("sponsorship_campaign", changed)
        self.assertEqual(user.sponsorship_campaign_id, campaign.id)

    def test_uploaded_email_is_matched_case_insensitively(self):
        campaign = self._make_campaign(email_domain="")
        self._add_member(campaign, "Candidate@Gmail.com")
        user = self._make_user(email="candidate@gmail.com")

        user.sync_subscription_state()

        self.assertEqual(user.sponsorship_campaign_id, campaign.id)

    def test_uploaded_email_wins_over_a_domain_campaign(self):
        domain_campaign = self._make_campaign(
            name="Thapar blanket", email_domain="thapar.edu", granted_plan="pro"
        )
        list_campaign = self._make_campaign(
            name="Thapar toppers", email_domain="", granted_plan="max"
        )
        self._add_member(list_campaign, "candidate@thapar.edu")
        user = self._make_user(email="candidate@thapar.edu")

        user.sync_subscription_state()

        self.assertEqual(user.sponsorship_campaign_id, list_campaign.id)
        self.assertNotEqual(user.sponsorship_campaign_id, domain_campaign.id)

    def test_email_uploaded_before_the_user_registers_attaches_on_first_sync(self):
        campaign = self._make_campaign(email_domain="")
        self._add_member(campaign, "future@gmail.com")

        # Registration happens after the upload — no signup hook exists, the
        # user is picked up on their first authenticated request.
        user = self._make_user(email="future@gmail.com")
        user.sync_subscription_state()

        self.assertEqual(user.sponsorship_campaign_id, campaign.id)

    def test_no_attach_when_the_member_campaign_has_lapsed(self):
        campaign = self._make_campaign(
            email_domain="", sponsor_covers_until=timezone.now() - timedelta(days=1)
        )
        self._add_member(campaign, "candidate@gmail.com")
        user = self._make_user(email="candidate@gmail.com")

        changed = user.sync_subscription_state()

        self.assertNotIn("sponsorship_campaign", changed)
        self.assertIsNone(user.sponsorship_campaign_id)

    def test_no_attach_when_the_member_campaign_is_inactive(self):
        campaign = self._make_campaign(email_domain="", is_active=False)
        self._add_member(campaign, "candidate@gmail.com")
        user = self._make_user(email="candidate@gmail.com")

        user.sync_subscription_state()

        self.assertIsNone(user.sponsorship_campaign_id)

    def test_uploaded_email_grants_the_campaign_plan_and_limit(self):
        from apps.subscriptions.plans import effective_monthly_limit, effective_plan

        campaign = self._make_campaign(
            email_domain="", granted_plan="max", interview_limit=7
        )
        self._add_member(campaign, "candidate@gmail.com")
        user = self._make_user(email="candidate@gmail.com", subscription_plan="free")

        user.sync_subscription_state()

        self.assertEqual(effective_plan(user), "max")
        self.assertEqual(effective_monthly_limit(user), 7)
        # The user's own plan field is never touched by a campaign.
        self.assertEqual(user.subscription_plan, "free")

    def test_a_blank_domain_campaign_does_not_cover_everyone(self):
        self._make_campaign(email_domain="")
        user = self._make_user(email="stranger@elsewhere.com")

        user.sync_subscription_state()

        self.assertIsNone(user.sponsorship_campaign_id)

    def test_start_interview_blocked_after_sponsorship_cap_regardless_of_bonus(self):
        from apps.companies.models import Company, Role, Round

        campaign = self._make_campaign(interview_limit=1)
        user = self._make_user(
            sponsorship_campaign=campaign,
            sponsorship_cycle_start=timezone.now(),
            sponsorship_interviews_used=1,
            bonus_interviews=5,
        )
        company = Company.objects.create(
            name="TestCo", kind=Company.Kind.COMPANY, tone_style="formal_strict"
        )
        role = Role.objects.create(company=company, title="SDE")
        round_obj = Round.objects.create(role=role, title="Technical")

        client = APIClient()
        client.force_authenticate(user=user)
        resp = client.post(
            reverse("interview-start"), {"round_id": round_obj.id}, format="json"
        )

        self.assertEqual(resp.status_code, 403)
        self.assertEqual(resp.data["code"], "plan_limit_reached")


class PasswordResetTests(TestCase):
    """Covers the forgot-password / reset-password OTP flow."""

    def setUp(self):
        # forgot-password/reset-password share the 'auth' throttle scope with
        # every other view in this module — clear it so an earlier test class
        # (e.g. AuthThrottleTests deliberately exhausting the scope) can't
        # bleed a 429 into these tests when the whole suite runs together.
        cache.clear()

    def _make_user(self, **kwargs):
        defaults = dict(
            username="candidate",
            email="candidate@example.com",
            is_email_verified=True,
        )
        defaults.update(kwargs)
        user = User(**defaults)
        user.set_password("oldpass123")
        user.save()
        return user

    def test_forgot_password_does_not_leak_unknown_email(self):
        client = APIClient()
        resp = client.post(
            reverse("auth-forgot-password"),
            {"email": "nobody@example.com"},
            format="json",
        )
        self.assertEqual(resp.status_code, 200)
        self.assertIn("detail", resp.data)

    def test_forgot_password_creates_otp_for_known_email(self):
        from .models import PasswordResetOTP

        user = self._make_user()
        client = APIClient()
        resp = client.post(
            reverse("auth-forgot-password"),
            {"email": user.email},
            format="json",
        )
        self.assertEqual(resp.status_code, 200)
        self.assertTrue(
            PasswordResetOTP.objects.filter(user=user, is_used=False).exists()
        )

    def test_reset_password_with_correct_code_succeeds_and_issues_tokens(self):
        from .models import PasswordResetOTP

        user = self._make_user()
        otp = PasswordResetOTP.generate_for_user(user)

        client = APIClient()
        resp = client.post(
            reverse("auth-reset-password"),
            {
                "email": user.email,
                "code": otp.code,
                "new_password": "newpass456",
                "new_password2": "newpass456",
            },
            format="json",
        )

        self.assertEqual(resp.status_code, 200)
        self.assertIn("access", resp.data)
        self.assertIn("refresh", resp.data)

        user.refresh_from_db()
        self.assertTrue(user.check_password("newpass456"))

        # Old password no longer works, new one does, via the real login view.
        login_resp = client.post(
            reverse("auth-login"),
            {"email": user.email, "password": "newpass456"},
            format="json",
        )
        self.assertEqual(login_resp.status_code, 200)

    def test_reset_password_with_wrong_code_fails_and_increments_attempts(self):
        from .models import PasswordResetOTP

        user = self._make_user()
        otp = PasswordResetOTP.generate_for_user(user)

        client = APIClient()
        resp = client.post(
            reverse("auth-reset-password"),
            {
                "email": user.email,
                "code": "000000" if otp.code != "000000" else "111111",
                "new_password": "newpass456",
                "new_password2": "newpass456",
            },
            format="json",
        )

        self.assertEqual(resp.status_code, 400)
        otp.refresh_from_db()
        self.assertEqual(otp.attempts, 1)
        user.refresh_from_db()
        self.assertTrue(user.check_password("oldpass123"))

    def _reset(self, client, user, code):
        return client.post(
            reverse("auth-reset-password"),
            {"email": user.email, "code": code, "new_password": "newpass456", "new_password2": "newpass456"},
            format="json",
        )

    def test_code_with_no_guesses_left_rejects_even_the_right_code(self):
        from .models import PasswordResetOTP

        user = self._make_user()
        otp = PasswordResetOTP.generate_for_user(user)
        PasswordResetOTP.objects.filter(pk=otp.pk).update(attempts=PasswordResetOTP.MAX_ATTEMPTS)

        resp = self._reset(APIClient(), user, otp.code)

        self.assertEqual(resp.status_code, 400)
        user.refresh_from_db()
        self.assertTrue(user.check_password("oldpass123"))

    def test_daily_guess_limit_spans_fresh_codes(self):
        """Requesting new codes must not reset the account's daily budget."""
        from .models import PasswordResetOTP

        user = self._make_user()
        # Earlier codes today already used up the whole daily budget.
        spent = PasswordResetOTP.generate_for_user(user)
        PasswordResetOTP.objects.filter(pk=spent.pk).update(
            attempts=PasswordResetOTP.MAX_FAILED_ATTEMPTS_PER_DAY
        )
        fresh = PasswordResetOTP.generate_for_user(user)

        resp = self._reset(APIClient(), user, fresh.code)

        self.assertEqual(resp.status_code, 429)
        user.refresh_from_db()
        self.assertTrue(user.check_password("oldpass123"))

    def test_forgot_password_sends_no_code_once_daily_limit_hit(self):
        from .models import PasswordResetOTP

        user = self._make_user()
        spent = PasswordResetOTP.generate_for_user(user)
        PasswordResetOTP.objects.filter(pk=spent.pk).update(
            attempts=PasswordResetOTP.MAX_FAILED_ATTEMPTS_PER_DAY, is_used=True
        )

        resp = APIClient().post(reverse("auth-forgot-password"), {"email": user.email}, format="json")

        self.assertEqual(resp.status_code, 200)
        self.assertEqual(PasswordResetOTP.objects.filter(user=user).count(), 1)

    def test_old_guesses_outside_24h_window_do_not_count(self):
        from datetime import timedelta

        from django.utils import timezone

        from .models import PasswordResetOTP

        user = self._make_user()
        old = PasswordResetOTP.generate_for_user(user)
        PasswordResetOTP.objects.filter(pk=old.pk).update(
            attempts=PasswordResetOTP.MAX_FAILED_ATTEMPTS_PER_DAY,
            created_at=timezone.now() - timedelta(hours=25),
        )
        fresh = PasswordResetOTP.generate_for_user(user)

        resp = self._reset(APIClient(), user, fresh.code)

        self.assertEqual(resp.status_code, 200)

    def test_reset_password_with_expired_code_fails(self):
        from .models import PasswordResetOTP

        user = self._make_user()
        otp = PasswordResetOTP.generate_for_user(user)
        otp.created_at = timezone.now() - timedelta(minutes=11)
        otp.save(update_fields=["created_at"])

        client = APIClient()
        resp = client.post(
            reverse("auth-reset-password"),
            {
                "email": user.email,
                "code": otp.code,
                "new_password": "newpass456",
                "new_password2": "newpass456",
            },
            format="json",
        )

        self.assertEqual(resp.status_code, 400)

    def test_reset_password_mismatched_confirmation_rejected(self):
        from .models import PasswordResetOTP

        user = self._make_user()
        otp = PasswordResetOTP.generate_for_user(user)

        client = APIClient()
        resp = client.post(
            reverse("auth-reset-password"),
            {
                "email": user.email,
                "code": otp.code,
                "new_password": "newpass456",
                "new_password2": "different789",
            },
            format="json",
        )

        self.assertEqual(resp.status_code, 400)
        user.refresh_from_db()
        self.assertTrue(user.check_password("oldpass123"))


class AuthThrottleTests(TestCase):
    """Covers the missing-rate-limiting bug on /api/auth/*."""

    def test_register_endpoint_is_throttled_after_limit(self):
        client = APIClient()
        url = reverse("auth-register")
        last_status = None
        # settings.py sets the 'auth' scope to 10/min.
        for i in range(11):
            last_status = client.post(
                url,
                {
                    "username": f"user{i}",
                    "email": f"user{i}@example.com",
                    "password": "testpass123",
                    "password2": "testpass123",
                },
                format="json",
            ).status_code
        self.assertEqual(last_status, 429)


class AdminInsightsTests(TestCase):
    """malik/admin Insights charts were undercounting because GROUP BY
    inherited Meta.ordering (one row per record, last write wins at 1)
    and month labels used UTC truncation instead of IST calendar months."""

    def setUp(self):
        self.admin = User.objects.create_superuser(
            username="malik", email="malik@example.com", password="testpass123"
        )
        self.client = APIClient()
        self.client.force_authenticate(self.admin)

    def _insights(self):
        return self.client.get("/api/analytics/referral/dashboard/")

    def test_new_users_by_month_counts_every_signup_in_the_local_month(self):
        import calendar

        from .models import ReferralVisit

        ist = timezone.get_current_timezone()
        # 01:00 IST on the 1st is still the previous month in UTC — these
        # must still bucket as the current local month.
        this_month = timezone.make_aware(
            datetime(timezone.localtime().year, timezone.localtime().month, 1, 1, 0, 0),
            ist,
        )
        prev = this_month - timedelta(days=1)
        last_month = timezone.make_aware(
            datetime(prev.year, prev.month, 10, 12, 0, 0),
            ist,
        )
        for i in range(3):
            user = User.objects.create_user(
                username=f"sep{i}",
                email=f"sep{i}@example.com",
                password="testpass123",
            )
            user.date_joined = this_month
            user.save(update_fields=["date_joined"])
        for i in range(2):
            user = User.objects.create_user(
                username=f"aug{i}",
                email=f"aug{i}@example.com",
                password="testpass123",
            )
            user.date_joined = last_month
            user.save(update_fields=["date_joined"])

        ReferralVisit.objects.create(source="linkedin")
        ReferralVisit.objects.create(source="linkedin")
        ReferralVisit.objects.create(source="reddit")

        resp = self._insights()
        self.assertEqual(resp.status_code, 200)

        this_label = f"{calendar.month_abbr[this_month.month]} {this_month.year}"
        last_label = f"{calendar.month_abbr[last_month.month]} {last_month.year}"
        by_month = {item["month"]: item["count"] for item in resp.data["new_users"]}
        # +1: the staff viewer also joined "now" (this local month).
        self.assertEqual(by_month[this_label], 4)
        self.assertEqual(by_month[last_label], 2)
        self.assertEqual(resp.data["referrals"]["linkedin"], 2)
        self.assertEqual(resp.data["referrals"]["reddit"], 1)


class ProductAnalyticsAccessTests(TestCase):
    def setUp(self):
        self.viewer = User.objects.create_user(
            username="analyst",
            email="analyst@example.com",
            password="testpass123",
        )
        self.viewer.can_view_analytics = True
        self.viewer.save(update_fields=["can_view_analytics"])
        self.other = User.objects.create_user(
            username="regular",
            email="regular@example.com",
            password="testpass123",
        )
        self.client = APIClient()

    def test_requires_can_view_analytics_flag(self):
        self.client.force_authenticate(self.other)
        resp = self.client.get("/api/analytics/product/?period=week")
        self.assertEqual(resp.status_code, 403)

    def test_legacy_referral_prefix_still_works(self):
        self.client.force_authenticate(self.viewer)
        resp = self.client.get("/api/analytics/referral/product/?period=week")
        self.assertEqual(resp.status_code, 200)

    def test_returns_aggregates_for_authorized_user(self):
        self.client.force_authenticate(self.viewer)
        resp = self.client.get("/api/analytics/product/?period=week")
        self.assertEqual(resp.status_code, 200)
        self.assertEqual(resp.data["period"], "week")
        self.assertIn("revenue", resp.data)
        self.assertIn("users", resp.data)
        self.assertIn("features", resp.data)


@override_settings(GOOGLE_CLIENT_ID="test-client-id")
class SignupAttributionTests(TestCase):
    """UTM/referrer attribution sent by the frontend is stored on new users."""

    ATTRIBUTION = {
        "first_touch": {
            "utm_source": "LinkedIn",
            "utm_medium": "social",
            "utm_campaign": "launch",
            "landing_page": "/companies",
            "evil": "dropped",
        },
        "last_touch": {"utm_source": "newsletter", "gclid": "x" * 1000},
        "junk": {"utm_source": "nope"},
    }

    def setUp(self):
        cache.clear()

    def _register(self, email="new@example.com", attribution=None):
        body = {
            "username": email.split("@")[0],
            "email": email,
            "password": "Str0ng-pass-123",
            "password2": "Str0ng-pass-123",
        }
        if attribution is not None:
            body["attribution"] = attribution
        with self.settings(EMAIL_BACKEND="django.core.mail.backends.locmem.EmailBackend"):
            return APIClient().post(reverse("auth-register"), body, format="json")

    def test_register_stores_sanitized_attribution(self):
        resp = self._register(attribution=self.ATTRIBUTION)
        self.assertEqual(resp.status_code, 201)

        user = User.objects.get(email="new@example.com")
        self.assertEqual(user.signup_source, "linkedin")
        self.assertEqual(set(user.signup_attribution), {"first_touch", "last_touch"})
        self.assertNotIn("evil", user.signup_attribution["first_touch"])
        self.assertEqual(len(user.signup_attribution["last_touch"]["gclid"]), 300)

    def test_register_without_attribution_is_direct(self):
        self._register(email="plain@example.com")
        user = User.objects.get(email="plain@example.com")
        self.assertEqual(user.signup_source, "direct")
        self.assertEqual(user.signup_attribution, {})

    def test_referrer_host_used_when_no_utm(self):
        self._register(
            email="ref@example.com",
            attribution={"first_touch": {"referrer": "https://www.reddit.com/r/developersIndia"}},
        )
        self.assertEqual(User.objects.get(email="ref@example.com").signup_source, "reddit.com")

    def test_garbage_attribution_does_not_break_signup(self):
        resp = self._register(email="junk@example.com", attribution="not-a-dict")
        self.assertEqual(resp.status_code, 201)

    def _google(self, sub, email, attribution=None):
        from unittest import mock

        idinfo = {
            "iss": "accounts.google.com",
            "email_verified": True,
            "sub": sub,
            "email": email,
        }
        with mock.patch(
            "apps.accounts.views.google_id_token.verify_oauth2_token", return_value=idinfo
        ):
            return APIClient().post(
                reverse("auth-google"),
                {"id_token": "t", "attribution": attribution or {}},
                format="json",
            )

    def test_google_signup_stores_attribution_and_flags_new_user(self):
        resp = self._google("g-1", "g1@example.com", self.ATTRIBUTION)
        self.assertEqual(resp.status_code, 200)
        self.assertTrue(resp.data["is_new_user"])
        self.assertEqual(User.objects.get(email="g1@example.com").signup_source, "linkedin")

        again = self._google("g-1", "g1@example.com", {"first_touch": {"utm_source": "ads"}})
        self.assertFalse(again.data["is_new_user"])
        self.assertEqual(User.objects.get(email="g1@example.com").signup_source, "linkedin")


class VerifyEmailSecurityTests(TestCase):
    def setUp(self):
        cache.clear()
        self.client = APIClient()

    def test_verified_account_gets_no_tokens_without_a_code(self):
        User.objects.create_user(
            username="victim", email="victim@example.com", password="x-Strong-pass-1", is_email_verified=True
        )
        res = self.client.post(
            "/api/auth/verify-email/", {"email": "victim@example.com", "code": "000000"}, format="json"
        )
        self.assertEqual(res.status_code, 400)
        self.assertNotIn("access", res.json())
        self.assertNotIn("tokens", res.json())


class TourStateTests(TestCase):
    """POST /api/auth/tour/ records product-tour progress per tour key, and
    /me + the login payload return it so the frontend can cache it."""

    def setUp(self):
        self.user = User.objects.create_user(
            username="tourist",
            email="tourist@example.com",
            password="testpass123",
            is_email_verified=True,
        )
        self.client = APIClient()
        self.client.force_authenticate(self.user)

    def _post(self, **data):
        return self.client.post("/api/auth/tour/", data, format="json")

    def test_new_user_has_empty_tour_state_in_me(self):
        res = self.client.get("/api/auth/me/")
        self.assertEqual(res.status_code, 200)
        self.assertEqual(res.json()["tour_state"], {})

    def test_records_tour_and_returns_full_state(self):
        res = self._post(tour="candidate", status="completed", version=1, step=8)
        self.assertEqual(res.status_code, 200)
        entry = res.json()["tour_state"]["candidate"]
        self.assertEqual(entry["status"], "completed")
        self.assertEqual(entry["version"], 1)
        self.assertEqual(entry["step"], 8)
        self.assertIn("at", entry)
        self.user.refresh_from_db()
        self.assertEqual(self.user.tour_state["candidate"]["status"], "completed")

    def test_tours_are_tracked_independently_and_replays_overwrite(self):
        self._post(tour="candidate", status="skipped", version=1, step=2)
        self._post(tour="enterprise", status="started", version=1)
        self._post(tour="candidate", status="completed", version=1, step=8)
        self.user.refresh_from_db()
        self.assertEqual(self.user.tour_state["candidate"]["status"], "completed")
        self.assertEqual(self.user.tour_state["enterprise"]["status"], "started")
        self.assertEqual(self.user.tour_state["enterprise"]["step"], 0)

    def test_rejects_unknown_tour_status_and_bad_version(self):
        self.assertEqual(self._post(tour="admin", status="completed", version=1).status_code, 400)
        self.assertEqual(self._post(tour="candidate", status="done", version=1).status_code, 400)
        self.assertEqual(self._post(tour="candidate", status="completed", version=0).status_code, 400)
        self.user.refresh_from_db()
        self.assertEqual(self.user.tour_state, {})

    def test_requires_authentication(self):
        res = APIClient().post(
            "/api/auth/tour/",
            {"tour": "candidate", "status": "completed", "version": 1},
            format="json",
        )
        self.assertEqual(res.status_code, 401)

    def test_login_payload_includes_tour_state(self):
        self._post(tour="enterprise", status="completed", version=1, step=5)
        res = APIClient().post(
            "/api/auth/login/",
            {"email": "tourist@example.com", "password": "testpass123"},
            format="json",
        )
        self.assertEqual(res.status_code, 200)
        self.assertEqual(res.json()["user"]["tour_state"]["enterprise"]["status"], "completed")
