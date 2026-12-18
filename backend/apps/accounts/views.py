import hmac
import re

from django.conf import settings
from django.contrib.auth import authenticate, get_user_model
from django.contrib.auth.hashers import make_password
from django.db import transaction
from django.utils import timezone
from rest_framework import status
from rest_framework.permissions import AllowAny, IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView
from rest_framework_simplejwt.tokens import RefreshToken

from apps.subscriptions.plans import effective_monthly_limit, effective_plan, has_unlimited_ats

from .activity import record_login
from .attribution import apply_signup_attribution
from .emails import send_account_exists_email, send_otp_email, send_password_reset_email
from .identity import email_lock, find_user_by_email, unique_username, username_taken
from .models import EmailOTP, PasswordResetOTP
from .throttles import AuthRateThrottle
from .serializers import (
    ForgotPasswordSerializer,
    GoogleAuthSerializer,
    LoginSerializer,
    RegisterSerializer,
    ResendOTPSerializer,
    ResetPasswordSerializer,
    TourStateSerializer,
    VerifyOTPSerializer,
)

User = get_user_model()
import logging

logger = logging.getLogger(__name__)


def _is_partner(user) -> bool:
    from apps.enterprise.models import ReferralPartner

    return ReferralPartner.objects.filter(
        user=user, status=ReferralPartner.Status.ACTIVE
    ).exists()


def _token_response(user) -> dict:
    """Return access + refresh tokens for a given user and mark the user as
    active for analytics.
    """
    user.last_login = timezone.now()
    user.save(update_fields=["last_login"])
    record_login(user, user.last_login)

    refresh = RefreshToken.for_user(user)
    return {
        "access": str(refresh.access_token),
        "refresh": str(refresh),
        "user": {
            "id": user.id,
            "email": user.email,
            "username": user.username,
            "subscription_plan": effective_plan(user),
            "monthly_limit": effective_monthly_limit(user),
            "is_email_verified": user.is_email_verified,
            "auth_provider": user.auth_provider,
            "is_staff": user.is_staff,
            "is_partner": _is_partner(user),
            "can_view_analytics": user.can_view_analytics,
            "platform_free": settings.PLATFORM_FREE,
            "ats_unlimited": has_unlimited_ats(user),
            "tour_state": user.tour_state or {},
        },
    }


SEND_FAILED = (
    "We couldn't send the code email just now. Please try again in a minute."
)
TOO_MANY_CODES = "Too many codes requested. Use the latest code we sent, or try again in an hour."
DEACTIVATED = "This account has been deactivated. Contact support if you think this is a mistake."
INVALID_LOGIN = "Invalid email or password. If you signed up with Google, use Continue with Google."
START_AGAIN = (
    "This sign-up has expired on this device. Sign in, or sign up again, to get a new code."
)


def _issue_otp(user, signup_token: str, pending_username: str = "", pending_password: str = ""):
    """Create and email a verification code. Returns the code, or None if the
    email couldn't be sent (the code is deleted again, so it never counts)."""
    otp = EmailOTP.generate_for_user(user, signup_token, pending_username, pending_password)
    try:
        send_otp_email(user, otp.code)
    except Exception:
        logger.exception("Failed to send OTP email to %s", user.email)
        otp.delete()
        return None
    logger.info("Issued email OTP for %s", user.email)
    return otp


