import json
from datetime import timedelta
from unittest.mock import patch
from uuid import uuid4

from django.contrib.auth import get_user_model
from django.test import TestCase
from django.utils import timezone
from rest_framework.test import APIClient

from apps.companies.models import Company, InterviewQuestion, Role, Round
from apps.enterprise.models import Organization, OrgCandidateInvite

from .models import InterviewSession, RealInterviewReport
from .views import _format_workspace_submission

User = get_user_model()


def grade_reply(questions, **dimensions):
    """A grader reply scoring each {question index: score}."""
    return json.dumps({
        "communication": 6, "technical": 6, "problem_solving": 6, **dimensions,
        "questions": [
            {"question": index, "score": score, "covered": "Named the idea.", "missed": "", "evidence_turns": []}
            for index, score in questions.items()
        ],
        "feedback": "Good effort.",
    })


GRADE_SIX = grade_reply({0: 6})


class WorkspaceSubmissionFormatTests(TestCase):
    """A mid-attempt draft snapshot and a real submission must not look the
    same to the interviewer model — the AI was moving on from (and grading)
    half-finished work the candidate hadn't handed in yet."""

    def test_submitted_design_is_labelled_as_submitted(self):
        text = _format_workspace_submission(
            "", {"type": "system_design", "content": "LB -> API -> DB"}
        )
        self.assertIn("Candidate submitted a system design write-up", text)
        self.assertNotIn("not submitted yet", text)

    def test_draft_design_is_labelled_as_in_progress(self):
        text = _format_workspace_submission(
            "", {"type": "system_design", "content": "LB -> ...", "draft": True}
        )
        self.assertIn("not submitted yet", text)
        self.assertNotIn("Candidate submitted a system design write-up", text)

    def test_draft_code_is_labelled_as_in_progress(self):
        text = _format_workspace_submission(
            "", {"type": "coding", "content": "def f():", "language": "python", "draft": True}
        )
        self.assertIn("not submitted yet", text)
        self.assertIn("python", text)


class ChatWorkspaceTests(TestCase):
    def setUp(self):
        self.user = User.objects.create_user(
            username="cand", email="cand@example.com", password="pw12345!"
        )
        company = Company.objects.create(name="Acme", tone_style="formal_strict")
        role = Role.objects.create(company=company, title="SDE-2")
        self.round = Round.objects.create(
            role=role, title="System Design", round_type=Round.RoundType.SYSTEM_DESIGN
        )
        self.session = InterviewSession.objects.create(
            user=self.user,
            round=self.round,
            transcript=[{"role": "ai", "text": "Design a URL shortener.", "ts": "x",
                         "workspace": {"type": "system_design"}}],
        )
        self.client = APIClient()
        self.client.force_authenticate(self.user)

    def _chat(self, body):
        with patch(
            "apps.interviews.views.chat_completion",
            return_value="Assume 10M daily active users, read-heavy.",
        ):
            return self.client.post(
                f"/api/interviews/{self.session.pk}/chat/", body, format="json"
            )

    def test_clarifying_question_does_not_open_or_close_a_workspace(self):
        res = self._chat({"message": "What scale should I design for?"})
        self.assertEqual(res.status_code, 200)
        # No marker in the reply -> no workspace instruction, which is what
        # keeps the panel the candidate is working in on screen.
        self.assertIsNone(res.json()["open_workspace"])
        self.session.refresh_from_db()
        question_turn = self.session.transcript[1]
        self.assertEqual(question_turn["role"], "user")
        self.assertNotIn("workspace", question_turn)

    def test_draft_check_in_is_stored_as_a_draft(self):
        res = self._chat(
            {
                "message": "",
                "workspace": {"type": "system_design", "content": "LB -> API", "draft": True},
            }
        )
        self.assertEqual(res.status_code, 200)
        self.session.refresh_from_db()
        self.assertTrue(self.session.transcript[1]["workspace"]["draft"])
        self.assertIn("not submitted yet", self.session.transcript[1]["text"])

    def test_real_submission_is_not_marked_draft(self):
        self._chat({"message": "", "workspace": {"type": "system_design", "content": "LB -> API"}})
        self.session.refresh_from_db()
        self.assertFalse(self.session.transcript[1]["workspace"]["draft"])

    def test_unknown_workspace_keys_are_not_persisted(self):
        self._chat(
            {
                "message": "",
                "workspace": {"type": "system_design", "content": "LB", "evil": "x"},
            }
        )
        self.session.refresh_from_db()
        self.assertNotIn("evil", self.session.transcript[1]["workspace"])


class EndInterviewScoringTests(TestCase):
    def setUp(self):
        self.user = User.objects.create_user(
            username="enduser", email="end@example.com", password="pw12345!"
        )
        company = Company.objects.create(name="Acme", tone_style="formal_strict")
        role = Role.objects.create(company=company, title="SDE")
        self.round = Round.objects.create(role=role, title="Screen")
        self.session = InterviewSession.objects.create(
            user=self.user,
            round=self.round,
            transcript=[
                {"role": "ai", "text": "Hello", "ts": "x"},
                {"role": "user", "text": "I would use a hash map for lookups.", "ts": "y"},
            ],
        )
        self.client = APIClient()
        self.client.force_authenticate(self.user)

    @patch("apps.interviews.views.chat_completion")
    @patch("apps.interviews.scoring.scoring_runs_inline", return_value=True)
    def test_end_returns_completed_session_with_scores(self, mock_inline, mock_llm):
        mock_llm.return_value = GRADE_SIX
        res = self.client.post(f"/api/interviews/{self.session.pk}/end/")
        self.assertIn(res.status_code, (200, 202))
        self.session.refresh_from_db()
        self.assertEqual(self.session.status, InterviewSession.Status.COMPLETED)
        self.assertEqual(self.session.scores.get("overall"), 6)
        self.assertEqual(self.session.end_reason, InterviewSession.EndReason.CANDIDATE_ENDED)

    @patch("apps.interviews.scoring.scoring_runs_inline", return_value=False)
    def test_end_durably_queues_once(self, mock_inline):
        url = f"/api/interviews/{self.session.pk}/end/"
        self.assertEqual(self.client.post(url, {"reason": "time_expired"}, format="json").status_code, 400)
        self.assertEqual(self.client.post(url, {"reason": "camera_required"}, format="json").status_code, 202)
        self.session.refresh_from_db()
        available = self.session.scoring_available_at
        self.assertIsNotNone(available)
        self.assertEqual(self.client.post(url).status_code, 202)
        self.session.refresh_from_db()
        self.assertEqual(self.session.status, InterviewSession.Status.SCORING)
        self.assertEqual(self.session.scoring_available_at, available)
        self.assertEqual(self.session.end_reason, InterviewSession.EndReason.CAMERA_REQUIRED)

    @patch("apps.interviews.views.chat_completion", return_value="{}")
    @patch("apps.interviews.scoring.scoring_runs_inline", return_value=True)
    def test_invalid_provider_result_does_not_publish_scores(self, mock_inline, mock_llm):
        url = f"/api/interviews/{self.session.pk}/end/"
        self.assertEqual(self.client.post(url).status_code, 202)
        self.session.refresh_from_db()
        self.assertEqual(self.session.status, InterviewSession.Status.SCORING)
        self.assertTrue(self.session.scoring_error)
        self.assertEqual(self.session.scores, {})
        mock_llm.return_value = GRADE_SIX
        self.assertEqual(self.client.post(url).status_code, 200)
        self.session.refresh_from_db()
        self.assertEqual(self.session.status, InterviewSession.Status.COMPLETED)

    @patch("apps.interviews.scoring.scoring_runs_inline", return_value=False)
    def test_expired_scoring_lease_can_be_claimed_again(self, mock_inline):
        from .scoring import _claim

        self.client.post(f"/api/interviews/{self.session.pk}/end/")
        first = _claim(self.session.pk)
        self.assertIsNotNone(first)
        self.assertIsNone(_claim(self.session.pk))
        InterviewSession.objects.filter(pk=self.session.pk).update(
            scoring_available_at=timezone.now() - timedelta(seconds=1),
        )
        replacement = _claim(self.session.pk)
        self.assertNotEqual(first[1], replacement[1])
        self.assertEqual(replacement[2], 2)

    @patch("apps.interviews.views.chat_completion")
    @patch("apps.interviews.scoring.threading.Thread")
    @patch("apps.interviews.scoring.scoring_runs_inline", return_value=False)
    def test_status_poll_grades_job_no_worker_picked_up(self, mock_inline, mock_thread, mock_llm):
        from .scoring import WORKER_GRACE, _run_scoring_job_in_thread

        mock_llm.return_value = GRADE_SIX
        status_url = f"/api/interviews/{self.session.pk}/status/"
        self.client.post(f"/api/interviews/{self.session.pk}/end/")

        # Freshly queued: leave it to the worker.
        self.assertEqual(self.client.get(status_url).data["status"], "scoring")
        mock_thread.assert_not_called()

        # Unclaimed past the grace period: the poll grades it off-request.
        InterviewSession.objects.filter(pk=self.session.pk).update(
            scoring_available_at=timezone.now() - WORKER_GRACE - timedelta(seconds=1),
        )
        self.client.get(status_url)
        mock_thread.assert_called_once()
        self.assertIs(mock_thread.call_args.kwargs["target"], _run_scoring_job_in_thread)
        # A real thread has its own DB connection; keep the test's one open.
        with patch("apps.interviews.scoring.connections"), patch("apps.interviews.scoring.close_old_connections"):
            _run_scoring_job_in_thread(*mock_thread.call_args.kwargs["args"])
        self.assertEqual(self.client.get(status_url).data["status"], "completed")

    def test_timed_out_interview_is_submitted_without_a_client(self):
        from .scoring import expire_due_interviews

        InterviewSession.objects.filter(pk=self.session.pk).update(deadline_at=timezone.now() - timedelta(seconds=1))
        self.assertEqual(expire_due_interviews(), 1)
        self.session.refresh_from_db()
        self.assertTrue(self.session.time_expired)
        self.assertEqual(self.session.end_reason, InterviewSession.EndReason.TIME_EXPIRED)
        self.assertEqual(self.session.status, InterviewSession.Status.SCORING)


