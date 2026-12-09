"""Django email backend that sends via the Resend HTTP API (port 443)
instead of raw SMTP, so it isn't affected by Railway blocking outbound
SMTP traffic (see STATE.md "Known issues" for the incident this fixes).
"""
import logging

import requests
from django.conf import settings
from django.core.mail.backends.base import BaseEmailBackend

logger = logging.getLogger(__name__)

RESEND_API_URL = "https://api.resend.com/emails"
# Resend's error bodies are short JSON ({"statusCode", "name", "message"});
# cap what we log in case a proxy returns an HTML page instead.
MAX_ERROR_BODY_CHARS = 500


class ResendSendError(Exception):
    """A send Resend refused or that never reached it. The message carries
    the HTTP status and Resend's own explanation (e.g. an unverified sender
    domain), so it is readable wherever the exception is logged."""


def _describe_failure(exc):
    response = getattr(exc, "response", None)
    if response is None:
        return f"{type(exc).__name__}: {exc}"
    body = (response.text or "").strip()[:MAX_ERROR_BODY_CHARS]
    return f"HTTP {response.status_code}: {body or response.reason}"


class ResendEmailBackend(BaseEmailBackend):
    def send_messages(self, email_messages):
        if not email_messages:
            return 0

        api_key = settings.RESEND_API_KEY
        sent_count = 0
        for message in email_messages:
            payload = {
                "from": message.from_email,
                "to": message.to,
                "subject": message.subject,
                "text": message.body,
            }
            if message.cc:
                payload["cc"] = message.cc
            if message.bcc:
                payload["bcc"] = message.bcc

            try:
                response = requests.post(
                    RESEND_API_URL,
                    headers={"Authorization": f"Bearer {api_key}"},
                    json=payload,
                    timeout=settings.EMAIL_TIMEOUT,
                )
                response.raise_for_status()
                sent_count += 1
            except requests.RequestException as exc:
                reason = _describe_failure(exc)
                logger.error(
                    "Resend API send failed: to=%s from=%s %s",
                    message.to, message.from_email, reason,
                )
                if not self.fail_silently:
                    raise ResendSendError(reason) from exc
        return sent_count
