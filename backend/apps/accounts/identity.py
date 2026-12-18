"""Looking up and locking accounts by email or username, case-insensitively.

`email` isn't unique in the database (AbstractUser), so two rows can share
an address in different cases or from a sign-up race. Every lookup goes
through `find_user_by_email`, which never raises on duplicates, and every
code path that creates or claims an account by email takes `email_lock`
first, so two requests for one address can't both create a row.
"""

from __future__ import annotations

from datetime import timedelta

from django.contrib.auth import get_user_model
from django.db import connection
from django.db.models import F
from django.utils import timezone

User = get_user_model()

# An unverified sign-up older than this no longer holds its username.
STALE_SIGNUP_AGE = timedelta(hours=24)


def find_user_by_email(email: str):
    """The account for this address: the verified one, else the most recently used."""
    return (
        User.objects.filter(email__iexact=(email or "").strip())
        .order_by("-is_email_verified", F("last_login").desc(nulls_last=True), "-id")
        .first()
    )


def email_lock(email: str) -> None:
    """Hold a Postgres advisory lock on this address until the transaction ends."""
    with connection.cursor() as cursor:
        cursor.execute("SELECT pg_advisory_xact_lock(hashtext(%s))", [f"email:{(email or '').strip().lower()}"])


def username_taken(username: str, exclude=None) -> bool:
    """True if another account holds this username in any case.

    An abandoned unverified sign-up (older than STALE_SIGNUP_AGE) gives its
    username up: it is renamed so the name is free again.
    """
    holders = User.objects.filter(username__iexact=username)
    if exclude is not None:
        holders = holders.exclude(pk=exclude.pk)
    stale = holders.filter(is_email_verified=False, date_joined__lt=timezone.now() - STALE_SIGNUP_AGE)
    for user in stale:
        user.username = f"unverified-{user.pk}"
        user.save(update_fields=["username"])
    return holders.exclude(pk__in=[u.pk for u in stale]).exists()


def unique_username(base: str) -> str:
    """`base`, or `base2`, `base3`... whichever is free (any case)."""
    base = (base or "user")[:140]
    username, suffix = base, 1
    while username_taken(username):
        suffix += 1
        username = f"{base}{suffix}"
    return username