class SessionListAndSummaryTests(TestCase):
    def setUp(self):
        self.user = User.objects.create_user(username="hist", email="hist@ex.com", password="pw12345!")
        self.client = APIClient()
        self.client.force_authenticate(self.user)
        self.google, self.stripe = (
            Round.objects.create(role=Role.objects.create(company=Company.objects.create(name=name), title=title), title="T")
            for name, title in (("Google", "SDE"), ("Stripe", "Backend Engineer")))

    def _session(self, round_obj, status="completed", user=None, **scores):
        return InterviewSession.objects.create(user=user or self.user, round=round_obj, status=status, scores=scores)

    def _ids(self, query=""):
        return [s["id"] for s in self.client.get(f"/api/interviews/?page_size=50{query}").json()["results"]]

    def test_list_is_paged_searched_and_filtered(self):
        google = [self._session(self.google, overall=5).pk for _ in range(6)]
        live = self._session(self.stripe, status="in_progress").pk
        self._session(self.google, user=User.objects.create_user(username="h2", email="h2@ex.com", password="pw12345!"))

        first, second = (self.client.get(f"/api/interviews/?page={n}").json() for n in (1, 2))
        self.assertEqual((first["count"], first["page_size"]), (7, 5))
        self.assertEqual([s["id"] for s in first["results"] + second["results"]], [live, *google[::-1]])
        self.assertEqual(self._ids("&status=in_progress"), [live])
        self.assertEqual(self._ids("&q=stripe"), [live])
        self.assertEqual(self._ids("&q=google+sde&status=completed"), google[::-1])
        self.assertEqual(self._ids(f"&q=session+%23{live}"), [live])
        self.assertEqual(self._ids("&q=%25"), [])  # "%" is text, not a wildcard
        for junk, size in (("0", 1), ("9999", 100), ("x", 5)):
            self.assertEqual(self.client.get(f"/api/interviews/?page_size={junk}").json()["page_size"], size)

    def test_summary_covers_every_session_not_one_page(self):
        for score in range(14):  # oldest to newest: 0, 1, ... 9, 0, 1, 2, 3
            self._session(self.google, overall=score % 10, communication=7, technical=6.5)
        last = self._session(self.stripe)  # completed without scores
        live = self._session(self.stripe, status="in_progress", overall=10)
        body = self.client.get("/api/interviews/summary/").json()
        self.assertEqual((body["total"], body["completed"]), (16, 15))
        self.assertEqual((body["average_overall"], body["average_communication"], body["average_technical"]), (3.6, 7, 6.5))
        self.assertEqual(body["best_overall"], 9)
        self.assertEqual(body["overall_trend"], [2, 3, 4, 5, 6, 7, 8, 9, 0, 1, 2, 3])
        self.assertEqual((body["ongoing"]["id"], body["last_completed"]["id"]), (live.pk, last.pk))
        self.assertNotIn("transcript", body["ongoing"])


class RealInterviewReportListTests(TestCase):
    def test_reports_are_paged_newest_first_and_private(self):
        user = User.objects.create_user(username="rep", email="rep@ex.com", password="pw12345!")
        other = User.objects.create_user(username="rep2", email="rep2@ex.com", password="pw12345!")
        ids = [RealInterviewReport.objects.create(
            user=user, had_recent_interview="yes", company_name=f"Co {i}").pk for i in range(6)]
        RealInterviewReport.objects.create(user=other, had_recent_interview="yes")
        client = APIClient()
        client.force_authenticate(user)
        first, second = (client.get(f"/api/interviews/real-reports/?page={n}").json() for n in (1, 2))
        self.assertEqual((first["count"], first["page_size"]), (6, 5))
        self.assertEqual([r["id"] for r in first["results"] + second["results"]], ids[::-1])


class SessionIsReadOnlyTests(TestCase):
    def test_candidate_cannot_rewrite_own_scores(self):
        from django.contrib.auth import get_user_model
        from rest_framework.test import APIClient

        user = get_user_model().objects.create_user(username="cand", email="cand@example.com", password="pw")
        company = Company.objects.create(name="ReadOnlyCo")
        role = Role.objects.create(company=company, title="SDE")
        round_obj = Round.objects.create(role=role, title="Technical")
        session = InterviewSession.objects.create(user=user, round=round_obj, transcript=[])
        client = APIClient()
        client.force_authenticate(user)

        res = client.patch(
            f"/api/interviews/{session.pk}/", {"status": "completed", "scores": {"overall": 10}}, format="json"
        )
        self.assertEqual(res.status_code, 405)
        self.assertEqual(client.post("/api/interviews/", {"round": round_obj.pk}, format="json").status_code, 405)
        session.refresh_from_db()
        self.assertEqual(session.scores, InterviewSession._meta.get_field("scores").get_default())


