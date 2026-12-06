import time

from django.core.cache.backends.locmem import LocMemCache
from redis.exceptions import RedisError
from rest_framework.throttling import UserRateThrottle


class InterviewThrottle(UserRateThrottle):
    """Keep active interview traffic rate-limited if the shared cache is unavailable."""

    fallback = LocMemCache("interview-throttle-fallback", {"MAX_ENTRIES": 10000})
    retry_shared_at = 0.0

    def allow_request(self, request, view):
        if time.monotonic() >= type(self).retry_shared_at:
            try:
                return super().allow_request(request, view)
            except RedisError:
                type(self).retry_shared_at = time.monotonic() + 3
        self.cache = self.fallback
        return super().allow_request(request, view)
