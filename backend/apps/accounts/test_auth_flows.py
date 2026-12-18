"""Sign-up, verification, sign-in and Google edge cases (one test per known hole)."""

from datetime import timedelta
from unittest.mock import patch

from django.contrib.auth import get_user_model
from django.core import mail
from django.core.cache import cache
from django.test import TestCase, override_settings
from django.utils import timezone
from rest_framework.test import APIClient
from rest_framework_simplejwt.tokens import RefreshToken

from .models import EmailOTP, PasswordResetOTP

User = get_user_model()
PW = "Str0ng-pass-123"


@override_settings(EMAIL_BACKEND="django.core.mail.backends.locmem.EmailBackend")
class AuthFlowTests(TestCase):
    def setUp(self):
        cache.clear()
        # These tests make many auth calls from one address; the 10/min
        # scope has its own test (AuthThrottleTests).
        throttle = patch("rest_framework.throttling.SimpleRateThrottle.allow_request", return_value=True)
        throttle.start()
        self.addCleanup(throttle.stop)
        self.client = APIClient()

    # helpers
    def register(self, email="new@example.com", username="newbie", password=PW, client=None):
        return (client or self.client).post("/api/auth/register/", {
            "email": email, "username": username, "password": password, "password2": password,
        }, format="json")

    def verify(self, email, token, code=None, client=None):
        if code is None:
            code = EmailOTP.objects.filter(signup_token=token).latest("created_at").code
        return (client or self.client).post("/api/auth/verify-email/", {
            "email": email, "code": code, "signup_token": token,
        }, format="json")

    def login(self, email, password=PW):
        return self.client.post("/api/auth/login/", {"email": email, "password": password}, format="json")

    def verified_user(self, email="owner@example.com", username="owner", **extra):
        user = User(username=username, email=email, is_email_verified=True, **extra)
        user.set_password(PW)
        user.save()
        return user

    # 1. someone else signing up with your email can't take the account
    def test_second_signup_cannot_take_over_pending_account(self):
        owner = self.register(email="victim@example.com", username="victim", password="Victim-pass-123").json()
        attacker = self.register(email="victim@example.com", username="attacker", password="Attacker-pass-9").json()

        # The newest email (triggered by the attacker) is useless with the owner's token...
        attacker_code = EmailOTP.objects.filter(signup_token=attacker["signup_token"]).get().code
        res = self.verify("victim@example.com", owner["signup_token"], code=attacker_code)
        self.assertEqual(res.status_code, 400)
        # ...and the owner's own code still works, with the owner's password and username.
        res = self.verify("victim@example.com", owner["signup_token"])
        self.assertEqual(res.status_code, 200)
        user = User.objects.get(email="victim@example.com")
        self.assertEqual(user.username, "victim")
        self.assertTrue(user.check_password("Victim-pass-123"))
        self.assertFalse(user.check_password("Attacker-pass-9"))
        # The attacker's pending code died with the verification.
        self.assertEqual(self.verify("victim@example.com", attacker["signup_token"], code=attacker_code).status_code, 400)

    def test_later_signup_by_real_owner_replaces_squatted_password(self):
        self.register(email="me@example.com", username="squatter", password="Squat-pass-123")
        mine = self.register(email="me@example.com", username="realme", password="Mine-pass-123").json()
        self.assertEqual(self.verify("me@example.com", mine["signup_token"]).status_code, 200)
        user = User.objects.get(email="me@example.com")
        self.assertEqual(user.username, "realme")
        self.assertTrue(user.check_password("Mine-pass-123"))
        self.assertFalse(user.check_password("Squat-pass-123"))

    def test_code_without_signup_token_is_refused(self):
        self.register()
        code = EmailOTP.objects.get().code
        res = self.client.post("/api/auth/verify-email/", {"email": "new@example.com", "code": code}, format="json")
        self.assertEqual(res.status_code, 400)
        self.assertEqual(res.json()["code"], "SIGNUP_EXPIRED")

    # 2. code emails are capped per hour on every path
    def test_code_emails_are_capped(self):
        for i in range(12):
            self.register(username=f"u{i}")
        self.assertEqual(len(mail.outbox), EmailOTP.MAX_CODES_PER_HOUR)
        self.assertEqual(self.register(username="u99").status_code, 429)

        user = User.objects.get(email="new@example.com")
        user.set_password(PW)
        user.save()
        self.assertEqual(self.login("new@example.com").status_code, 429)
        self.assertEqual(len(mail.outbox), EmailOTP.MAX_CODES_PER_HOUR)

    def test_signup_with_verified_email_looks_the_same_and_is_capped(self):
        self.verified_user(email="taken@example.com")
        res = self.register(email="taken@example.com")
        self.assertEqual(res.status_code, 201)
        self.assertIn("signup_token", res.json())
        self.assertEqual(User.objects.filter(email="taken@example.com").count(), 1)
        self.assertTrue(User.objects.get(email="taken@example.com").check_password(PW))
        with self.captureOnCommitCallbacks(execute=True):
            self.register(email="taken@example.com", username="other2")
        self.assertIn("already have", mail.outbox[-1].subject)
        for i in range(12):
            with self.captureOnCommitCallbacks(execute=True):
                self.register(email="taken@example.com", username=f"x{i}")
        self.assertLessEqual(len(mail.outbox), EmailOTP.MAX_CODES_PER_HOUR)

    # 3. deactivated accounts can't sign in with Google
    @override_settings(GOOGLE_CLIENT_ID="cid")
    def test_google_refuses_deactivated_account(self):
        self.verified_user(email="gone@example.com", is_active=False, google_sub="sub-1")
        info = {"iss": "accounts.google.com", "email_verified": True, "sub": "sub-1", "email": "gone@example.com"}
        with patch("google.oauth2.id_token.verify_oauth2_token", return_value=info):
            res = self.client.post("/api/auth/google/", {"id_token": "t"}, format="json")
        self.assertEqual(res.status_code, 403)
        self.assertNotIn("access", res.json())

    # 4. signing up again, and abandoned sign-ups, don't block usernames
    def test_signing_up_again_with_same_username_works(self):
        self.register(password="First-pass-123")
        second = self.register(password="Second-pass-123")
        self.assertEqual(second.status_code, 201)
        self.assertEqual(self.verify("new@example.com", second.json()["signup_token"]).status_code, 200)
        self.assertTrue(User.objects.get(email="new@example.com").check_password("Second-pass-123"))

    def test_abandoned_signup_releases_username_after_a_day(self):
        self.register(email="gone@example.com", username="wanted")
        self.assertEqual(self.register(email="fresh@example.com", username="wanted").status_code, 400)
        User.objects.filter(email="gone@example.com").update(date_joined=timezone.now() - timedelta(days=2))
        self.assertEqual(self.register(email="fresh@example.com", username="wanted").status_code, 201)
        self.assertEqual(User.objects.get(email="fresh@example.com").username, "wanted")

    # 5. a failed code email leaves nothing behind
    def test_email_failure_returns_503_and_leaves_no_account(self):
        with patch("apps.accounts.views.send_otp_email", side_effect=RuntimeError("smtp down")):
            res = self.register()
        self.assertEqual(res.status_code, 503)
        self.assertFalse(User.objects.exists())
        self.assertEqual(self.register().status_code, 201)

    # 6. duplicate email rows no longer crash anything
    def test_duplicate_email_rows_do_not_crash(self):
        self.verified_user(email="dup@example.com", username="dup1")
        User.objects.create_user(username="dup2", email="DUP@example.com", password="other-pass-123")
        self.assertEqual(self.login("dup@example.com").status_code, 200)
        self.assertEqual(self.client.post("/api/auth/forgot-password/", {"email": "dup@example.com"},
                                          format="json").status_code, 200)
        self.assertEqual(self.client.post("/api/auth/resend-otp/", {"email": "dup@example.com"},
                                          format="json").status_code, 200)

    # 7. a password reset verifies the email and ends other sessions
    def test_reset_verifies_email_and_revokes_old_sessions(self):
        self.register()
        user = User.objects.get(email="new@example.com")
        # A session from a minute ago (well before the reset's cutoff).
        earlier = timezone.now() - timedelta(minutes=1)
        old_refresh = RefreshToken.for_user(user)
        old_refresh.set_iat(at_time=earlier)
        old_access = old_refresh.access_token
        old_access.set_iat(at_time=earlier)
        old_access = str(old_access)
        self.client.post("/api/auth/forgot-password/", {"email": "new@example.com"}, format="json")
        code = PasswordResetOTP.objects.get().code
        res = self.client.post("/api/auth/reset-password/", {
            "email": "new@example.com", "code": code,
            "new_password": "Brand-new-pass-1", "new_password2": "Brand-new-pass-1",
        }, format="json")
        self.assertEqual(res.status_code, 200)
        self.assertTrue(User.objects.get(pk=user.pk).is_email_verified)
        self.assertEqual(self.login("new@example.com", "Brand-new-pass-1").status_code, 200)

        stale = APIClient()
        stale.credentials(HTTP_AUTHORIZATION=f"Bearer {old_access}")
        self.assertEqual(stale.get("/api/auth/me/").status_code, 401)
        self.assertEqual(self.client.post("/api/auth/token/refresh/", {"refresh": str(old_refresh)},
                                          format="json").status_code, 401)
        fresh = APIClient()
        fresh.credentials(HTTP_AUTHORIZATION=f"Bearer {res.json()['access']}")
        self.assertEqual(fresh.get("/api/auth/me/").status_code, 200)
        self.assertEqual(self.client.post("/api/auth/token/refresh/", {"refresh": res.json()["refresh"]},
                                          format="json").status_code, 200)

    # 10. the backend, not the page, judges password similarity
    def test_short_email_prefix_does_not_block_passwords(self):
        self.assertEqual(self.register(email="a@example.com", username="ab", password="Batman-rocks-42").status_code, 201)
        res = self.register(email="rahul.sharma@example.com", username="rahulsharma", password="rahulsharma1")
        self.assertEqual(res.status_code, 400)
        self.assertIn("password", res.json())

    # 11. usernames are unique in any case
    def test_usernames_are_case_insensitive(self):
        self.verified_user(username="Rahul")
        self.assertEqual(self.register(username="rahul").status_code, 400)

    # sign-in to an unverified account hands back a token for its code
    def test_login_to_unverified_account_returns_usable_token(self):
        self.register()
        res = self.login("new@example.com")
        self.assertEqual(res.status_code, 403)
        body = res.json()
        self.assertEqual(body["code"], "EMAIL_NOT_VERIFIED")
        self.assertEqual(self.verify("new@example.com", body["signup_token"]).status_code, 200)

    def test_resend_keeps_the_signup_and_needs_its_token(self):
        self.register(password="First-pass-123")
        second = self.register(password="Second-pass-123").json()["signup_token"]
        self.assertEqual(self.client.post("/api/auth/resend-otp/", {"email": "new@example.com"},
                                          format="json").status_code, 400)
        res = self.client.post("/api/auth/resend-otp/", {"email": "new@example.com", "signup_token": second},
                               format="json")
        self.assertEqual(res.status_code, 200)
        self.assertEqual(self.verify("new@example.com", second).status_code, 200)
        self.assertTrue(User.objects.get(email="new@example.com").check_password("Second-pass-123"))

    def test_login_gives_one_answer_for_every_failure(self):
        self.verified_user(email="pw@example.com", username="pw")
        google_only = User(username="g", email="g@example.com", is_email_verified=True, auth_provider="google")
        google_only.set_unusable_password()
        google_only.save()
        answers = {self.login(email, password).json()["detail"] for email, password in [
            ("nobody@example.com", PW), ("pw@example.com", "wrong-pass-123"), ("g@example.com", PW),
        ]}
        self.assertEqual(len(answers), 1)

    @override_settings(GOOGLE_CLIENT_ID="cid")
    def test_google_username_is_cleaned_and_unique(self):
        self.verified_user(username="OBrien", email="someone@example.com")
        info = {"iss": "accounts.google.com", "email_verified": True, "sub": "s9", "email": "o'brien@example.com"}
        with patch("google.oauth2.id_token.verify_oauth2_token", return_value=info):
            res = self.client.post("/api/auth/google/", {"id_token": "t"}, format="json")
        self.assertEqual(res.status_code, 200)
        self.assertEqual(User.objects.get(google_sub="s9").username, "obrien2")