class RegisterView(APIView):
    """
    Starts a sign-up and emails a 6-digit code. No tokens are issued here:
    the account can't be used until the code is confirmed via VerifyEmailView.

    Every answer for a valid form looks the same (201 + a signup_token), so
    the page can't be used to find out whether an address has an account:
    - new address: an unverified account is created with this password;
    - an unverified account exists: it isn't touched; the new username and
      password ride on the code and apply only when *this* browser's code is
      used, so someone signing up with another person's email can't change
      their pending account or hand them a password they know;
    - a verified account exists: nothing changes and the owner is emailed
      that someone tried to sign up with their address.
    """

    permission_classes = [AllowAny]
    throttle_classes = [AuthRateThrottle]
    throttle_scope = "auth"

    def post(self, request):
        serializer = RegisterSerializer(data=request.data)
        if not serializer.is_valid():
            return Response(serializer.errors, status=status.HTTP_400_BAD_REQUEST)
        data = serializer.validated_data
        email, username = data["email"], data["username"]
        token = EmailOTP.new_signup_token()
        accepted = Response(
            {
                "detail": "Account created. Enter the code we emailed you to verify your address.",
                "email": email,
                "requires_verification": True,
                "signup_token": token,
            },
            status=status.HTTP_201_CREATED,
        )

        with transaction.atomic():
            email_lock(email)
            existing = find_user_by_email(email)

            if existing is not None and existing.is_email_verified:
                if not EmailOTP.issued_too_many(existing):
                    # Counted like a code, so this can't be used to flood the owner's inbox.
                    EmailOTP.objects.create(user=existing, code="", is_used=True, signup_token=token)
                    transaction.on_commit(lambda: _notify_account_exists(existing))
                return accepted

            if existing is not None:
                if EmailOTP.issued_too_many(existing):
                    return Response({"detail": TOO_MANY_CODES}, status=status.HTTP_429_TOO_MANY_REQUESTS)
                if not _issue_otp(existing, token, username, make_password(data["password"])):
                    return Response({"detail": SEND_FAILED}, status=status.HTTP_503_SERVICE_UNAVAILABLE)
                return accepted

            if username_taken(username):  # taken between validation and the lock
                return Response({"username": ["A user with that username already exists."]},
                                status=status.HTTP_400_BAD_REQUEST)
            user = User.objects.create_user(username=username, email=email, password=data["password"])
            user.is_email_verified = False
            changed = apply_signup_attribution(user, request.data.get("attribution"))
            user.save(update_fields=["is_email_verified", *changed])
            if not _issue_otp(user, token):
                # Leave nothing behind, so trying again starts clean.
                transaction.set_rollback(True)
                return Response({"detail": SEND_FAILED}, status=status.HTTP_503_SERVICE_UNAVAILABLE)
        return accepted


def _notify_account_exists(user) -> None:
    try:
        send_account_exists_email(user)
    except Exception:
        pass  # logged in send_account_exists_email; the sign-up answer must not differ