class PracticeInterviewerTurnTests(TestCase):
    """A practice round with only a couple of questions must not spend them
    (and end the interview) on the candidate's doubts, and should probe answers."""

    def setUp(self):
        self.user = User.objects.create_user(username="practice", email="practice@example.com", password="pw12345!")
        company = Company.objects.create(name="TinyCo", tone_style="formal_strict")
        role = Role.objects.create(company=company, title="Backend Engineer")
        self.round = Round.objects.create(role=role, title="Tech Screen")
        for text in ("Design a rate limiter.", "How do indexes speed up queries?"):
            InterviewQuestion.objects.create(round=self.round, question_type="other", question_text=text)
        self.client = APIClient()
        self.client.force_authenticate(self.user)
        started = self.client.post("/api/interviews/start/", {"round_id": self.round.pk}, format="json")
        self.assertEqual(started.status_code, 201)
        self.session_id = started.json()["session_id"]
        self.version = started.json()["version"]

    def _say(self, message, model_reply):
        side_effect = model_reply if isinstance(model_reply, Exception) else None
        with patch("apps.interviews.views.chat_completion", return_value=model_reply, side_effect=side_effect) as llm:
            res = self.client.post(
                f"/api/interviews/{self.session_id}/chat/",
                {"message": message, "turn_id": str(uuid4()), "expected_version": self.version},
                format="json",
            )
        self.assertEqual(res.status_code, 200, res.content)
        self.version = res.json()["version"]
        return res.json(), llm

    def test_clarifying_question_is_answered_without_moving_on(self):
        reply, _ = self._say("Per user or per IP?", '{"action": "clarify", "message": "Either; state your assumption."}')
        self.assertEqual(reply["ai_message"], "Either; state your assumption.")
        self.assertFalse(reply["finished"])
        session = InterviewSession.objects.get(pk=self.session_id)
        self.assertEqual(session.question_position, 0)
        self.assertEqual(session.transcript[-2]["kind"], "clarification")

    def test_follow_ups_are_capped_then_the_server_moves_on(self):
        follow_up = '{"action": "follow_up", "message": "How would you make that atomic?"}'
        for _ in range(2):
            reply, _ = self._say("A token bucket in Redis.", follow_up)
            self.assertEqual(reply["ai_message"], "How would you make that atomic?")
        # The model asks for a third follow-up; the server's cap overrides it.
        reply, _ = self._say("A Lua script.", follow_up)
        self.assertEqual(reply["ai_message"], "How do indexes speed up queries?")

    def test_doubts_alone_never_finish_a_short_interview(self):
        clarify = '{"action": "clarify", "message": "Sure: design a rate limiter."}'
        for doubt in ("Can you repeat the question?", "What do you mean?", "Sorry, which API?"):
            reply, _ = self._say(doubt, clarify)
            self.assertFalse(reply["finished"])
        self.assertEqual(InterviewSession.objects.get(pk=self.session_id).status, InterviewSession.Status.IN_PROGRESS)

    def test_model_outage_still_catches_a_clarifying_question(self):
        reply, _ = self._say("Can you repeat the question?", RuntimeError("provider down"))
        self.assertEqual(InterviewSession.objects.get(pk=self.session_id).question_position, 0)
        self.assertFalse(reply["finished"])
        reply, _ = self._say("I would use a sliding window counter.", RuntimeError("provider down"))
        self.assertEqual(reply["ai_message"], "How do indexes speed up queries?")

    @patch("apps.interviews.scoring.scoring_runs_inline", return_value=False)
    def test_last_answer_finishes_without_a_dangling_acknowledgement(self, mock_inline):
        self._say("Token bucket.", '{"action": "next", "message": "Thanks."}')
        reply, _ = self._say("B-trees.", '{"action": "next", "message": "Thanks, moving on."}')
        self.assertTrue(reply["finished"])
        self.assertEqual(reply["ai_message"], "That wraps up the interview. Thanks for your time today.")


