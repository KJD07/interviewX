"""Token refresh that honours the session cutoff (see authentication.py).

Kept apart from authentication.py: importing simplejwt's views there would
load DRF's settings while they are still resolving the auth class.
"""

from django.contrib.auth import get_user_model
from rest_framework_simplejwt.exceptions import InvalidToken
from rest_framework_simplejwt.serializers import TokenRefreshSerializer
from rest_framework_simplejwt.tokens import RefreshToken
from rest_framework_simplejwt.views import TokenRefreshView

from .authentication import token_still_valid


class SessionAwareTokenRefreshSerializer(TokenRefreshSerializer):
    def validate(self, attrs):
        refresh = RefreshToken(attrs["refresh"])  # raises TokenError -> 401 for a bad token
        User = get_user_model()
        user = User.objects.filter(pk=refresh.payload.get("user_id"), is_active=True).first()
        if user is None or not token_still_valid(user, refresh.payload):
            raise InvalidToken("Your session has ended. Please sign in again.")  # 401, like any dead token
        return super().validate(attrs)


class SessionAwareTokenRefreshView(TokenRefreshView):
    serializer_class = SessionAwareTokenRefreshSerializer
