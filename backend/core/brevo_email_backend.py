"""Send Django transactional email through Brevo's HTTPS API."""

import logging
from email.utils import parseaddr

import requests
from django.conf import settings
from django.core.mail.backends.base import BaseEmailBackend

logger = logging.getLogger(__name__)
BREVO_API_URL = "https://api.brevo.com/v3/smtp/email"


class BrevoSendError(Exception):
    """Brevo did not accept the message."""


def _address(value):
    name, email = parseaddr(value)
    address = {"email": email}
    if name:
        address["name"] = name
    return address


class BrevoEmailBackend(BaseEmailBackend):
    def send_messages(self, email_messages):
        sent_count = 0
        for message in email_messages or ():
            if not message.recipients():
                continue
            try:
                self._send(message)
            except BrevoSendError as exc:
                logger.error("Brevo email send failed: %s", exc)
                if not self.fail_silently:
                    raise
            else:
                sent_count += 1
        return sent_count

    def _send(self, message):
        body_field = "htmlContent" if message.content_subtype == "html" else "textContent"
        payload = {
            "sender": _address(message.from_email),
            "to": [_address(recipient) for recipient in message.to],
            "subject": message.subject,
            body_field: message.body,
        }
        for field in ("cc", "bcc"):
            recipients = getattr(message, field)
            if recipients:
                payload[field] = [_address(recipient) for recipient in recipients]
        if message.reply_to:
            payload["replyTo"] = _address(message.reply_to[0])

        try:
            response = requests.post(
                BREVO_API_URL,
                headers={"api-key": settings.BREVO_API_KEY},
                json=payload,
                timeout=settings.EMAIL_TIMEOUT,
                allow_redirects=False,
            )
        except requests.RequestException as exc:
            raise BrevoSendError(type(exc).__name__) from exc
        if response.status_code != 201:
            # Provider error bodies can contain recipient addresses.
            raise BrevoSendError(f"HTTP {response.status_code}")