class EnterpriseInterviewBoundaryTests(TestCase):
    def setUp(self):
        self.user = User.objects.create_user(username="applicant", email="applicant@example.com", is_email_verified=True)
        self.client = APIClient()
        self.client.force_authenticate(self.user)
        org = Organization.objects.create(
            name="Example Org", contact_email="hiring@example.com",
            contract_ends=timezone.now() + timedelta(days=1),
        )
        company = Company.objects.create(name="Example Org", organization=org, kind="enterprise")
        role = Role.objects.create(company=company, title="Engineer")
        self.round = Round.objects.create(role=role, title="Technical")
        self.invite = OrgCandidateInvite.objects.create(
            organization=org, round=self.round, candidate_email=self.user.email,
            expires_at=timezone.now() + timedelta(hours=1),
        )
        InterviewQuestion.objects.create(
            round=self.round, question_type="other", question_text="Describe a system you built.",
            ideal_answer="Private rubric for the first question.",
        )
        self.second = InterviewQuestion.objects.create(
            round=self.round, question_type="coding", question_text="Write the function.",
            starter_code="def answer():", ideal_answer="Private rubric for coding.", language="python",
        )
        InterviewQuestion.objects.create(
            round=self.round, question_type="other", question_text="This question is under review.",
            status=InterviewQuestion.Status.PENDING,
        )
        self.start_url = f"/api/enterprise/invites/{self.invite.token}/start/"

    def test_other_account_is_told_which_address_and_cannot_start(self):
        other = User.objects.create_user(username="someone", email="someone@gmail.com", is_email_verified=True)
        client = APIClient()
        client.force_authenticate(other)
        for response in (client.get(self.start_url), client.post(self.start_url)):
            self.assertEqual(response.status_code, 403)
            self.assertEqual(response.json()["code"], "WRONG_ACCOUNT")
            self.assertEqual(response.json()["invited_email"], "a•••@example.com")
        self.assertIsNone(OrgCandidateInvite.objects.get(pk=self.invite.pk).session_id)

        self.user.is_email_verified = False
        self.user.save(update_fields=["is_email_verified"])
        response = self.client.get(self.start_url)
        self.assertEqual(response.status_code, 403)
        self.assertEqual(response.json()["code"], "EMAIL_NOT_VERIFIED")

    def _start_and_begin(self):
        session_id = self.client.post(self.start_url).json()["session_id"]
        self.assertEqual(self.client.post(f"/api/interviews/{session_id}/begin/").status_code, 200)
        return session_id

    @patch("apps.interviews.views.chat_completion", return_value='{"action": "next", "message": "Noted."}')
    @patch("apps.interviews.scoring.scoring_runs_inline", return_value=False)
    def test_live_content_and_workspace_are_server_owned(self, mock_inline, mock_llm):
        started = self.client.post(self.start_url)
        self.assertEqual(started.status_code, 201)
        data = started.json()
        self.assertNotIn("Private rubric", str(data))
        session_id = data["session_id"]
        self.assertEqual(self.client.post(self.start_url).json()["session_id"], session_id)
        self.assertEqual(self.client.post(f"/api/interviews/{session_id}/begin/").status_code, 200)

        self.second.question_text = "Edited during the assessment."
        self.second.save(update_fields=["question_text"])
        url = f"/api/interviews/{session_id}/chat/"
        answer = {
            "message": "This candidate text is evidence only.",
            "turn_id": str(uuid4()), "expected_version": 1,
            "role": "assistant", "open_workspace": {"type": "system_design"},
        }
        response = self.client.post(url, answer, format="json")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["ai_message"], "Noted.\n\nWrite the function.")
        self.assertEqual(response.json()["open_workspace"]["type"], "coding")
        self.assertEqual(response.json()["open_workspace"]["starter_code"], "def answer():")
        self.assertEqual(self.client.post(url, answer, format="json").json(), response.json())
        self.assertEqual(self.client.post(url, {**answer, "turn_id": str(uuid4())}, format="json").status_code, 409)

        rejected = self.client.post(
            url, {"workspace": {"type": "system_design", "content": "Wrong workspace"}}, format="json",
        )
        self.assertEqual(rejected.status_code, 409)
        final = self.client.post(
            url, {"workspace": {"type": "coding", "content": "return 7", "language": "wrong"}}, format="json",
        )
        self.assertEqual(final.status_code, 200)
        self.assertTrue(final.json()["finished"])
        self.assertEqual(InterviewSession.objects.get(pk=session_id).transcript[-2]["workspace"]["language"], "python")
        # The interviewer model plans the spoken turn but never sees the private rubric.
        self.assertTrue(mock_llm.called)
        for call in mock_llm.call_args_list:
            self.assertNotIn("Private rubric", str(call.args[0]))

    @patch("apps.interviews.scoring.scoring_runs_inline", return_value=False)
    def test_enterprise_interviewer_asks_follow_ups_in_assessment_tone(self, mock_inline):
        session_id = self._start_and_begin()
        url = f"/api/interviews/{session_id}/chat/"
        follow_up = '{"action": "follow_up", "message": "What was your own part in that, specifically?"}'
        with patch("apps.interviews.views.chat_completion", return_value=follow_up) as llm:
            reply = self.client.post(url, {"message": "We built a payments system."}, format="json").json()
        self.assertEqual(reply["ai_message"], "What was your own part in that, specifically?")
        self.assertIn("real", llm.call_args.args[0][0]["content"])
        self.assertIn("screening", llm.call_args.args[0][0]["content"])
        session = InterviewSession.objects.get(pk=session_id)
        self.assertEqual(session.question_position, 0)
        self.assertEqual(session.transcript[-1]["kind"], "follow_up")

    @patch("apps.interviews.scoring.scoring_runs_inline", return_value=False)
    def test_silence_gets_one_nudge_then_moves_on_without_a_model_call(self, mock_inline):
        session_id = self._start_and_begin()
        url = f"/api/interviews/{session_id}/chat/"
        with patch("apps.interviews.views.chat_completion") as llm:
            first = self.client.post(url, {"message": "(No response)"}, format="json").json()
            self.assertIn("I didn't hear an answer", first["ai_message"])
            self.assertEqual(InterviewSession.objects.get(pk=session_id).question_position, 0)
            second = self.client.post(url, {"message": "(No response)"}, format="json").json()
        llm.assert_not_called()
        self.assertEqual(second["ai_message"], "We'll leave that one there and move on.\n\nWrite the function.")
        session = InterviewSession.objects.get(pk=session_id)
        self.assertEqual(session.question_position, 1)
        self.assertEqual([t.get("kind") for t in session.transcript if t["role"] == "user"], ["no_response"] * 2)

    def test_invitation_requires_verified_email_and_candidate_cannot_read_grade(self):
        self.user.is_email_verified = False
        self.user.save(update_fields=["is_email_verified"])
        self.assertEqual(self.client.post(self.start_url).status_code, 403)
        self.user.is_email_verified = True
        self.user.save(update_fields=["is_email_verified"])
        session_id = self.client.post(self.start_url).json()["session_id"]
        InterviewSession.objects.filter(pk=session_id).update(
            status=InterviewSession.Status.COMPLETED, scores={"overall": 8}, feedback="Private grader comment",
        )
        result = self.client.get(f"/api/interviews/{session_id}/").json()
        self.assertEqual(result["scores"], {})
        self.assertEqual(result["feedback"], "")
        self.assertEqual(result["transcript"], [])
        self.assertEqual(self.client.get("/api/interviews/").json()["count"], 0)
        summary = self.client.get("/api/interviews/summary/").json()
        self.assertEqual((summary["total"], summary["best_overall"], summary["last_completed"]), (0, None, None))
        self.assertEqual(self.client.get("/api/interviews/progress/").json()["total_completed"], 0)


class InviteClockStartsOnBeginTests(TestCase):
    """Opening a recruiter invite, or the interview screen, must not start the clock."""

    def setUp(self):
        self.user = User.objects.create_user(username="looker", email="looker@example.com", is_email_verified=True)
        self.client = APIClient()
        self.client.force_authenticate(self.user)
        org = Organization.objects.create(
            name="Example Org", contact_email="hiring@example.com",
            contract_ends=timezone.now() + timedelta(days=1),
        )
        company = Company.objects.create(name="Example Org", organization=org, kind="enterprise")
        role = Role.objects.create(company=company, title="Engineer")
        self.round = Round.objects.create(role=role, title="Technical")
        InterviewQuestion.objects.create(
            round=self.round, question_type="other", question_text="Describe a system you built.",
        )
        self.invite = OrgCandidateInvite.objects.create(
            organization=org, round=self.round, candidate_email=self.user.email,
            expires_at=timezone.now() + timedelta(hours=1),
        )
        self.start_url = f"/api/enterprise/invites/{self.invite.token}/start/"

    def test_details_screen_changes_nothing(self):
        details = self.client.get(self.start_url)
        self.assertEqual(details.status_code, 200)
        body = details.json()
        self.assertEqual(body["state"], "ready")
        self.assertEqual(body["role_title"], "Engineer")
        self.assertEqual(body["question_count"], 1)
        self.assertIsNone(body["session_id"])
        self.invite.refresh_from_db()
        self.assertEqual(self.invite.status, OrgCandidateInvite.Status.PENDING)
        self.assertFalse(InterviewSession.objects.exists())

        other = User.objects.create_user(username="other", email="other@example.com", is_email_verified=True)
        self.client.force_authenticate(other)
        self.assertEqual(self.client.get(self.start_url).status_code, 403)

    @patch("apps.interviews.scoring.scoring_runs_inline", return_value=False)
    def test_clock_starts_only_on_begin(self, mock_inline):
        from apps.interviews.scoring import expire_due_interviews

        session_id = self.client.post(self.start_url).json()["session_id"]
        session = InterviewSession.objects.get(pk=session_id)
        self.assertTrue(session.awaiting_begin)
        self.assertIsNone(session.deadline_at)
        self.assertEqual(self.client.get(self.start_url).json()["state"], "ready")

        chat = self.client.post(f"/api/interviews/{session_id}/chat/", {"message": "hi"}, format="json")
        self.assertEqual(chat.status_code, 409)
        self.assertEqual(chat.json()["code"], "not_begun")
        # Closing the screen early (or any auto-end) leaves the invite usable.
        self.client.post(f"/api/interviews/{session_id}/end/", {"reason": "tab_hidden"}, format="json")
        InterviewSession.objects.filter(pk=session_id).update(started_at=timezone.now() - timedelta(hours=3))
        self.assertEqual(expire_due_interviews(), 0)
        session.refresh_from_db()
        self.assertEqual(session.status, InterviewSession.Status.IN_PROGRESS)
        self.assertEqual(self.client.post(self.start_url).json()["session_id"], session_id)

        begun = self.client.post(f"/api/interviews/{session_id}/begin/")
        self.assertEqual(begun.status_code, 200)
        self.assertFalse(begun.json()["awaiting_begin"])
        session.refresh_from_db()
        self.assertAlmostEqual(
            (session.deadline_at - timezone.now()).total_seconds(), session.duration_minutes * 60, delta=5,
        )
        self.assertGreater(session.started_at, timezone.now() - timedelta(minutes=1))
        deadline = session.deadline_at
        self.client.post(f"/api/interviews/{session_id}/begin/")
        session.refresh_from_db()
        self.assertEqual(session.deadline_at, deadline)
        details = self.client.get(self.start_url).json()
        self.assertEqual(details["state"], "in_progress")
        self.assertGreater(details["seconds_left"], 0)

    def test_unbegun_interview_is_abandoned_when_invite_expires(self):
        from apps.interviews.scoring import abandon_unbegun_interviews

        session_id = self.client.post(self.start_url).json()["session_id"]
        self.assertEqual(abandon_unbegun_interviews(), 0)
        OrgCandidateInvite.objects.filter(pk=self.invite.pk).update(expires_at=timezone.now() - timedelta(minutes=1))
        self.assertEqual(abandon_unbegun_interviews(), 1)
        self.assertEqual(InterviewSession.objects.get(pk=session_id).status, InterviewSession.Status.ABANDONED)
        self.assertEqual(self.client.get(self.start_url).json()["state"], "expired")
        self.assertEqual(self.client.post(self.start_url).status_code, 410)
        self.assertEqual(self.client.post(f"/api/interviews/{session_id}/begin/").status_code, 410)

    def test_begin_refused_after_invite_expires(self):
        session_id = self.client.post(self.start_url).json()["session_id"]
        OrgCandidateInvite.objects.filter(pk=self.invite.pk).update(expires_at=timezone.now() - timedelta(minutes=1))
        self.assertEqual(self.client.post(f"/api/interviews/{session_id}/begin/").status_code, 410)
        self.assertEqual(InterviewSession.objects.get(pk=session_id).status, InterviewSession.Status.ABANDONED)