class VerifyEmailView(APIView):
    """POST /api/auth/verify-email/  { email, code, signup_token } -> tokens on success.

    The code only works with the signup_token of the sign-up or sign-in that
    asked for it. On success the sign-up's username and password (if it
    carried any) become the account's.
    """

    permission_classes = [AllowAny]
    throttle_classes = [AuthRateThrottle]
    throttle_scope = "auth"

    def post(self, request):
        serializer = VerifyOTPSerializer(data=request.data)
        if not serializer.is_valid():
            return Response(serializer.errors, status=status.HTTP_400_BAD_REQUEST)

        email = serializer.validated_data["email"].lower()
        code = serializer.validated_data["code"]
        token = serializer.validated_data["signup_token"]

        user = find_user_by_email(email)
        if user is None:
            return Response({"detail": "Invalid email or code."}, status=status.HTTP_400_BAD_REQUEST)

        if user.is_email_verified:
            # Never hand out tokens here: this branch is reached without any
            # proof of the code, so it would be a passwordless login.
            return Response(
                {"detail": "This account is already verified. Please log in.", "code": "ALREADY_VERIFIED"},
                status=status.HTTP_400_BAD_REQUEST,
            )

        if not token:
            return Response({"detail": START_AGAIN, "code": "SIGNUP_EXPIRED"}, status=status.HTTP_400_BAD_REQUEST)

        otp = (EmailOTP.objects.filter(user=user, is_used=False, signup_token=token)
               .exclude(code="").order_by("-created_at").first())
        if not otp:
            logger.warning("Verify attempt for %s: no active OTP for this sign-up", email)
            return Response(
                {"detail": "No active code found. Request a new one."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        if otp.is_expired:
            logger.warning("Verify attempt for %s: expired OTP", email)
            return Response({"detail": "Code expired. Request a new one."}, status=status.HTTP_400_BAD_REQUEST)

        if EmailOTP.guesses_exhausted_today(user):
            logger.warning("Verify attempt for %s: daily guess limit reached", email)
            return Response(
                {"detail": "Too many incorrect attempts today. Try again in 24 hours."},
                status=status.HTTP_429_TOO_MANY_REQUESTS,
            )

        if not otp.consume_attempt():
            logger.warning("Verify attempt for %s: too many incorrect attempts", email)
            return Response(
                {"detail": "Too many incorrect attempts. Request a new code."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        if not hmac.compare_digest(otp.code, code):
            remaining = max(EmailOTP.MAX_ATTEMPTS - otp.attempts, 0)
            logger.warning("Incorrect OTP submitted for %s (attempts=%d)", email, otp.attempts)
            return Response(
                {"detail": f"Incorrect code. {remaining} attempt(s) left."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        with transaction.atomic():
            email_lock(email)
            fields = ["is_email_verified"]
            if otp.pending_password:
                user.password = otp.pending_password
                fields.append("password")
            if otp.pending_username and otp.pending_username != user.username \
                    and not username_taken(otp.pending_username, exclude=user):
                user.username = otp.pending_username
                fields.append("username")
            user.is_email_verified = True
            user.save(update_fields=fields)
            # Every other pending code for this address is void now.
            EmailOTP.objects.filter(user=user, is_used=False).update(is_used=True)
        logger.info("Email verified for %s", email)

        return Response(_token_response(user), status=status.HTTP_200_OK)


class ResendOTPView(APIView):
    """POST /api/auth/resend-otp/  { email, signup_token }

    A new code for the same sign-up (it keeps that sign-up's username and
    password). Without the sign-up's token there is nothing to resend: the
    person signs in or signs up again, which proves who is asking.
    """

    permission_classes = [AllowAny]
    throttle_classes = [AuthRateThrottle]
    throttle_scope = "auth"

    def post(self, request):
        serializer = ResendOTPSerializer(data=request.data)
        if not serializer.is_valid():
            return Response(serializer.errors, status=status.HTTP_400_BAD_REQUEST)

        email = serializer.validated_data["email"].lower()
        token = serializer.validated_data["signup_token"]
        user = find_user_by_email(email)
        if user is None:
            # Don't leak whether an email is registered.
            return Response({"detail": "If that account exists, a new code has been sent."})
        if user.is_email_verified:
            return Response({"detail": "This account is already verified. Please log in.", "code": "ALREADY_VERIFIED"})
        previous = (EmailOTP.objects.filter(user=user, signup_token=token).exclude(code="")
                    .order_by("-created_at").first()) if token else None
        if previous is None:
            return Response({"detail": START_AGAIN, "code": "SIGNUP_EXPIRED"}, status=status.HTTP_400_BAD_REQUEST)
        logger.info("Resend OTP requested for %s", email)
        if EmailOTP.issued_too_many(user):
            return Response({"detail": TOO_MANY_CODES}, status=status.HTTP_429_TOO_MANY_REQUESTS)
        if not _issue_otp(user, token, previous.pending_username, previous.pending_password):
            return Response({"detail": SEND_FAILED}, status=status.HTTP_503_SERVICE_UNAVAILABLE)
        return Response({"detail": "A new verification code has been sent."})


class ForgotPasswordView(APIView):
    """POST /api/auth/forgot-password/  { email } -> always a generic response,
    never revealing whether the email is registered."""

    permission_classes = [AllowAny]
    throttle_classes = [AuthRateThrottle]
    throttle_scope = "auth"

    def post(self, request):
        serializer = ForgotPasswordSerializer(data=request.data)
        if not serializer.is_valid():
            return Response(serializer.errors, status=status.HTTP_400_BAD_REQUEST)

        email = serializer.validated_data["email"].lower()
        generic_response = Response(
            {"detail": "If that account exists, a password reset code has been sent."}
        )

        user = find_user_by_email(email)
        if user is None or not user.is_active:
            return generic_response

        if user.auth_provider == "google" and not user.has_usable_password():
            # Nothing to reset — don't leak this, just don't send a code.
            return generic_response
        if PasswordResetOTP.issued_too_many(user) or PasswordResetOTP.guesses_exhausted_today(user):
            return generic_response
        otp = PasswordResetOTP.generate_for_user(user)
        try:
            send_password_reset_email(user, otp.code)
        except Exception:
            otp.delete()  # logged in send_password_reset_email; the answer stays generic
            return generic_response
        logger.info("Password-reset OTP issued for %s", user.email)
        return generic_response


class ResetPasswordView(APIView):
    """POST /api/auth/reset-password/  { email, code, new_password, new_password2 }
    -> tokens on success."""

    permission_classes = [AllowAny]
    throttle_classes = [AuthRateThrottle]
    throttle_scope = "auth"

    def post(self, request):
        serializer = ResetPasswordSerializer(data=request.data)
        if not serializer.is_valid():
            return Response(serializer.errors, status=status.HTTP_400_BAD_REQUEST)

        email = serializer.validated_data["email"].lower()
        code = serializer.validated_data["code"]
        new_password = serializer.validated_data["new_password"]

        user = find_user_by_email(email)
        if user is None or not user.is_active:
            return Response({"detail": "Invalid email or code."}, status=status.HTTP_400_BAD_REQUEST)

        otp = (
            PasswordResetOTP.objects.filter(user=user, is_used=False)
            .order_by("-created_at")
            .first()
        )
        if not otp:
            return Response(
                {"detail": "No active code found. Request a new one."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        if otp.is_expired:
            return Response({"detail": "Code expired. Request a new one."}, status=status.HTTP_400_BAD_REQUEST)

        if PasswordResetOTP.guesses_exhausted_today(user):
            logger.warning("Password-reset attempt for %s: daily guess limit reached", email)
            return Response(
                {"detail": "Too many incorrect attempts today. Try again in 24 hours."},
                status=status.HTTP_429_TOO_MANY_REQUESTS,
            )

        if not otp.consume_attempt():
            return Response(
                {"detail": "Too many incorrect attempts. Request a new code."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        if not hmac.compare_digest(otp.code, code):
            remaining = max(PasswordResetOTP.MAX_ATTEMPTS - otp.attempts, 0)
            logger.warning("Incorrect password-reset OTP for %s (attempts=%d)", email, otp.attempts)
            return Response(
                {"detail": f"Incorrect code. {remaining} attempt(s) left."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        otp.is_used = True
        otp.save(update_fields=["is_used"])

        logger.info("Password reset completed for %s", email)

        user.set_password(new_password)
        # The code proved the mailbox, so an unverified account is verified now.
        user.is_email_verified = True
        # Sign out every other session: tokens issued before now stop working.
        user.tokens_valid_after = timezone.now()
        user.save(update_fields=["password", "is_email_verified", "tokens_valid_after"])
        EmailOTP.objects.filter(user=user, is_used=False).update(is_used=True)

        return Response(_token_response(user), status=status.HTTP_200_OK)


class LoginView(APIView):
    permission_classes = [AllowAny]
    throttle_classes = [AuthRateThrottle]
    throttle_scope = "auth"

    def post(self, request):
        serializer = LoginSerializer(data=request.data)
        if not serializer.is_valid():
            return Response(serializer.errors, status=status.HTTP_400_BAD_REQUEST)

        email = serializer.validated_data["email"]
        password = serializer.validated_data["password"]

        # One answer for "no such account", "wrong password" and "Google-only
        # account", so the form can't be used to find out who has an account.
        invalid = Response({"detail": INVALID_LOGIN}, status=status.HTTP_401_UNAUTHORIZED)

        # Look up by email, then authenticate with the username Django expects
        user_obj = find_user_by_email(email)
        if user_obj is None or not user_obj.has_usable_password():
            return invalid

        user = authenticate(request, username=user_obj.username, password=password)
        if user is None:  # wrong password, or a deactivated account
            return invalid

        if not user.is_email_verified:
            if EmailOTP.issued_too_many(user):
                return Response({"detail": TOO_MANY_CODES}, status=status.HTTP_429_TOO_MANY_REQUESTS)
            logger.info("Login attempt for unverified email %s: issuing OTP", user.email)
            # The password is proven, so this code keeps the account's current one.
            token = EmailOTP.new_signup_token()
            if not _issue_otp(user, token):
                return Response({"detail": SEND_FAILED}, status=status.HTTP_503_SERVICE_UNAVAILABLE)
            return Response(
                {
                    "detail": "Please verify your email before logging in. We've sent you a new code.",
                    "code": "EMAIL_NOT_VERIFIED",
                    "email": user.email,
                    "signup_token": token,
                },
                status=status.HTTP_403_FORBIDDEN,
            )

        return Response(_token_response(user), status=status.HTTP_200_OK)


class GoogleAuthView(APIView):
    """
    POST /api/auth/google/  { id_token }

    Verifies the Google-issued ID token server-side (audience + signature +
    issuer, via Google's own libraries), then logs the user in — creating
    the account on first sign-in. Google has already proven the email is
    real, so these accounts are marked verified immediately.
    """

    permission_classes = [AllowAny]
    throttle_classes = [AuthRateThrottle]
    throttle_scope = "auth"
    staff_only = False

    def post(self, request):
        serializer = GoogleAuthSerializer(data=request.data)
        if not serializer.is_valid():
            return Response(serializer.errors, status=status.HTTP_400_BAD_REQUEST)

        token = serializer.validated_data["id_token"]

        if not settings.GOOGLE_CLIENT_ID:
            return Response(
                {"detail": "Google Sign-In is not configured on the server."},
                status=status.HTTP_501_NOT_IMPLEMENTED,
            )

        from google.auth.transport import requests as google_requests
        from google.oauth2 import id_token as google_id_token

        try:
            idinfo = google_id_token.verify_oauth2_token(
                token, google_requests.Request(), settings.GOOGLE_CLIENT_ID
            )
        except ValueError:
            return Response({"detail": "Invalid Google token."}, status=status.HTTP_401_UNAUTHORIZED)

        if idinfo.get("iss") not in ("accounts.google.com", "https://accounts.google.com"):
            return Response({"detail": "Invalid token issuer."}, status=status.HTTP_401_UNAUTHORIZED)

        if not idinfo.get("email_verified", False):
            return Response(
                {"detail": "Your Google account email is not verified."},
                status=status.HTTP_401_UNAUTHORIZED,
            )

        google_sub = idinfo["sub"]
        email = idinfo["email"].lower()
        is_new_user = False

        # Serialized per address, so two first sign-ins at once can't both
        # create an account (or race for the same username).
        with transaction.atomic():
            email_lock(email)
            user = User.objects.filter(google_sub=google_sub).first()
            if user is None:
                # Link to an existing email/password account if one exists,
                # otherwise create a brand new account.
                user = find_user_by_email(email)
                if user is None:
                    if self.staff_only:
                        return Response(
                            {"detail": "No staff account is linked to this Google account."},
                            status=status.HTTP_403_FORBIDDEN,
                        )
                    # Only characters a username may hold ("o'brien" -> "obrien").
                    base_username = re.sub(r"[^\w.@+-]", "", email.split("@")[0]) or "user"
                    user = User(username=unique_username(base_username), email=email)
                    user.set_unusable_password()
                    apply_signup_attribution(user, request.data.get("attribution"))
                    is_new_user = True

                if not user.is_active:
                    return Response({"detail": DEACTIVATED}, status=status.HTTP_403_FORBIDDEN)
                if not is_new_user and not user.is_email_verified:
                    # The password on a never-verified account may have been set
                    # by someone who doesn't own this mailbox; drop it so linking
                    # Google can't leave them a working login.
                    user.set_unusable_password()
                    EmailOTP.objects.filter(user=user, is_used=False).update(is_used=True)
                user.google_sub = google_sub
                user.auth_provider = "google"
                user.is_email_verified = True
                user.save()

        if not user.is_active:
            return Response({"detail": DEACTIVATED}, status=status.HTTP_403_FORBIDDEN)

        if self.staff_only and not user.is_staff:
            return Response(
                {"detail": "This Google account is not authorized for staff access."},
                status=status.HTTP_403_FORBIDDEN,
            )

        return Response(
            {**_token_response(user), "is_new_user": is_new_user},
            status=status.HTTP_200_OK,
        )


class AdminGoogleAuthView(GoogleAuthView):
    """Google sign-in for existing staff accounts; never creates accounts."""

    staff_only = True


class MeView(APIView):
    """GET /api/auth/me/ — return fresh user data (including interviews_this_month)."""

    permission_classes = [IsAuthenticated]

    def get(self, request):
        user = request.user
        changed_fields = user.sync_subscription_state()
        if changed_fields:
            user.save(update_fields=changed_fields)
        is_sponsored = user.sponsorship_campaign_id is not None
        return Response(
            {
                "id": user.id,
                "email": user.email,
                "username": user.username,
                "subscription_plan": effective_plan(user),
                "monthly_limit": effective_monthly_limit(user),
                "interviews_this_month": (
                    user.sponsorship_interviews_used
                    if is_sponsored
                    else user.interviews_this_month
                ),
                "bonus_interviews": user.bonus_interviews,
                "is_email_verified": user.is_email_verified,
                "auth_provider": user.auth_provider,
                "is_staff": user.is_staff,
                "is_partner": _is_partner(user),
                "can_view_analytics": user.can_view_analytics,
                "platform_free": settings.PLATFORM_FREE,
                "ats_unlimited": has_unlimited_ats(user),
                "tour_state": user.tour_state or {},
            }
        )


class TourStateView(APIView):
    """POST /api/auth/tour/ — record that the user started, finished or
    skipped a product tour: {tour, status, version, step}.

    Each tour key is replaced whole, so a replay overwrites the old entry.
    Returns the user's full tour_state so the frontend cache can mirror it.
    """

    permission_classes = [IsAuthenticated]

    def post(self, request):
        serializer = TourStateSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data
        user = request.user
        state = dict(user.tour_state or {})
        state[data["tour"]] = {
            "status": data["status"],
            "version": data["version"],
            "step": data["step"],
            "at": timezone.now().isoformat(),
        }
        user.tour_state = state
        user.save(update_fields=["tour_state"])
        return Response({"tour_state": state}, status=status.HTTP_200_OK)
