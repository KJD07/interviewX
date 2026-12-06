import logging
from datetime import timedelta

from django.conf import settings
from django.core.mail import send_mail
from django.db import connections, transaction
from django.utils import timezone

from .models import OrgCandidateInvite

logger = logging.getLogger(__name__)


def send_candidate_invite_email(invite) -> bool:
    """Email a candidate their org interview invite link, mirroring
    apps.accounts.emails.send_otp_email's send-and-log pattern."""
    round_obj = invite.round
    organization = invite.organization
    invite_url = f"{settings.FRONTEND_URL.rstrip('/')}/enterprise/invite/{invite.token}"

    subject = f"You're invited to interview with {organization.name}"
    message = (
        f"Hi,\n\n"
        f"{organization.name} has invited you to complete an interview for "
        f"{round_obj.role.title} — {round_obj.title}.\n\n"
        f"Start your interview here: {invite_url}\n\n"
        f"This link expires on {invite.expires_at:%Y-%m-%d %H:%M} UTC and can "
        f"only be used by the email address it was sent to ({invite.candidate_email}).\n\n"
        f"— EvaluLabs"
    )
    try:
        send_mail(
            subject=subject,
            message=message,
            from_email=settings.DEFAULT_FROM_EMAIL,
            recipient_list=[invite.candidate_email],
            fail_silently=False,
        )
        return True
    except Exception as exc:
        logger.warning("Invite delivery failed: invite=%s error=%s", invite.pk, type(exc).__name__)
        return False


def deliver_next_invite():
    now = timezone.now()
    with transaction.atomic():
        invite = (
            OrgCandidateInvite.objects.select_for_update(skip_locked=True)
            .filter(email_available_at__lte=now)
            .order_by("email_available_at", "pk")
            .first()
        )
        if invite is None:
            return False
        if invite.email_attempts >= 3 or invite.is_expired:
            invite.email_available_at = None
            invite.email_failed = True
            invite.save(update_fields=["email_available_at", "email_failed"])
            return True
        invite.email_attempts += 1
        lease = now + timedelta(minutes=2)
        invite.email_available_at = lease
        invite.save(update_fields=["email_attempts", "email_available_at"])

    invite = OrgCandidateInvite.objects.select_related("round__role", "organization").get(pk=invite.pk)
    connections.close_all()
    sent = send_candidate_invite_email(invite)
    terminal = not sent and invite.email_attempts >= 3
    OrgCandidateInvite.objects.filter(pk=invite.pk, email_available_at=lease).update(
        email_available_at=None if sent or terminal else timezone.now() + timedelta(seconds=30 * invite.email_attempts),
        email_sent_at=timezone.now() if sent else None,
        email_failed=terminal,
    )
    return True