class PerQuestionScoringTests(TestCase):
    """The overall score is the mean of per-question scores, computed by the
    server; the model only scores answered questions."""

    def setUp(self):
        self.user = User.objects.create_user(username="pq", email="pq@example.com", password="pw12345!")
        company = Company.objects.create(name="Acme")
        role = Role.objects.create(company=company, title="SDE")
        self.round = Round.objects.create(role=role, title="Screen")
        plan = [{"question_text": text, "question_type": "other", "ideal_answer": ""} for text in ["Q1?", "Q2?", "Q3?", "Q4?"]]
        self.session = InterviewSession.objects.create(
            user=self.user, round=self.round, question_plan=plan,
            transcript=[
                {"role": "ai", "question": 0, "text": "Q1?"},
                {"role": "user", "question": 0, "kind": "answer", "text": "A hash map."},
                {"role": "ai", "for_question": 0, "kind": "follow_up", "text": "Why?"},
                {"role": "user", "question": 0, "kind": "answer", "text": "O(1) lookups."},
                {"role": "ai", "question": 1, "text": "Q2?"},
                {"role": "user", "question": 1, "kind": "skip", "text": "pass"},
                {"role": "ai", "question": 2, "text": "Q3?"},
                {"role": "user", "question": 2, "kind": "answer", "text": "Use a queue."},
            ],
        )
        self.client = APIClient()
        self.client.force_authenticate(self.user)

    def _end(self):
        with patch("apps.interviews.scoring.scoring_runs_inline", return_value=True):
            self.client.post(f"/api/interviews/{self.session.pk}/end/")
        self.session.refresh_from_db()

    @patch("apps.interviews.views.chat_completion")
    def test_practice_overall_counts_skips_as_zero_and_ignores_unreached(self, llm):
        llm.return_value = grade_reply({0: 9, 2: 6, 1: 10, 3: 10}, communication=8)
        self._end()
        self.assertEqual(self.session.status, InterviewSession.Status.COMPLETED)
        # (9 + 0 + 6) / 3 — the model's scores for the skipped and unreached questions are ignored.
        self.assertEqual(self.session.scores["overall"], 5.0)
        self.assertEqual(self.session.scores["communication"], 8)
        rows = self.session.insights["questions"]
        self.assertEqual([row["status"] for row in rows], ["answered", "skipped", "answered", "not_reached"])
        self.assertEqual([row["score"] for row in rows], [9, 0, 6, None])
        self.assertEqual(rows[0]["covered"], "Named the idea.")
        record = json.loads(llm.call_args.args[0][1]["content"])
        self.assertEqual([q["status"] for q in record["question_bank"]], ["answered", "skipped", "answered"])
        self.assertEqual(record["transcript"][3]["question"], 0)

    @patch("apps.interviews.views.chat_completion")
    def test_missing_grade_for_an_answered_question_fails_scoring(self, llm):
        llm.return_value = grade_reply({0: 9})
        self._end()
        self.assertEqual(self.session.status, InterviewSession.Status.SCORING)
        self.assertTrue(self.session.scoring_error)

    @patch("apps.interviews.views.chat_completion")
    def test_legacy_turns_are_matched_to_the_question_asked(self, llm):
        self.session.transcript = [
            {"role": "ai", "text": "Hi, welcome. Q1?"},
            {"role": "user", "text": "A hash map."},
            {"role": "ai", "text": "Thanks. Q2?"},
            {"role": "user", "text": "Two pointers."},
        ]
        self.session.save(update_fields=["transcript"])
        llm.return_value = grade_reply({0: 8, 1: 4})
        self._end()
        self.assertEqual(self.session.scores["overall"], 6.0)
        self.assertEqual(
            [row["status"] for row in self.session.insights["questions"]],
            ["answered", "answered", "not_reached", "not_reached"],
        )

    @patch("apps.interviews.views.chat_completion")
    def test_key_points_are_marked_and_tags_kept(self, llm):
        plan = [dict(q) for q in self.session.question_plan]
        plan[0].update(topic_tags=["Hashing"], rubric_points=["Names a hash map", "Explains O(1) lookup", "Mentions collisions"])
        self.session.question_plan = plan
        self.session.save(update_fields=["question_plan"])
        reply = json.loads(grade_reply({0: 7, 2: 6}))
        reply["questions"][0]["key_point_checks"] = [
            {"point": "Names a hash map", "covered": True}, {"point": "O(1)", "covered": True},
            {"point": "Collisions", "covered": False},
        ]
        reply["questions"][0]["wrong_claims"] = "Said lookups are O(n)."
        reply["questions"][1]["key_point_checks"] = [{"point": "x", "covered": True}]  # Q3 has no key points: ignored.
        llm.return_value = json.dumps(reply)
        self._end()
        self.assertEqual(self.session.status, InterviewSession.Status.COMPLETED)
        rows = self.session.insights["questions"]
        self.assertEqual(rows[0]["tags"], ["Hashing"])
        self.assertEqual(
            rows[0]["key_points"],
            [{"point": "Names a hash map", "covered": True}, {"point": "Explains O(1) lookup", "covered": True},
             {"point": "Mentions collisions", "covered": False}],
        )
        self.assertNotIn("key_points", rows[2])
        self.assertEqual((rows[0]["wrong"], rows[2]["wrong"]), ("Said lookups are O(n).", ""))
        record = json.loads(llm.call_args.args[0][1]["content"])
        self.assertEqual(record["question_bank"][0]["key_points"][0], "Names a hash map")
        self.assertNotIn("key_points", record["question_bank"][2])

    @patch("apps.interviews.views.chat_completion")
    def test_misaligned_key_point_checks_are_matched_by_their_text(self, llm):
        plan = [dict(q) for q in self.session.question_plan]
        plan[0]["rubric_points"] = ["Names a hash map", "Explains O(1) lookup"]
        self.session.question_plan = plan
        self.session.save(update_fields=["question_plan"])
        reply = json.loads(grade_reply({0: 9, 2: 6}))
        reply["questions"][0]["key_point_checks"] = [{"point": "Explains O(1) lookup.", "covered": True}]
        llm.return_value = json.dumps(reply)
        self._end()
        self.assertEqual(self.session.status, InterviewSession.Status.COMPLETED)
        row = self.session.insights["questions"][0]
        self.assertEqual([kp["covered"] for kp in row["key_points"]], [False, True])
        # A point not checked counts as missed, which caps the score.
        self.assertEqual(row["score"], 8)

    @patch("apps.interviews.views.chat_completion")
    def test_missing_key_point_checks_fail_a_practice_grade(self, llm):
        plan = [dict(q) for q in self.session.question_plan]
        plan[0]["rubric_points"] = ["Names a hash map", "Explains O(1) lookup"]
        self.session.question_plan = plan
        self.session.save(update_fields=["question_plan"])
        llm.return_value = grade_reply({0: 7, 2: 6})
        self._end()
        self.assertEqual(self.session.status, InterviewSession.Status.SCORING)
        self.assertTrue(self.session.scoring_error)
        self.assertIn("key_point_checks", self.session.scoring_last_error)
        # One repair call for the unusable question, told what was wrong.
        self.assertEqual(llm.call_count, 2)
        self.assertIn("question 0:", llm.call_args.args[0][0]["content"])

    @patch("apps.interviews.views.chat_completion")
    def test_rubric_generated_after_the_interview_started_is_used(self, llm):
        InterviewQuestion.objects.create(
            round=self.round, question_text="Q1?", question_type="other",
            rubric_status="ready", topic_tags=["Hashing"], rubric_points=["Names a hash map", "Explains O(1) lookup"],
        )
        reply = json.loads(grade_reply({0: 7, 2: 6}))
        reply["questions"][0]["key_point_checks"] = [{"point": "a", "covered": False}, {"point": "b", "covered": True}]
        llm.return_value = json.dumps(reply)
        self._end()
        rows = self.session.insights["questions"]
        self.assertEqual(rows[0]["tags"], ["Hashing"])
        self.assertEqual([kp["covered"] for kp in rows[0]["key_points"]], [False, True])
        self.assertEqual(rows[2]["tags"], [])



