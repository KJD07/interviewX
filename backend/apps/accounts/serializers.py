from django.contrib.auth import get_user_model
from django.contrib.auth.password_validation import validate_password
from django.contrib.auth.validators import UnicodeUsernameValidator
from django.core.exceptions import ValidationError as DjangoValidationError
from rest_framework import serializers

from .identity import find_user_by_email, username_taken

User = get_user_model()


class RegisterSerializer(serializers.Serializer):
    """Validates a sign-up. Creating or claiming the account is RegisterView's job."""

    email = serializers.EmailField(max_length=254)
    username = serializers.CharField(max_length=150, validators=[UnicodeUsernameValidator()])
    password = serializers.CharField(write_only=True, max_length=128)
    password2 = serializers.CharField(write_only=True, max_length=128)

    def validate_email(self, value):
        return value.strip().lower()

    def validate_username(self, value):
        value = value.strip()
        # Its own unverified account (same email, signing up again) doesn't
        # count as taking the name.
        email = (self.initial_data.get("email") or "").strip()
        own = find_user_by_email(email) if email else None
        own = own if own is not None and not own.is_email_verified else None
        if username_taken(value, exclude=own):
            raise serializers.ValidationError("A user with that username already exists.")
        return value

    def validate(self, attrs):
        if attrs["password"] != attrs["password2"]:
            raise serializers.ValidationError({"password2": "Passwords do not match."})
        # With the would-be user, so "too similar to your username/email" is checked here too.
        try:
            validate_password(attrs["password"], user=User(username=attrs["username"], email=attrs["email"]))
        except DjangoValidationError as exc:
            raise serializers.ValidationError({"password": list(exc.messages)})
        return attrs


class LoginSerializer(serializers.Serializer):
    email = serializers.EmailField(required=True)
    password = serializers.CharField(required=True, write_only=True)


class VerifyOTPSerializer(serializers.Serializer):
    email = serializers.EmailField(required=True)
    code = serializers.CharField(required=True, min_length=6, max_length=6)
    signup_token = serializers.CharField(required=False, allow_blank=True, max_length=64, default="")


class ResendOTPSerializer(serializers.Serializer):
    email = serializers.EmailField(required=True)
    signup_token = serializers.CharField(required=False, allow_blank=True, max_length=64, default="")


class GoogleAuthSerializer(serializers.Serializer):
    id_token = serializers.CharField(required=True)


class ForgotPasswordSerializer(serializers.Serializer):
    email = serializers.EmailField(required=True)


class ResetPasswordSerializer(serializers.Serializer):
    email = serializers.EmailField(required=True)
    code = serializers.CharField(required=True, min_length=6, max_length=6)
    new_password = serializers.CharField(
        required=True,
        write_only=True,
        validators=[validate_password],
    )
    new_password2 = serializers.CharField(required=True, write_only=True)

    def validate(self, attrs):
        if attrs["new_password"] != attrs["new_password2"]:
            raise serializers.ValidationError({"new_password": "Passwords do not match."})
        return attrs


# Product tours the frontend can record. Keep in sync with
# frontend/src/lib/tours/ (one tour definition per key).
TOUR_KEYS = ("candidate", "enterprise")
TOUR_STATUSES = ("started", "completed", "skipped")


class TourStateSerializer(serializers.Serializer):
    tour = serializers.ChoiceField(choices=TOUR_KEYS)
    status = serializers.ChoiceField(choices=TOUR_STATUSES)
    version = serializers.IntegerField(min_value=1, max_value=1000)
    step = serializers.IntegerField(min_value=0, max_value=500, default=0)
