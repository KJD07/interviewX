import asyncio
import os

from channels.routing import ProtocolTypeRouter, URLRouter
from channels.security.websocket import OriginValidator
from django.conf import settings
from django.core.asgi import get_asgi_application

os.environ.setdefault("DJANGO_SETTINGS_MODULE", "config.settings")

# get_asgi_application() must run before importing anything that touches
# models (it populates the app registry) — apps.enterprise.routing imports
# its consumer, which imports models, so it's imported only after this line.
django_asgi_app = get_asgi_application()

from apps.enterprise.routing import websocket_urlpatterns  # noqa: E402
from apps.enterprise.ws_auth import JWTAuthMiddlewareStack  # noqa: E402

class BoundedAPI:
    def __init__(self, app):
        self.app = app
        self.requests = asyncio.Semaphore(settings.API_MAX_IN_FLIGHT)
        self.uploads = asyncio.Semaphore(4)

    async def __call__(self, scope, receive, send):
        path = scope["path"]
        if not path.startswith("/api/"):
            await self.app(scope, receive, send)
            return
        slots = self.uploads if path.endswith("/proctoring-events/") else self.requests
        try:
            await asyncio.wait_for(slots.acquire(), settings.API_QUEUE_TIMEOUT_SECONDS)
        except TimeoutError:
            headers = [
                (b"content-type", b"application/json"),
                (b"retry-after", b"1"),
                (b"cache-control", b"no-store"),
                (b"vary", b"Origin"),
            ]
            origin = dict(scope.get("headers", [])).get(b"origin", b"")
            if origin.decode("latin-1") in settings.CORS_ALLOWED_ORIGINS:
                headers.append((b"access-control-allow-origin", origin))
            await send({"type": "http.response.start", "status": 503, "headers": headers})
            await send({
                "type": "http.response.body",
                "body": b'{"code":"service_busy","detail":"The service is busy. Please retry shortly."}',
            })
            return
        try:
            await self.app(scope, receive, send)
        finally:
            slots.release()


application = ProtocolTypeRouter(
    {
        "http": BoundedAPI(django_asgi_app),
        "websocket": OriginValidator(
            JWTAuthMiddlewareStack(URLRouter(websocket_urlpatterns)),
            settings.CORS_ALLOWED_ORIGINS,
        ),
    }
)