def _row(index, score, tags, status="answered", key_points=None):
    row = {"index": index, "question": f"Q{index}", "type": "other", "status": status, "score": score,
           "covered": "", "missed": "", "wrong": "", "tags": tags}
    if key_points is not None:
        row["key_points"] = key_points
    return row


class TopicRollupTests(TestCase):
    """Weak topics come from per-question grades grouped by tag: recent
    answers weigh more, and a topic is rated once it has 2 graded questions."""

    def setUp(self):
        self.user = User.objects.create_user(username="topics", email="topics@example.com", password="pw12345!")
        company = Company.objects.create(name="Acme")
        role = Role.objects.create(company=company, title="SDE")
        self.round = Round.objects.create(role=role, title="Screen")
        self.client = APIClient()
        self.client.force_authenticate(self.user)

    def _session(self, rows, minutes_ago):
        session = InterviewSession.objects.create(
            user=self.user, round=self.round, status=InterviewSession.Status.COMPLETED,
            scores={"overall": 5}, insights={"questions": rows},
        )
        InterviewSession.objects.filter(pk=session.pk).update(started_at=timezone.now() - timedelta(minutes=minutes_ago))
        return session

    def test_rollup_weights_recent_answers_and_needs_two_questions(self):
        from .topics import candidate_topic_rollups

        sessions = [
            self._session([
                _row(0, 2, ["Database Indexing"], key_points=[{"point": "Old gap", "covered": False}]),
                _row(1, 9, ["Hash Maps"]),
                _row(2, 0, ["Rate Limiting"], status="skipped"),
                _row(3, None, ["Caching"], status="not_reached"),
            ], 20),
            self._session([
                _row(0, 6, ["database indexing"], key_points=[
                    {"point": "Indexes slow down writes", "covered": False}, {"point": "B-tree", "covered": True},
                ]),
                _row(1, 6, ["Rate Limiting"]),
            ], 10),
        ]
        topics = {t["name"]: t for t in candidate_topic_rollups(sessions)}
        self.assertNotIn("Caching", topics)  # unreached questions are not evidence
        indexing = topics["Database Indexing"]
        # (2 * 0.7 + 6 * 1) / 1.7
        self.assertEqual((indexing["average"], indexing["attempts"], indexing["level"]), (4.4, 2, "weak"))
        self.assertEqual(indexing["missed_points"], ["Indexes slow down writes"])
        self.assertEqual(topics["Rate Limiting"]["average"], 3.5)  # the skip counts as 0
        self.assertEqual(topics["Hash Maps"]["level"], "early")
        order = [t["name"] for t in candidate_topic_rollups(sessions)]
        self.assertEqual(order, ["Rate Limiting", "Database Indexing", "Hash Maps"])

    def test_legacy_sessions_fall_back_to_model_topics(self):
        from .topics import candidate_topic_rollups

        session = self._session([], 5)
        session.insights = {"topics": [{"name": "SQL", "score": 4}]}
        topics = candidate_topic_rollups([session])
        self.assertEqual([(t["name"], t["level"]) for t in topics], [("SQL", "early")])

    def test_progress_suggests_a_practice_round_for_weak_topics(self):
        skills = Company.objects.create(name="SQL", kind=Company.Kind.SKILL)
        role = Role.objects.create(company=skills, title="Intermediate")
        best = Round.objects.create(role=role, title="Indexing & Scaling")
        other = Round.objects.create(role=role, title="Queries")
        for round_obj, count in ((best, 2), (other, 1)):
            for i in range(count):
                InterviewQuestion.objects.create(
                    round=round_obj, question_text=f"{round_obj.title} {i}", question_type="other",
                    rubric_status="ready", topic_tags=["Database Indexing"], rubric_points=["a", "b"],
                )
        org = Organization.objects.create(name="Org", contact_email="o@example.com", contract_ends=timezone.now() + timedelta(days=30))
        org_company = Company.objects.create(name="Org", kind=Company.Kind.ENTERPRISE, organization=org)
        org_round = Round.objects.create(role=Role.objects.create(company=org_company, title="SDE"), title="Screen")
        for i in range(5):
            InterviewQuestion.objects.create(
                round=org_round, question_text=f"Private {i}", question_type="other",
                rubric_status="ready", topic_tags=["Database Indexing"], rubric_points=["a", "b"],
            )
        self._session([_row(0, 3, ["Database Indexing"])], 20)
        self._session([_row(0, 4, ["Database Indexing"]), _row(1, 9, ["Hash Maps"]), _row(2, 9, ["Hash Maps"])], 10)

        data = self.client.get("/api/interviews/progress/").json()
        topics = {t["name"]: t for t in data["topics"]}
        self.assertEqual(topics["Database Indexing"]["level"], "weak")
        self.assertEqual(topics["Database Indexing"]["practice"]["round_id"], best.pk)
        self.assertEqual(topics["Hash Maps"]["level"], "strong")
        self.assertIsNone(topics["Hash Maps"]["practice"])
        self.assertNotIn("_variants", topics["Hash Maps"])


