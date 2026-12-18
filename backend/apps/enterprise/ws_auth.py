"""Authenticate live-camera WebSocket handshakes using a browser subprotocol."""

from channels.db import database_sync_to_async
from django.contrib.auth.models import AnonymousUser
from rest_framework_simplejwt.exceptions import TokenError
from rest_framework_simplejwt.tokens import AccessToken


@database_sync_to_async
def _get_user_from_token(token: str):
    from django.contrib.auth import get_user_model

    User = get_user_model()
    try:
        validated = AccessToken(token)
        user = User.objects.get(pk=validated["user_id"], is_active=True)
    except (TokenError, KeyError, User.DoesNotExist):
        return AnonymousUser()
    from apps.accounts.authentication import token_still_valid

    return user if token_still_valid(user, validated) else AnonymousUser()


class JWTAuthMiddleware:
    """Read the bearer token from the handshake protocol list."""

    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        token = next(
            (protocol[4:] for protocol in scope.get("subprotocols", []) if protocol.startswith("jwt.")),
            None,
        )
        scope["user"] = await _get_user_from_token(token) if token else AnonymousUser()
        return await self.app(scope, receive, send)


def JWTAuthMiddlewareStack(app):
    return JWTAuthMiddleware(app)
