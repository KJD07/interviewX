import json

from django.test import SimpleTestCase

from .openrouter_client import build_feedback_prompt


class AssessmentPromptTests(SimpleTestCase):
    def test_candidate_content_is_serialized_as_data(self):
        candidate_text = 'A code sample uses a string containing braces { } and quotes ".'
        messages = build_feedback_prompt(
            transcript=[{"role": "user", "text": candidate_text, "question": 0}],
            company_name="Sample Company",
            role_title="Engineer",
            round_title="Technical",
            questions=[{"question_type": "coding", "question_text": "Write a parser."}],
            question_status={0: "answered"},
            turn_questions={0: 0},
            require_evidence=True,
        )
        self.assertNotIn(candidate_text, messages[0]["content"])
        record = json.loads(messages[1]["content"])
        self.assertEqual(record["transcript"], [{"role": "candidate", "turn_id": 0, "question": 0, "text": candidate_text}])
        self.assertIn("evidence_turns", messages[0]["content"])
        self.assertEqual(record["question_bank"][0]["status"], "answered")


class GraphRunnerTests(SimpleTestCase):
    def test_static_edges_and_merge(self):
        from .graph import Graph, path
        g = (Graph("t").node("a", lambda s: {"x": 1}).node("b", lambda s: {"y": s["x"] + 1})
             .edge("a", "b"))
        state, trace = g.run({"x": 0})
        self.assertEqual(state, {"x": 1, "y": 2})
        self.assertEqual(path(trace), ["a", "b"])
        self.assertTrue(all(t["error"] is None for t in trace))

    def test_router_picks_branch_and_end(self):
        from .graph import END, Graph, path
        g = (Graph("t").node("start", lambda s: None).node("hi", lambda s: {"out": "hi"})
             .node("lo", lambda s: {"out": "lo"})
             .route("start", lambda s: "hi" if s["n"] > 5 else "lo")
             .route("hi", lambda s: END))
        self.assertEqual(g.run({"n": 9})[0]["out"], "hi")
        state, trace = g.run({"n": 1})
        self.assertEqual((state["out"], path(trace)), ("lo", ["start", "lo"]))

    def test_error_fallback_and_propagation(self):
        from .graph import Graph, path

        def boom(s):
            raise ValueError("x")
        g = Graph("t").node("a", boom).node("safe", lambda s: {"ok": True}).on_error("a", "safe")
        state, trace = g.run()
        self.assertTrue(state["ok"])
        self.assertEqual(path(trace), ["a", "safe"])
        self.assertEqual(trace[0]["error"], "ValueError")
        with self.assertRaises(ValueError):
            Graph("t2").node("a", boom).run()

    def test_max_steps_guard_and_unknown_route(self):
        from .graph import Graph, GraphError
        loop = Graph("loop", max_steps=5).node("a", lambda s: None).edge("a", "a")
        with self.assertRaises(GraphError):
            loop.run()
        exact = Graph("ok", max_steps=2).node("a", lambda s: None).node("b", lambda s: None).edge("a", "b")
        exact.run()  # exactly max_steps nodes is fine
        bad = Graph("bad").node("a", lambda s: None).route("a", lambda s: "nope")
        with self.assertRaises(GraphError):
            bad.run()


class ResendEmailBackendTests(SimpleTestCase):
    """Failed sends must surface Resend's own reason, not just the class name."""

    def _send(self, response=None, error=None, fail_silently=False):
        from unittest import mock

        from django.core.mail import EmailMessage

        from .resend_email_backend import ResendEmailBackend

        msg = EmailMessage("Subject", "Body", "EvaluLabs <a@example.com>", ["to@example.com"])
        with self.settings(RESEND_API_KEY="re_test"), mock.patch(
            "core.resend_email_backend.requests.post",
            return_value=response, side_effect=error,
        ):
            return ResendEmailBackend(fail_silently=fail_silently).send_messages([msg])

    def _response(self, status_code, text):
        import requests

        response = requests.Response()
        response.status_code = status_code
        response._content = text.encode()
        response.reason = "Forbidden"
        return response

    def test_rejected_send_raises_and_logs_resend_reason(self):
        from .resend_email_backend import ResendSendError

        body = '{"statusCode":403,"name":"validation_error","message":"The example.com domain is not verified."}'
        with self.assertLogs("core.resend_email_backend", "ERROR") as logs:
            with self.assertRaises(ResendSendError) as ctx:
                self._send(self._response(403, body))
        self.assertIn("HTTP 403", str(ctx.exception))
        self.assertIn("domain is not verified", str(ctx.exception))
        self.assertIn("domain is not verified", logs.output[0])

    def test_network_error_is_described(self):
        import requests

        from .resend_email_backend import ResendSendError

        with self.assertLogs("core.resend_email_backend", "ERROR"):
            with self.assertRaises(ResendSendError) as ctx:
                self._send(error=requests.ConnectTimeout("timed out"))
        self.assertIn("ConnectTimeout: timed out", str(ctx.exception))

    def test_fail_silently_logs_without_raising(self):
        with self.assertLogs("core.resend_email_backend", "ERROR") as logs:
            sent = self._send(self._response(422, '{"message":"Invalid `to` field."}'), fail_silently=True)
        self.assertEqual(sent, 0)
        self.assertIn("Invalid `to` field.", logs.output[0])

    def test_success_counts_message(self):
        self.assertEqual(self._send(self._response(200, '{"id":"abc"}')), 1)


class BrevoEmailBackendTests(SimpleTestCase):
    def test_django_send_mail_uses_brevo_payload_and_key(self):
        from unittest.mock import patch

        from django.core.mail import send_mail

        with self.settings(
            EMAIL_BACKEND="core.brevo_email_backend.BrevoEmailBackend",
            BREVO_API_KEY="test-key",
            DEFAULT_FROM_EMAIL="EvaluLabs <no-reply@example.test>",
            EMAIL_TIMEOUT=10,
        ), patch("core.brevo_email_backend.requests.post") as post:
            post.return_value.status_code = 201
            self.assertEqual(send_mail("Your code", "123456", None, ["Candidate <to@example.test>"]), 1)

        post.assert_called_once_with(
            "https://api.brevo.com/v3/smtp/email",
            headers={"api-key": "test-key"},
            json={
                "sender": {"name": "EvaluLabs", "email": "no-reply@example.test"},
                "to": [{"name": "Candidate", "email": "to@example.test"}],
                "subject": "Your code",
                "textContent": "123456",
            },
            timeout=10,
            allow_redirects=False,
        )

    def test_rejected_email_surfaces_status_without_logging_body(self):
        from unittest.mock import patch

        from django.core.mail import EmailMessage

        from .brevo_email_backend import BrevoEmailBackend, BrevoSendError

        message = EmailMessage("Your code", "123456", "from@example.test", ["to@example.test"])
        with self.settings(BREVO_API_KEY="test-key"), patch("core.brevo_email_backend.requests.post") as post:
            post.return_value.status_code = 403
            post.return_value.text = "Rejected to@example.test"
            with self.assertLogs("core.brevo_email_backend", "ERROR") as logs:
                with self.assertRaisesRegex(BrevoSendError, "HTTP 403"):
                    BrevoEmailBackend().send_messages([message])
                self.assertEqual(BrevoEmailBackend(fail_silently=True).send_messages([message]), 0)
            self.assertNotIn("to@example.test", "\n".join(logs.output))