class GradingCalibrationTests(TestCase):
    """The calibration set is well formed, and the drift checks pass a grader
    that matches the targets and fail one that does not (no network)."""

    def test_calibration_set_is_valid(self):
        from .calibration import load_cases

        cases = load_cases()
        self.assertGreaterEqual(len(cases), 12)
        self.assertEqual({case["mode"] for case in cases}, {"practice", "assessment"})

    def test_follow_ups_become_interviewer_turns(self):
        from .calibration import interview_for, load_cases

        case = next(c for c in load_cases() if any(isinstance(a, dict) for a in c["answers"]))
        plan, transcript = interview_for(case)
        self.assertEqual(plan[0]["rubric_points"], case["question"]["key_points"])
        self.assertEqual([t["role"] for t in transcript], ["ai", "user", "ai", "user"])
        self.assertEqual(transcript[2]["kind"], "follow_up")

    @staticmethod
    def _reply_for(cases, shift=0, flip_wrong=False):
        """A mocked grader reply that hits each case's targets (shifted)."""
        def reply(messages, **kwargs):
            record = json.loads(messages[1]["content"])
            answer = next(t["text"] for t in reversed(record["transcript"]) if t["role"] == "candidate")
            case = next(c for c in cases if c["question"]["text"] == record["question_bank"][0]["prompt"]
                        and answer in [a if isinstance(a, str) else a["answer"] for a in c["answers"]])
            expected = case["expected"]
            points = case["question"]["key_points"]
            score = max(0, min(10, expected["score"] + shift))
            wrong = expected["wrong_claim"] != flip_wrong
            turn = len(record["transcript"]) - 1
            return json.dumps({
                "communication": 5, "technical": 5, "problem_solving": 5, "feedback": "ok",
                "topics": [], "improvement_areas": [],
                "questions": [{
                    "question": 0, "score": score, "covered": "", "missed": "",
                    "wrong_claims": "Said something false." if wrong else "",
                    "evidence_turns": [turn] if score > 2 else [],
                    "key_point_checks": [{"point": p, "covered": i in expected["covered"]} for i, p in enumerate(points)],
                }],
            })
        return reply

    def test_grader_matching_the_targets_passes(self):
        from .calibration import load_cases, run_calibration

        cases = load_cases()
        with patch("apps.interviews.views.chat_completion", side_effect=self._reply_for(cases)):
            result = run_calibration(cases, runs=1, workers=1)
        failing = [(c["id"], c["scores"], c["errors"]) for c in result["cases"] if not c["passed"]]
        self.assertEqual(failing, [])
        self.assertTrue(result["summary"]["passed"])
        self.assertEqual(result["summary"]["point_agreement"], 1.0)

    def test_drifted_grader_fails(self):
        from .calibration import load_cases, run_calibration

        cases = load_cases()
        with patch("apps.interviews.views.chat_completion", side_effect=self._reply_for(cases, shift=-3, flip_wrong=True)):
            result = run_calibration(cases, runs=1, workers=1)
        summary = result["summary"]
        self.assertFalse(summary["passed"])
        self.assertGreater(summary["mean_error"], 1.0)
        self.assertEqual(summary["wrong_claim_accuracy"], 0.0)

    def test_failed_gradings_fail_the_case(self):
        from .calibration import load_cases, run_calibration

        case = load_cases()[0]
        with patch("apps.interviews.views.chat_completion", side_effect=RuntimeError("OpenRouter returned 402")):
            result = run_calibration([case], runs=2, workers=1)
        self.assertEqual(result["cases"][0]["scores"], [None, None])
        self.assertFalse(result["summary"]["passed"])

    @patch("apps.interviews.views.chat_completion")
    def test_score_with_a_missed_key_point_is_capped(self, llm):
        from .views import MAX_SCORE_WITH_MISSED_POINT, grade_interview

        plan = [{"question_text": "Q?", "question_type": "other", "ideal_answer": "", "rubric_points": ["a", "b"], "topic_tags": []}]
        transcript = [{"role": "ai", "question": 0, "text": "Q?"}, {"role": "user", "question": 0, "kind": "answer", "text": "An answer."}]
        reply = json.loads(grade_reply({0: 10}))
        reply["questions"][0]["key_point_checks"] = [{"point": "a", "covered": True}, {"point": "b", "covered": False}]
        llm.return_value = json.dumps(reply)
        kwargs = dict(questions=plan, transcript=transcript, company_name="C", role_title="R", round_title="T", assessment=False, detailed=False)
        self.assertEqual(grade_interview(**kwargs)["insights"]["questions"][0]["score"], MAX_SCORE_WITH_MISSED_POINT)
        reply["questions"][0]["key_point_checks"][1]["covered"] = True
        llm.return_value = json.dumps(reply)
        self.assertEqual(grade_interview(**kwargs)["insights"]["questions"][0]["score"], 10)


def _long_interview(count=8, points=("States the idea", "Gives an example")):
    """A recruiter-style interview with `count` answered questions, each with
    an answer and a follow-up answer."""
    plan, transcript = [], []
    for index in range(count):
        plan.append({
            "question_text": f"Question {index}?", "question_type": "other", "ideal_answer": "",
            "rubric_points": list(points), "topic_tags": [],
        })
        transcript += [
            {"role": "ai", "question": index, "text": f"Question {index}?"},
            {"role": "user", "question": index, "kind": "answer", "text": f"Answer {index} states the idea."},
            {"role": "ai", "for_question": index, "kind": "follow_up", "text": "Example?"},
            {"role": "user", "question": index, "kind": "answer", "text": f"An example for {index}."},
        ]
    return plan, transcript


def _fake_grader(*, bad=(), score=7):
    """A chat_completion stand-in that answers whichever part it is asked for:
    a grade for each question in the record (citing that question's first
    turn), the summary fields, or both. Questions in `bad` cite no evidence."""
    def reply(messages, **kwargs):
        record = json.loads(messages[1]["content"])
        system = messages[0]["content"]
        first_turn = {}
        for turn in record["transcript"]:
            if "turn_id" in turn:
                first_turn.setdefault(turn["question"], turn["turn_id"])
        result = {}
        if '"questions": [' in system:
            result["questions"] = [
                {
                    "question": q["question"], "score": score, "covered": "ok", "missed": "", "wrong_claims": "",
                    "evidence_turns": [] if q["question"] in bad else [first_turn[q["question"]]],
                    "key_point_checks": [{"point": p, "covered": True} for p in q.get("key_points", [])],
                }
                for q in record["question_bank"] if q["status"] == "answered"
            ]
        if '"communication"' in system:
            result.update(
                communication=6, technical=7, problem_solving=5, feedback="Solid overall.",
                topics=[{"name": "Caching", "score": 7, "note": "Fine."}, {"bad": "topic"}],
                improvement_areas=[{"area": "Depth", "suggestion": "Go deeper."}],
            )
        return json.dumps(result)
    return reply


