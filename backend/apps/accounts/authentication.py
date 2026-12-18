"""JWT checks on top of simplejwt: a password reset signs out old sessions.

`User.tokens_valid_after` is set when the password is reset; any access or
refresh token issued before it is refused, here and on token refresh.
"""

from rest_framework import exceptions
from rest_framework_simplejwt.authentication import JWTAuthentication


def token_still_valid(user, token) -> bool:
    """False if the token was issued before the user's session cutoff."""
    cutoff = getattr(user, "tokens_valid_after", None)
    if cutoff is None:
        return True
    # `iat` is whole seconds; a token from the cutoff's own second still counts.
    return int(token.get("iat", 0)) >= int(cutoff.timestamp())


class SessionAwareJWTAuthentication(JWTAuthentication):
    def get_user(self, validated_token):
        user = super().get_user(validated_token)  # also refuses deactivated users
        if not token_still_valid(user, validated_token):
            raise exceptions.AuthenticationFailed("Your session has ended. Please sign in again.", code="token_revoked")
        return user