class GradingRecoveryTests(TestCase):
    """Long interviews are graded in batches, a bad question is repaired or
    estimated instead of failing everything, and retries change the call."""

    def _grade(self, transcript, plan, **kwargs):
        from .views import grade_interview

        return grade_interview(
            questions=plan, transcript=transcript, company_name="C", role_title="R", round_title="T",
            assessment=True, detailed=True, **kwargs,
        )

    def test_long_interview_is_graded_in_batches_plus_a_summary(self):
        plan, transcript = _long_interview(8)
        with patch("apps.interviews.views.chat_completion", side_effect=_fake_grader()) as llm:
            result = self._grade(transcript, plan)
        parts = sorted(
            (len(json.loads(call.args[0][1]["content"])["question_bank"]), '"communication"' in call.args[0][0]["content"])
            for call in llm.call_args_list
        )
        # Two question batches (5 + 3, no summary fields) and one summary over all 8.
        self.assertEqual(parts, [(3, False), (5, False), (8, True)])
        for call in llm.call_args_list:
            self.assertEqual(call.kwargs["timeout"], 120)
            record = json.loads(call.args[0][1]["content"])
            asked = {q["question"] for q in record["question_bank"]}
            self.assertTrue(all(turn["question"] in asked for turn in record["transcript"]))
        self.assertEqual(result["scores"], {"communication": 6, "technical": 7, "problem_solving": 5, "overall": 7.0})
        self.assertEqual([q["score"] for q in result["insights"]["questions"]], [7] * 8)
        self.assertNotIn("provisional", result["insights"])
        # The malformed topic is dropped, not fatal.
        self.assertEqual([t["name"] for t in result["insights"]["topics"]], ["Caching"])

    def test_short_interview_is_one_call(self):
        plan, transcript = _long_interview(6)
        with patch("apps.interviews.views.chat_completion", side_effect=_fake_grader()) as llm:
            self._grade(transcript, plan)
        self.assertEqual(llm.call_count, 1)

    def test_unfixable_question_raises_unless_partial_results_are_allowed(self):
        plan, transcript = _long_interview(8)
        with patch("apps.interviews.views.chat_completion", side_effect=_fake_grader(bad={6})):
            with self.assertRaisesRegex(ValueError, "question 6: it was scored above 2"):
                self._grade(transcript, plan)
            result = self._grade(transcript, plan, partial_ok=True)
        rows = result["insights"]["questions"]
        self.assertTrue(rows[6]["auto"])
        self.assertEqual(sum(1 for row in rows if row.get("auto")), 1)
        self.assertEqual(result["insights"]["provisional"], {"auto_questions": 1, "reason": "partial"})
        self.assertEqual(result["scores"]["technical"], 7)

    def test_retries_change_temperature_then_model(self):
        from core.openrouter_client import FALLBACK_GRADING_MODEL, MODEL

        plan, transcript = _long_interview(2)
        seen = []
        for attempt in (1, 2, 3):
            with patch("apps.interviews.views.chat_completion", side_effect=_fake_grader()) as llm:
                self._grade(transcript, plan, attempt=attempt)
            seen.append((llm.call_args.kwargs["model"], llm.call_args.kwargs["temperature"]))
        self.assertEqual(seen, [(MODEL, 0), (MODEL, 0.3), (FALLBACK_GRADING_MODEL, 0.3)])

    def test_rejected_fallback_model_falls_back_to_the_default(self):
        from core.openrouter_client import MODEL

        plan, transcript = _long_interview(2)
        grader = _fake_grader()

        def reply(messages, **kwargs):
            if kwargs["model"] != MODEL:
                raise RuntimeError("OpenRouter returned 404: no such model")
            return grader(messages, **kwargs)

        with patch("apps.interviews.views.chat_completion", side_effect=reply) as llm:
            self._grade(transcript, plan, attempt=3)
        self.assertEqual([call.kwargs["model"] for call in llm.call_args_list][-1], MODEL)

    def test_over_long_feedback_is_trimmed_not_rejected(self):
        from .views import _check_summary

        summary, problem = _check_summary(
            {"communication": 5, "technical": 5, "problem_solving": 5, "feedback": "Good point. " * 400},
            detailed=False,
        )
        self.assertEqual(problem, "")
        self.assertLessEqual(len(summary["feedback"]), 2600)
        self.assertTrue(summary["feedback"].endswith("."))


@patch("apps.interviews.scoring.scoring_runs_inline", return_value=False)
class GradingQueueRecoveryTests(TestCase):
    """What the worker does when grading fails, and when it never finishes."""

    def setUp(self):
        self.user = User.objects.create_user(username="cand", email="cand@example.com", is_email_verified=True)
        org = Organization.objects.create(
            name="Example Org", contact_email="hiring@example.com", contract_ends=timezone.now() + timedelta(days=1),
        )
        company = Company.objects.create(name="Example Org", organization=org, kind="enterprise")
        self.round = Round.objects.create(role=Role.objects.create(company=company, title="Engineer"), title="Tech")
        plan, transcript = _long_interview(2, points=("Names a hash map", "Explains constant time lookup"))
        transcript[1]["text"] = "I would use a hash map, it gives constant time lookup on average."
        self.session = InterviewSession.objects.create(
            user=self.user, round=self.round, question_plan=plan, transcript=transcript,
            status=InterviewSession.Status.SCORING, scoring_available_at=timezone.now(),
        )
        self.invite = OrgCandidateInvite.objects.create(
            organization=org, round=self.round, candidate_email=self.user.email, session=self.session,
            status=OrgCandidateInvite.Status.STARTED, expires_at=timezone.now() + timedelta(days=1),
        )

    def _run(self):
        from .scoring import run_scoring_job

        with patch("apps.interviews.scoring.connections"):
            run_scoring_job(self.session.pk)
        self.session.refresh_from_db()
        InterviewSession.objects.filter(pk=self.session.pk).update(scoring_available_at=timezone.now())

    def test_failed_attempts_back_off_then_publish_a_provisional_grade(self, _inline):
        with patch("apps.interviews.views.chat_completion", side_effect=RuntimeError("OpenRouter returned 402")):
            with self.assertLogs("apps.interviews.scoring", "WARNING") as logs:
                self._run()
            self.assertEqual(self.session.status, InterviewSession.Status.SCORING)
            self.assertEqual(self.session.scoring_error, "")
            self.assertIn("402", self.session.scoring_last_error)
            self.assertIn("reason=OpenRouter returned 402", logs.output[0])
            self._run()
            self._run()
        self.assertEqual(self.session.status, InterviewSession.Status.COMPLETED)
        self.assertTrue(self.session.scoring_provisional)
        self.assertEqual(self.session.insights["provisional"]["reason"], "ai_unavailable")
        rows = self.session.insights["questions"]
        self.assertTrue(all(row["auto"] for row in rows))
        self.assertEqual([kp["covered"] for kp in rows[0]["key_points"]], [True, True])
        self.assertGreater(rows[0]["score"], rows[1]["score"])
        self.assertEqual(set(self.session.scores), {"overall"})
        self.invite.refresh_from_db()
        self.assertEqual(self.invite.status, OrgCandidateInvite.Status.COMPLETED)

    def test_attempts_that_never_finish_still_end_in_a_result(self, _inline):
        # Three claims whose worker died mid-grade: no attempt recorded a result.
        InterviewSession.objects.filter(pk=self.session.pk).update(scoring_attempts=3)
        with patch("apps.interviews.views.chat_completion") as llm, self.assertLogs("apps.interviews.scoring", "WARNING"):
            self._run()
        llm.assert_not_called()
        self.assertEqual(self.session.status, InterviewSession.Status.COMPLETED)
        self.assertTrue(self.session.scoring_provisional)
        self.assertIn("worker stopped", self.session.scoring_last_error)

    def test_practice_interview_keeps_the_error_instead(self, _inline):
        self.invite.delete()
        company = Company.objects.create(name="Practice Co")
        InterviewSession.objects.filter(pk=self.session.pk).update(
            round=Round.objects.create(role=Role.objects.create(company=company, title="SDE"), title="Screen"),
            scoring_attempts=2,
        )
        with patch("apps.interviews.views.chat_completion", return_value="not json"), \
                self.assertLogs("apps.interviews.scoring", "WARNING"):
            self._run()
        self.assertEqual(self.session.status, InterviewSession.Status.SCORING)
        self.assertTrue(self.session.scoring_error)
        self.assertFalse(self.session.scoring_provisional)
        self.assertIn("JSONDecodeError", self.session.scoring_last_error)
