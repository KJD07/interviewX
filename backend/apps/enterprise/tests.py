import csv
import io
import json
from datetime import timedelta
from unittest.mock import patch

from django.contrib.auth import get_user_model
from django.core.cache import cache
from asgiref.sync import async_to_sync
from django.test import TestCase, TransactionTestCase, override_settings
from django.utils import timezone
from rest_framework.test import APIClient

from apps.companies.models import Company, Role, Round
from apps.interviews.models import InterviewSession

from core.read_cache import enterprise_dashboard_aggregates_key

from .models import Organization, OrganizationMember, OrgCandidateInvite

User = get_user_model()


class OrgDashboardActivityTests(TestCase):
    def setUp(self):
        cache.clear()
        self.user = User.objects.create_user(
            username="recruiter",
            email="recruiter@acme.test",
            password="pw12345!",
        )
        self.org = Organization.objects.create(
            name="Acme Hiring",
            contact_email="hiring@acme.test",
            candidate_quota=20,
            contract_ends=timezone.now() + timedelta(days=90),
        )
        OrganizationMember.objects.create(
            organization=self.org, user=self.user, role=OrganizationMember.Role.ADMIN
        )
        company = Company.objects.create(
            name="Acme Hiring",
            tone_style="formal_strict",
            kind=Company.Kind.ENTERPRISE,
            organization=self.org,
        )
        role = Role.objects.create(company=company, title="Software Engineer")
        self.round = Round.objects.create(role=role, title="Technical Screen")
        self.client = APIClient()
        self.client.force_authenticate(self.user)

    def _invite(self, email, **kwargs):
        defaults = dict(
            organization=self.org,
            round=self.round,
            candidate_email=email,
            expires_at=timezone.now() + timedelta(days=7),
        )
        defaults.update(kwargs)
        return OrgCandidateInvite.objects.create(**defaults)

    def test_dashboard_aggregates_cached_until_invite_mutation(self):
        self._invite("cached@acme.test")
        res1 = self.client.get("/api/enterprise/dashboard/")
        self.assertEqual(res1.status_code, 200)
        self.assertIsNotNone(cache.get(enterprise_dashboard_aggregates_key(self.org.pk)))

        with patch("apps.enterprise.views.invite_dashboard_counts") as counts_fn:
            res2 = self.client.get("/api/enterprise/dashboard/")
            self.assertEqual(res2.status_code, 200)
            counts_fn.assert_not_called()

        expires = (timezone.now() + timedelta(days=7)).isoformat()
        with patch("apps.enterprise.emails.send_mail"):
            self.client.post(
                "/api/enterprise/invites/",
                {
                    "round": self.round.pk,
                    "candidate_email": "newcache@acme.test",
                    "expires_at": expires,
                },
                format="json",
            )
        self.assertIsNone(cache.get(enterprise_dashboard_aggregates_key(self.org.pk)))

    def test_invite_series_is_twelve_weeks_and_counts_this_week(self):
        self._invite("one@acme.test")
        self._invite("two@acme.test")
        old = self._invite("old@acme.test")
        OrgCandidateInvite.objects.filter(pk=old.pk).update(
            created_at=timezone.now() - timedelta(weeks=3)
        )

        res = self.client.get("/api/enterprise/dashboard/")
        self.assertEqual(res.status_code, 200)
        series = res.json()["invite_series"]
        self.assertEqual(len(series), 12)
        self.assertEqual(series[-1]["count"], 2)
        self.assertEqual(series[-4]["count"], 1)
        self.assertEqual(sum(point["count"] for point in series), 3)

    def test_recent_activity_covers_live_finished_and_expiring(self):
        live_invite = self._invite("devsharma@gmail.com")
        session = InterviewSession.objects.create(
            user=self.user,
            round=self.round,
            status=InterviewSession.Status.IN_PROGRESS,
        )
        live_invite.session = session
        live_invite.status = OrgCandidateInvite.Status.STARTED
        live_invite.save()

        done_invite = self._invite("priya.n@outlook.com")
        done = InterviewSession.objects.create(
            user=self.user,
            round=self.round,
            status=InterviewSession.Status.COMPLETED,
            scores={"overall": 6, "technical": 5},
            ended_at=timezone.now() - timedelta(hours=2),
        )
        InterviewSession.objects.filter(pk=done.pk).update(
            started_at=timezone.now() - timedelta(hours=3)
        )
        done_invite.session = done
        done_invite.status = OrgCandidateInvite.Status.COMPLETED
        done_invite.save()

        self._invite(
            "yatinangi@gmail.com",
            expires_at=timezone.now() + timedelta(days=3),
        )

        res = self.client.get("/api/enterprise/dashboard/")
        activity = res.json()["recent_activity"]
        texts = [row["text"] for row in activity]
        self.assertTrue(any("devsharma@gmail.com started Technical Screen" == t for t in texts))
        self.assertTrue(any(row["live"] for row in activity if "devsharma" in row["text"]))
        self.assertTrue(any("priya.n@outlook.com finished Technical Screen — 6/10" == t for t in texts))
        self.assertTrue(any("yatinangi@gmail.com invited to Technical Screen" == t for t in texts))

    def test_non_member_still_gets_404(self):
        outsider = User.objects.create_user(
            username="outsider", email="out@test.com", password="pw12345!"
        )
        client = APIClient()
        client.force_authenticate(outsider)
        res = client.get("/api/enterprise/dashboard/")
        self.assertEqual(res.status_code, 404)
        self.assertNotIn("invite_series", res.json())

    def test_invite_list_reports_duration_only_for_ended_interviews(self):
        now = timezone.now()
        done = InterviewSession.objects.create(user=self.user, round=self.round, status=InterviewSession.Status.COMPLETED)
        InterviewSession.objects.filter(pk=done.pk).update(started_at=now - timedelta(minutes=42, seconds=15), ended_at=now)
        self._invite("done@acme.test", session=done, status=OrgCandidateInvite.Status.COMPLETED)
        live = InterviewSession.objects.create(user=self.user, round=self.round)
        self._invite("live@acme.test", session=live, status=OrgCandidateInvite.Status.STARTED)
        unbegun = InterviewSession.objects.create(user=self.user, round=self.round, awaiting_begin=True)
        self._invite("unbegun@acme.test", session=unbegun, status=OrgCandidateInvite.Status.STARTED)
        self._invite("pending@acme.test")

        rows = {row["candidate_email"]: row["duration_seconds"] for row in self.client.get("/api/enterprise/invites/").json()["results"]}
        self.assertEqual(rows, {"done@acme.test": 2535, "live@acme.test": None, "unbegun@acme.test": None, "pending@acme.test": None})

    def test_dashboard_sends_interview_columns_with_live_view_only_when_enabled(self):
        keys = lambda: [c["key"] for c in self.client.get("/api/enterprise/dashboard/").json()["interview_columns"]]
        self.assertEqual(keys(), ["candidate", "role", "status", "score", "duration", "decision", "expires"])
        self.org.live_camera_enabled = True
        self.org.save(update_fields=["live_camera_enabled"])
        self.assertEqual(keys(), ["candidate", "role", "status", "score", "duration", "decision", "live_view", "expires"])
        columns = {c["key"]: c for c in self.client.get("/api/enterprise/dashboard/").json()["interview_columns"]}
        self.assertEqual(columns["duration"]["stages"], ["finished"])
        self.assertEqual(columns["decision"]["stages"], ["finished"])

    def _finished(self, email, *, round_obj=None, overall=7.0, insights=None):
        session = InterviewSession.objects.create(
            user=self.user, round=round_obj or self.round, status=InterviewSession.Status.COMPLETED,
            scores={"overall": overall}, insights=insights if insights is not None else {},
        )
        return self._invite(email, round=round_obj or self.round, session=session, status=OrgCandidateInvite.Status.COMPLETED)

    def test_decision_is_set_and_cleared_on_finished_interviews_only(self):
        invite = self._finished("done@acme.test")
        url = f"/api/enterprise/invites/{invite.pk}/decision/"
        res = self.client.patch(url, {"decision": "selected"}, format="json")
        self.assertEqual(res.status_code, 200)
        self.assertEqual(res.json()["decision"], "selected")
        self.assertNotIn("feedback", res.json())
        invite.refresh_from_db()
        self.assertEqual((invite.decision, invite.decided_by), ("selected", self.user))
        self.assertEqual(self.client.get("/api/enterprise/invites/").json()["results"][0]["decision"], "selected")

        self.assertEqual(self.client.patch(url, {"decision": ""}, format="json").status_code, 200)
        invite.refresh_from_db()
        self.assertEqual((invite.decision, invite.decided_by), ("", None))
        self.assertEqual(self.client.patch(url, {"decision": "maybe"}, format="json").status_code, 400)

        pending = self._invite("pending@acme.test")
        res = self.client.patch(f"/api/enterprise/invites/{pending.pk}/decision/", {"decision": "rejected"}, format="json")
        self.assertEqual(res.status_code, 409)

        outsider = User.objects.create_user(username="out", email="out@x.test", password="pw12345!")
        other = APIClient()
        other.force_authenticate(outsider)
        self.assertEqual(other.patch(url, {"decision": "rejected"}, format="json").status_code, 404)

    def test_shortlist_csv_has_selected_finished_interviews_only(self):
        design = Round.objects.create(role=self.round.role, title="System Design")
        top = self._finished("top@acme.test", overall=8.5, insights={"topics": [
            {"name": "=HYPERLINK(\"x\")", "score": 5, "note": ""}, {"name": "Caching", "score": 8, "note": ""},
        ]})
        low = self._finished("low@acme.test", overall=6.0, insights={"topics": [], "questions": [
            {"index": 0, "tags": ["SQL", "Performance"]}, {"index": 1, "tags": ["sql", "APIs"]},
        ]})
        other_round = self._finished("design@acme.test", round_obj=design, overall=9.0)
        rejected = self._finished("no@acme.test")
        self._finished("undecided@acme.test")
        OrgCandidateInvite.objects.filter(pk__in=[top.pk, low.pk, other_round.pk]).update(decision="selected")
        OrgCandidateInvite.objects.filter(pk=rejected.pk).update(decision="rejected")
        other_org = Organization.objects.create(
            name="Other", contact_email="o@other.test", candidate_quota=5, contract_ends=timezone.now() + timedelta(days=9),
        )
        OrgCandidateInvite.objects.create(
            organization=other_org, round=self.round, candidate_email="spy@other.test", decision="selected",
            expires_at=timezone.now() + timedelta(days=3),
        )

        res = self.client.get("/api/enterprise/invites/export/")
        self.assertEqual(res.status_code, 200)
        self.assertEqual(res["Content-Type"], "text/csv; charset=utf-8")
        self.assertIn('attachment; filename="acme-hiring-shortlist-', res["Content-Disposition"])
        body = res.content.decode("utf-8")
        self.assertTrue(body.startswith("\ufeff"))
        rows = list(csv.reader(io.StringIO(body.lstrip("\ufeff"))))
        self.assertEqual(rows, [
            ["Candidate email", "Round", "Overall score", "Topics covered"],
            ["design@acme.test", "Software Engineer — System Design", "9", ""],
            ["top@acme.test", "Software Engineer — Technical Screen", "8.5", "'=HYPERLINK(\"x\"); Caching"],
            ["low@acme.test", "Software Engineer — Technical Screen", "6", "SQL; Performance; APIs"],
        ])

        res = self.client.get("/api/enterprise/invites/export/", {"round": design.pk})
        one_round = res.content.decode()
        self.assertIn("design@acme.test", one_round)
        self.assertNotIn("top@acme.test", one_round)
        self.assertRegex(
            res["Content-Disposition"],
            r'^attachment; filename="acme-hiring-shortlist-software-engineer-system-design-\d{4}-\d{2}-\d{2}\.csv"$',
        )
        all_rounds = self.client.get("/api/enterprise/invites/export/")
        self.assertRegex(all_rounds["Content-Disposition"], r'filename="acme-hiring-shortlist-\d{4}-\d{2}-\d{2}\.csv"$')
        # Another organization's round: not found, rather than an empty file.
        foreign_round = Round.objects.create(
            role=Role.objects.create(
                company=Company.objects.create(name="Other", kind=Company.Kind.ENTERPRISE, organization=other_org),
                title="Spy",
            ),
            title="Secret",
        )
        self.assertEqual(self.client.get("/api/enterprise/invites/export/", {"round": foreign_round.pk}).status_code, 404)
        self.assertEqual(self.client.get("/api/enterprise/invites/export/", {"round": "x"}).status_code, 400)

    def test_invite_list_ids_filter_and_detail_are_org_scoped(self):
        first = self._invite("first@acme.test")
        second = self._invite("second@acme.test")
        self._invite("third@acme.test")
        rows = self.client.get(f"/api/enterprise/invites/?ids={first.pk},{second.pk}").json()
        self.assertEqual({row["id"] for row in rows}, {first.pk, second.pk})
        for bad in ["", "abc", "1,-2", ",".join(["1"] * 201)]:
            self.assertEqual(self.client.get("/api/enterprise/invites/", {"ids": bad}).status_code, 400, bad)

        other_org = Organization.objects.create(
            name="Other", contact_email="o@other.test", candidate_quota=5,
            contract_ends=timezone.now() + timedelta(days=90),
        )
        foreign = OrgCandidateInvite.objects.create(
            organization=other_org, round=self.round, candidate_email="x@other.test",
            expires_at=timezone.now() + timedelta(days=3),
        )
        self.assertEqual(self.client.get(f"/api/enterprise/invites/?ids={foreign.pk}").json(), [])
        self.assertEqual(self.client.get(f"/api/enterprise/invites/{foreign.pk}/").status_code, 404)
        self.assertEqual(self.client.get(f"/api/enterprise/invites/{first.pk}/").json()["feedback"], None)

    def test_invite_list_reports_stage_and_reason_before_scoring_finishes(self):
        self._invite("pending@acme.test")
        self._invite("expired@acme.test", expires_at=timezone.now() - timedelta(days=1))
        live = InterviewSession.objects.create(user=self.user, round=self.round)
        self._invite("live@acme.test", session=live, status=OrgCandidateInvite.Status.STARTED)
        scoring = InterviewSession.objects.create(
            user=self.user, round=self.round, status=InterviewSession.Status.SCORING,
            end_reason=InterviewSession.EndReason.QUESTIONS_COMPLETED, ended_at=timezone.now(),
        )
        self._invite("scoring@acme.test", session=scoring, status=OrgCandidateInvite.Status.STARTED)
        legacy = InterviewSession.objects.create(
            user=self.user, round=self.round, status=InterviewSession.Status.COMPLETED, time_expired=True,
        )
        self._invite("timeout@acme.test", session=legacy, status=OrgCandidateInvite.Status.COMPLETED)

        res = self.client.get("/api/enterprise/invites/")
        self.assertEqual(res.status_code, 200)
        self.assertEqual({row["candidate_email"]: (row["candidate_status"], row["end_reason"]) for row in res.json()["results"]}, {
            "pending@acme.test": ("pending", None),
            "expired@acme.test": ("expired", None),
            "live@acme.test": ("live", None),
            "scoring@acme.test": ("finished", "All interview questions completed"),
            "timeout@acme.test": ("finished", "Time limit reached"),
        })

    @patch("apps.interviews.scoring.scoring_runs_inline", new=lambda: True)
    @patch("apps.interviews.views.chat_completion")
    def test_recruiter_recovers_stalled_assessment_with_concise_answers(self, grader):
        session = InterviewSession.objects.create(
            user=self.user, round=self.round, status="scoring",
            scoring_available_at=timezone.now() - timedelta(minutes=1),
            question_plan=[
                {"question_text": text, "question_type": "other"} for text in
                ["Name a key-value store.", "An unasked question."]
            ],
            transcript=[
                {"role": "ai", "question": 0, "text": "Name a key-value store."},
                {"role": "user", "question": 0, "text": "Redis"},
                {"role": "ai", "for_question": 0, "kind": "follow_up", "text": "Which data structure for rankings?"},
                {"role": "user", "question": 0, "text": "Sorted sets"},
            ],
        )
        invite = self._invite("candidate@example.test", session=session, status=OrgCandidateInvite.Status.STARTED)
        grader.return_value = json.dumps(dict(
            communication=8, technical=9, problem_solving=8,
            questions=[{"question": 0, "score": 8, "covered": "Redis with sorted sets.", "missed": "", "evidence_turns": [1, 3]}],
            feedback="Correct store and data structure.", topics=[], improvement_areas=[],
        ))
        row, = self.client.get("/api/enterprise/invites/").json()["results"]
        self.assertEqual(row["session_status"], "completed")
        # A recruiter assessment counts the unreached question as 0: (8 + 0) / 2.
        self.assertEqual(row["scores"]["overall"], 4.0)
        self.assertEqual(row["scores"]["technical"], 9)
        # Feedback and insights come only from the one-invite detail endpoint.
        self.assertNotIn("insights", row)
        self.assertNotIn("feedback", row)
        detail = self.client.get(f"/api/enterprise/invites/{invite.pk}/").json()
        self.assertEqual(detail["feedback"], "Correct store and data structure.")
        self.assertEqual([q["status"] for q in detail["insights"]["questions"]], ["answered", "not_reached"])
        self.assertEqual(detail["insights"]["evidence"], ["Redis", "Sorted sets"])
        record = json.loads(grader.call_args.args[0][1]["content"])
        self.assertEqual(record["transcript"][2]["text"], "Which data structure for rankings?")
        self.assertEqual(len(record["question_bank"]), 1)

    @patch("apps.interviews.scoring.scoring_runs_inline", new=lambda: True)
    @patch("apps.interviews.views.chat_completion")
    def test_retry_estimates_an_unsupported_grade_then_replaces_it(self, grader):
        session = InterviewSession.objects.create(
            user=self.user, round=self.round, status="scoring", scoring_error="Failed",
            transcript=[{"role": "ai", "text": "Which protocol?"}, {"role": "user", "text": "TCP"}],
        )
        invite = self._invite("candidate@example.test", session=session, status=OrgCandidateInvite.Status.STARTED)
        url = f"/api/enterprise/invites/{invite.pk}/retry-assessment/"
        grade = dict(communication=8, technical=8, problem_solving=8, feedback="Correct protocol.", topics=[], improvement_areas=[])
        # Citing the interviewer's turn is no evidence: the 8 can't stand, and
        # after the repair pass repeats it the question is estimated instead.
        for reference, provisional in [(0, True), (1, False)]:
            question = {"question": 0, "score": 8, "covered": "TCP.", "missed": "", "evidence_turns": [reference]}
            grader.return_value = json.dumps({**grade, "questions": [question]})
            self.assertEqual(self.client.post(url).status_code, 202)
            row, = self.client.get("/api/enterprise/invites/").json()["results"]
            self.assertEqual(row["session_status"], "completed")
            self.assertEqual(row["scoring_provisional"], provisional)
            self.assertEqual(row["scoring_error"], "")
            detail = self.client.get(f"/api/enterprise/invites/{invite.pk}/").json()
            self.assertEqual(detail["insights"]["questions"][0].get("auto", False), provisional)
            self.assertEqual("provisional" in detail["insights"], provisional)
        self.assertEqual(row["scores"]["overall"], 8)
        # A real grade is no longer retried.
        self.assertEqual(self.client.post(url).status_code, 409)

    @patch("apps.interviews.scoring.scoring_runs_inline", new=lambda: True)
    @patch("apps.interviews.views.chat_completion")
    def test_evidence_must_come_from_the_graded_question(self, grader):
        session = InterviewSession.objects.create(
            user=self.user, round=self.round, status="scoring",
            scoring_available_at=timezone.now() - timedelta(minutes=1),
            question_plan=[{"question_text": t, "question_type": "other"} for t in ["Q1?", "Q2?"]],
            transcript=[
                {"role": "ai", "question": 0, "text": "Q1?"},
                {"role": "user", "question": 0, "text": "Redis"},
                {"role": "ai", "question": 1, "text": "Q2?"},
                {"role": "user", "question": 1, "text": "I am not sure, maybe a list"},
            ],
        )
        self._invite("candidate@example.test", session=session, status=OrgCandidateInvite.Status.STARTED)
        grade = dict(communication=6, technical=6, problem_solving=6, feedback="Mixed.", topics=[], improvement_areas=[])
        wrong = {"question": 0, "score": 9, "covered": "Redis.", "missed": "", "evidence_turns": [3]}
        fixed = {**wrong, "evidence_turns": [1]}
        grader.side_effect = [
            json.dumps({**grade, "questions": [
                wrong, {"question": 1, "score": 2, "covered": "", "missed": "No structure named.", "evidence_turns": []},
            ]}),
            json.dumps({"questions": [fixed]}),
        ]
        row, = self.client.get("/api/enterprise/invites/").json()["results"]
        # Question 1's grade is kept; only question 0 is asked again, told why.
        self.assertEqual(row["session_status"], "completed")
        self.assertFalse(row["scoring_provisional"])
        self.assertEqual(row["scores"]["overall"], 5.5)
        repair = grader.call_args_list[1].args[0]
        self.assertIn("question 0: it was scored above 2 without citing", repair[0]["content"])
        self.assertEqual([q["question"] for q in json.loads(repair[1]["content"])["question_bank"]], [0])

    def test_recruiter_reads_the_transcript_without_drafts_or_rubric(self):
        session = InterviewSession.objects.create(
            user=self.user, round=self.round, status="scoring", scoring_error="Failed",
            question_plan=[{"question_text": "Write a sum function.", "question_type": "coding", "ideal_answer": "SECRET rubric"}],
            transcript=[
                {"role": "ai", "question": 0, "text": "Write a sum function.", "ts": "t0"},
                {"role": "user", "question": 0, "kind": "draft", "text": "draft",
                 "workspace": {"type": "coding", "content": "def s(", "draft": True}},
                {"role": "user", "question": 0, "text": "Candidate submitted code:\n...",
                 "workspace": {"type": "coding", "content": "def s(a, b): return a + b", "language": "python"}},
                {"role": "ai", "for_question": 0, "kind": "follow_up", "text": "Complexity?"},
                {"role": "user", "question": 0, "kind": "no_response", "text": "(No response)"},
            ],
        )
        invite = self._invite("candidate@example.test", session=session, status=OrgCandidateInvite.Status.STARTED)
        res = self.client.get(f"/api/enterprise/invites/{invite.pk}/transcript/")
        self.assertEqual(res.status_code, 200)
        body = res.json()
        self.assertNotIn("SECRET", json.dumps(body))
        self.assertEqual(body["questions"], [{"index": 0, "question": "Write a sum function."}])
        self.assertEqual([(t["speaker"], t["text"]) for t in body["turns"]], [
            ("interviewer", "Write a sum function."),
            ("candidate", "def s(a, b): return a + b"),
            ("interviewer", "Complexity?"),
            ("candidate", "(No response)"),
        ])
        self.assertEqual(body["turns"][1]["workspace"], {"type": "coding", "language": "python"})
        self.assertEqual((body["turns"][2]["kind"], body["turns"][2]["question"]), ("follow_up", 0))

        InterviewSession.objects.filter(pk=session.pk).update(status=InterviewSession.Status.IN_PROGRESS)
        self.assertEqual(self.client.get(f"/api/enterprise/invites/{invite.pk}/transcript/").status_code, 409)
        other = User.objects.create_user(username="outsider", email="outsider@other.test", password="pw12345!")
        other_org = Organization.objects.create(
            name="Other", contact_email="o@other.test", contract_ends=timezone.now() + timedelta(days=9),
        )
        OrganizationMember.objects.create(organization=other_org, user=other, role=OrganizationMember.Role.ADMIN)
        client = APIClient()
        client.force_authenticate(other)
        self.assertEqual(client.get(f"/api/enterprise/invites/{invite.pk}/transcript/").status_code, 404)

    def test_provisional_score_is_marked_in_the_export(self):
        invite = self._finished("auto@acme.test", overall=4.5)
        InterviewSession.objects.filter(pk=invite.session_id).update(scoring_provisional=True)
        OrgCandidateInvite.objects.filter(pk=invite.pk).update(decision="selected")
        rows = list(csv.reader(io.StringIO(
            self.client.get("/api/enterprise/invites/export/").content.decode("utf-8").lstrip("\ufeff"),
        )))
        self.assertEqual(rows[1][2], "4.5 (provisional)")
        row, = self.client.get("/api/enterprise/invites/").json()["results"]
        self.assertTrue(row["scoring_provisional"])

    @patch("apps.interviews.scoring.scoring_runs_inline", new=lambda: True)
    @patch("apps.interviews.views.chat_completion")
    def test_all_skips_and_silence_receive_no_credit(self, grader):
        session = InterviewSession.objects.create(
            user=self.user, round=self.round, status="scoring", scoring_error="Failed",
            transcript=[{"role": "user", "kind": "skip", "text": "pass"},
                        {"role": "user", "kind": "no_response", "text": "(No response)"}],
        )
        invite = self._invite("candidate@example.test", session=session, status=OrgCandidateInvite.Status.STARTED)
        self.client.post(f"/api/enterprise/invites/{invite.pk}/retry-assessment/")
        row, = self.client.get("/api/enterprise/invites/").json()["results"]
        self.assertEqual(row["scores"]["overall"], 0)
        grader.assert_not_called()

    def test_invite_dashboard_counts_use_candidate_status(self):
        pending = self._invite("pending@acme.test")
        expired = self._invite(
            "expired@acme.test",
            expires_at=timezone.now() - timedelta(days=1),
        )
        live_invite = self._invite("live@acme.test")
        live_session = InterviewSession.objects.create(
            user=self.user,
            round=self.round,
            status=InterviewSession.Status.IN_PROGRESS,
        )
        live_invite.session = live_session
        live_invite.status = OrgCandidateInvite.Status.STARTED
        live_invite.save()

        done_invite = self._invite("done@acme.test")
        done_session = InterviewSession.objects.create(
            user=self.user,
            round=self.round,
            status=InterviewSession.Status.COMPLETED,
        )
        done_invite.session = done_session
        done_invite.status = OrgCandidateInvite.Status.COMPLETED
        done_invite.save()

        stale_started = self._invite("stale@acme.test")
        stale_session = InterviewSession.objects.create(
            user=self.user,
            round=self.round,
            status=InterviewSession.Status.COMPLETED,
        )
        stale_started.session = stale_session
        stale_started.status = OrgCandidateInvite.Status.STARTED
        stale_started.save()

        res = self.client.get("/api/enterprise/dashboard/")
        counts = res.json()["invite_counts"]
        self.assertEqual(counts["pending"], 1)
        self.assertEqual(counts["expired"], 1)
        self.assertEqual(counts["live"], 1)
        self.assertEqual(counts["finished"], 2)

    def test_invite_create_increments_candidate_quota(self):
        self.assertEqual(self.org.candidates_used, 0)
        expires = (timezone.now() + timedelta(days=7)).isoformat()
        with patch("apps.enterprise.emails.send_mail"):
            res = self.client.post(
                "/api/enterprise/invites/",
                {
                    "round": self.round.pk,
                    "candidate_email": "candidate@local.test",
                    "expires_at": expires,
                },
                format="json",
            )
        self.assertEqual(res.status_code, 201)
        self.org.refresh_from_db()
        self.assertEqual(self.org.candidates_used, 1)

    def test_bulk_invite_create_increments_candidate_quota(self):
        expires = (timezone.now() + timedelta(days=7)).isoformat()
        with patch("apps.enterprise.emails.send_mail"):
            res = self.client.post(
                "/api/enterprise/invites/bulk/",
                {
                    "round": self.round.pk,
                    "candidate_emails": ["one@acme.test", "two@acme.test"],
                    "expires_at": expires,
                },
                format="json",
            )
        self.assertEqual(res.status_code, 201)
        self.assertEqual(res.json()["created_count"], 2)
        self.org.refresh_from_db()
        self.assertEqual(self.org.candidates_used, 2)

    def test_second_round_for_same_email_does_not_consume_quota(self):
        expires = (timezone.now() + timedelta(days=7)).isoformat()
        with patch("apps.enterprise.emails.send_mail"):
            first = self.client.post(
                "/api/enterprise/invites/",
                {
                    "round": self.round.pk,
                    "candidate_email": "candidate@local.test",
                    "expires_at": expires,
                },
                format="json",
            )
            self.assertEqual(first.status_code, 201)
            self.org.refresh_from_db()
            self.assertEqual(self.org.candidates_used, 1)

            second = self.client.post(
                "/api/enterprise/invites/",
                {
                    "round": self.round.pk,
                    "candidate_email": "Candidate@local.test",
                    "expires_at": expires,
                },
                format="json",
            )
        self.assertEqual(second.status_code, 201)
        self.org.refresh_from_db()
        self.assertEqual(self.org.candidates_used, 1)
        self.assertEqual(
            OrgCandidateInvite.objects.filter(
                organization=self.org, candidate_email__iexact="candidate@local.test"
            ).count(),
            2,
        )

    def test_additional_round_allowed_when_quota_full_for_existing_email(self):
        self.org.candidate_quota = 1
        self.org.save(update_fields=["candidate_quota"])
        expires = (timezone.now() + timedelta(days=7)).isoformat()
        with patch("apps.enterprise.emails.send_mail"):
            first = self.client.post(
                "/api/enterprise/invites/",
                {
                    "round": self.round.pk,
                    "candidate_email": "only@acme.test",
                    "expires_at": expires,
                },
                format="json",
            )
            self.assertEqual(first.status_code, 201)
            self.org.refresh_from_db()
            self.assertEqual(self.org.candidates_used, 1)

            second_round = self.client.post(
                "/api/enterprise/invites/",
                {
                    "round": self.round.pk,
                    "candidate_email": "only@acme.test",
                    "expires_at": expires,
                },
                format="json",
            )
            blocked = self.client.post(
                "/api/enterprise/invites/",
                {
                    "round": self.round.pk,
                    "candidate_email": "new@acme.test",
                    "expires_at": expires,
                },
                format="json",
            )
        self.assertEqual(second_round.status_code, 201)
        self.assertEqual(blocked.status_code, 403)

    def test_question_bank_template_download(self):
        res = self.client.get("/api/enterprise/question-bank/template/")
        self.assertEqual(res.status_code, 200)
        self.assertEqual(
            res["Content-Type"],
            "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        )
        self.assertIn("evalulabs-question-bank-template.xlsx", res["Content-Disposition"])

    def test_invite_create_succeeds_when_email_times_out(self):
        expires = (timezone.now() + timedelta(days=7)).isoformat()
        with patch(
            "apps.enterprise.emails.send_mail",
            side_effect=TimeoutError("timed out"),
        ):
            res = self.client.post(
                "/api/enterprise/invites/",
                {
                    "round": self.round.pk,
                    "candidate_email": "candidate@local.test",
                    "expires_at": expires,
                },
                format="json",
            )
        self.assertEqual(res.status_code, 201)
        self.assertEqual(res.json()["candidate_email"], "candidate@local.test")
        self.assertTrue(
            OrgCandidateInvite.objects.filter(
                organization=self.org, candidate_email="candidate@local.test"
            ).exists()
        )


class TalentSearchTests(TestCase):
    JD = (
        "Backend Engineer\n\nRequirements:\n- 3+ years of experience building APIs with Python and Django\n"
        "- Strong PostgreSQL and Docker skills\n- Experience with AWS\n\nNice to have:\n- Kubernetes"
    )

    def setUp(self):
        from apps.careers.models import CandidateProfile

        self.recruiter = User.objects.create_user(username="rec", email="rec@acme.test", password="pw12345!")
        self.org = Organization.objects.create(
            name="Acme", contact_email="h@acme.test", contract_ends=timezone.now() + timedelta(days=30)
        )
        OrganizationMember.objects.create(organization=self.org, user=self.recruiter,
                                          role=OrganizationMember.Role.RECRUITER)
        self.client = APIClient()
        self.client.force_authenticate(self.recruiter)

        def profile(name, skills, hidden=False, **kw):
            user = User.objects.create_user(username=name, email=f"{name}@mail.test", password="pw12345!")
            p = CandidateProfile.objects.create(user=user, full_name=name.title(), skills=skills, **kw)
            if hidden:  # staff hid this profile in admin
                p.open_to_recruiters = False
                p.save()
            return p

        self.strong = profile("asha", ["Python", "Django", "PostgreSQL", "Docker", "AWS"], headline="Backend Engineer",
                              total_experience_years=4,
                              experience=[{"title": "Backend Engineer", "company": "Shop", "start": "Jan 2021",
                                           "end": "Present", "description": "Django APIs on AWS"}])
        self.partial = profile("ravi", ["Python", "Flask"], headline="Python Developer")
        self.unrelated = profile("meera", ["Figma", "Illustrator"], headline="Designer")
        self.hidden = profile("kabir", ["Python", "Django", "PostgreSQL", "Docker", "AWS"], hidden=True)

    def _search(self, **data):
        return self.client.post("/api/enterprise/talent-search/", {"description": self.JD, **data}, format="json")

    def test_ranks_opted_in_candidates_by_fit(self):
        res = self._search(title="Backend Engineer")
        self.assertEqual(res.status_code, 200, res.data)
        names = [r["name"] for r in res.data["results"]]
        self.assertEqual(names[0], "Asha")
        self.assertIn("Ravi", names)
        self.assertNotIn("Meera", names)   # no overlap with the JD's skills
        self.assertNotIn("Kabir", names)   # hidden by staff
        self.assertEqual(res.data["pool_size"], 3)
        top = res.data["results"][0]
        self.assertGreater(top["score"], res.data["results"][1]["score"])
        self.assertIn("Django", top["matched_skills"])
        self.assertEqual(top["contact"]["email"], "asha@mail.test")
        self.assertEqual(top["current_role"], "Backend Engineer at Shop")

    def test_new_profiles_are_searchable_by_default(self):
        from apps.careers.models import CandidateProfile

        user = User.objects.create_user(username="dev", email="dev@mail.test", password="pw12345!")
        CandidateProfile.objects.create(user=user, full_name="Dev", skills=["Python", "Django", "AWS"])
        self.assertIn("Dev", [r["name"] for r in self._search().data["results"]])

    def test_staff_hiding_a_profile_removes_it(self):
        self.strong.open_to_recruiters = False
        self.strong.save()
        names = [r["name"] for r in self._search().data["results"]]
        self.assertNotIn("Asha", names)

    def test_non_member_gets_404_and_lapsed_org_403(self):
        outsider = User.objects.create_user(username="x", email="x@x.test", password="pw12345!")
        c = APIClient()
        c.force_authenticate(outsider)
        self.assertEqual(c.post("/api/enterprise/talent-search/", {"description": self.JD}, format="json")
                         .status_code, 404)
        self.assertEqual(c.get("/api/enterprise/talent-search/").status_code, 404)
        self.org.contract_ends = timezone.now() - timedelta(days=1)
        self.org.save()
        self.assertEqual(self._search().status_code, 403)
        self.assertEqual(self.client.get("/api/enterprise/talent-search/").status_code, 403)

    def test_suggestions_rank_visible_profiles_without_assigning_a_fit_score(self):
        from apps.careers.models import CandidateProfile

        CandidateProfile.objects.create(user=self.recruiter, full_name="Recruiter", skills=["Python"])
        response = self.client.get("/api/enterprise/talent-search/")
        self.assertEqual(response.status_code, 200, response.data)
        results = response.data["results"]
        self.assertEqual(results[0]["id"], self.strong.id)
        self.assertEqual({row["id"] for row in results}, {self.strong.id, self.partial.id, self.unrelated.id})
        self.assertNotIn("score", results[0])
        self.assertIn("Django", results[0]["skills"])

    def test_rejects_short_or_skill_less_descriptions(self):
        self.assertEqual(self._search(description="python").status_code, 400)
        res = self._search(description="We are a friendly team that values kindness and growth. " * 3)
        self.assertEqual(res.status_code, 400)


@override_settings(CHANNEL_LAYERS={"default": {"BACKEND": "channels.layers.InMemoryChannelLayer"}})
class LiveCameraSignalingTests(TransactionTestCase):
    """The viewer's one-off viewer-join is lost if the candidate's socket isn't
    connected yet, so the publisher announces itself on connect."""

    def setUp(self):
        self.recruiter = User.objects.create_user(username="watcher", email="watcher@acme.test", password="pw12345!")
        self.candidate = User.objects.create_user(username="cand", email="cand@acme.test", password="pw12345!")
        org = Organization.objects.create(
            name="Acme Live", contact_email="live@acme.test", candidate_quota=5,
            contract_ends=timezone.now() + timedelta(days=30), live_camera_enabled=True,
        )
        OrganizationMember.objects.create(organization=org, user=self.recruiter, role=OrganizationMember.Role.RECRUITER)
        company = Company.objects.create(name="Acme Live", kind=Company.Kind.ENTERPRISE, organization=org)
        rnd = Round.objects.create(role=Role.objects.create(company=company, title="SWE"), title="Screen")
        self.session = InterviewSession.objects.create(
            user=self.candidate, round=rnd, status=InterviewSession.Status.IN_PROGRESS,
        )
        OrgCandidateInvite.objects.create(
            organization=org, round=rnd, candidate_email="cand@acme.test",
            expires_at=timezone.now() + timedelta(days=7), session=self.session,
            status=OrgCandidateInvite.Status.STARTED,
        )

    def _socket(self, user, role):
        from channels.testing import WebsocketCommunicator

        from .consumers import LiveCameraConsumer

        comm = WebsocketCommunicator(
            LiveCameraConsumer.as_asgi(),
            f"/ws/enterprise/live/{self.session.id}/?role={role}",
            subprotocols=["evalulabs.live", "jwt.x"],
        )
        comm.scope["url_route"] = {"kwargs": {"session_id": str(self.session.id)}}
        comm.scope["user"] = user
        return comm

    def test_publisher_ready_reaches_a_viewer_who_joined_first(self):
        async def run():
            viewer = self._socket(self.recruiter, "view")
            connected, _ = await viewer.connect()
            self.assertTrue(connected)
            await viewer.send_json_to({"type": "viewer-join"})  # nobody to hear it yet

            publisher = self._socket(self.candidate, "publish")
            connected, _ = await publisher.connect()
            self.assertTrue(connected)
            self.assertTrue(await publisher.receive_nothing())
            await publisher.send_json_to({"type": "publisher-ready"})
            self.assertEqual(await viewer.receive_json_from(), {"type": "publisher-ready"})

            # The viewer asks again, and this time the candidate gets it.
            await viewer.send_json_to({"type": "viewer-join"})
            self.assertEqual(await publisher.receive_json_from(), {"type": "viewer-join"})
            await viewer.disconnect()
            await publisher.disconnect()

        async_to_sync(run)()

    def test_viewer_cannot_send_publisher_ready(self):
        async def run():
            publisher = self._socket(self.candidate, "publish")
            await publisher.connect()
            viewer = self._socket(self.recruiter, "view")
            await viewer.connect()
            await viewer.send_json_to({"type": "publisher-ready"})
            self.assertTrue(await publisher.receive_nothing())
            await viewer.disconnect()
            await publisher.disconnect()

        async_to_sync(run)()


class UnbegunInviteStatusTests(TestCase):
    """An opened-but-not-begun interview still reads as not started to the recruiter."""

    setUp = OrgDashboardActivityTests.setUp
    _invite = OrgDashboardActivityTests._invite

    def test_unbegun_session_counts_as_pending_then_expired(self):
        from .dashboard import invite_dashboard_counts

        candidate = User.objects.create_user(username="cand", email="cand@acme.test")
        session = InterviewSession.objects.create(user=candidate, round=self.round, awaiting_begin=True)
        self.assertIsNone(session.deadline_at)
        invite = self._invite("cand@acme.test", status=OrgCandidateInvite.Status.STARTED, session=session)
        self.assertEqual(invite_dashboard_counts(self.org)["pending"], 1)
        listed = self.client.get("/api/enterprise/invites/").json()["results"]
        self.assertEqual(listed[0]["candidate_status"], "pending")

        OrgCandidateInvite.objects.filter(pk=invite.pk).update(expires_at=timezone.now() - timedelta(minutes=1))
        session.status = InterviewSession.Status.ABANDONED
        session.save(update_fields=["status"])
        cache.clear()
        self.assertEqual(invite_dashboard_counts(self.org)["expired"], 1)
        listed = self.client.get("/api/enterprise/invites/").json()["results"]
        self.assertEqual(listed[0]["candidate_status"], "expired")


class TopicInsightsTests(TestCase):
    """Recruiters see, per round, the topics finished candidates score lowest on."""

    def setUp(self):
        self.user = User.objects.create_user(username="ti-rec", email="ti-rec@acme.test", password="pw12345!")
        self.org = Organization.objects.create(
            name="Acme", contact_email="hiring@acme.test", candidate_quota=20,
            contract_ends=timezone.now() + timedelta(days=90),
        )
        OrganizationMember.objects.create(organization=self.org, user=self.user, role=OrganizationMember.Role.ADMIN)
        company = Company.objects.create(name="Acme", kind=Company.Kind.ENTERPRISE, organization=self.org)
        self.round = Round.objects.create(role=Role.objects.create(company=company, title="Backend Engineer"), title="Screen")
        self.client = APIClient()
        self.client.force_authenticate(self.user)

    def _graded(self, email, rows, organization=None, status=InterviewSession.Status.COMPLETED):
        candidate = User.objects.create_user(username=email, email=email, password="pw12345!")
        session = InterviewSession.objects.create(user=candidate, round=self.round, status=status, insights={"questions": rows})
        OrgCandidateInvite.objects.create(
            organization=organization or self.org, round=self.round, candidate_email=email,
            expires_at=timezone.now() + timedelta(days=7), session=session,
        )

    @staticmethod
    def _row(score, tags, status="answered"):
        return {"index": 0, "question": "Q", "type": "other", "status": status, "score": score, "tags": tags}

    def test_provisional_grades_are_left_out(self):
        for email in ("a@x.test", "b@x.test", "c@x.test"):
            self._graded(email, [self._row(2, ["Database Indexing"])])
        InterviewSession.objects.filter(org_invite__candidate_email="c@x.test").update(scoring_provisional=True)
        rounds = self.client.get("/api/enterprise/topic-insights/").json()["rounds"]
        self.assertEqual(rounds[0]["candidates"], 2)

    def test_topics_listed_once_two_candidates_are_graded(self):
        self._graded("a@x.test", [self._row(2, ["Database Indexing"]), self._row(8, ["Database Indexing"]), self._row(9, ["Hash Maps"])])
        self._graded("b@x.test", [self._row(3, ["database indexing"]), self._row(0, ["Rate Limiting"], status="skipped"),
                                  self._row(None, ["Hash Maps"], status="not_reached")])
        self._graded("c@x.test", [self._row(1, ["Rate Limiting"])], status=InterviewSession.Status.SCORING)
        other = Organization.objects.create(name="Other", contact_email="o@x.test", contract_ends=timezone.now() + timedelta(days=9))
        self._graded("d@x.test", [self._row(9, ["Rate Limiting"])], organization=other)

        rounds = self.client.get("/api/enterprise/topic-insights/").json()["rounds"]
        self.assertEqual(len(rounds), 1)
        self.assertEqual((rounds[0]["role"], rounds[0]["round"], rounds[0]["candidates"]), ("Backend Engineer", "Screen", 2))
        # Candidate A averages 5.0 on indexing, B scores 3; Hash Maps and Rate
        # Limiting each have only one graded candidate here.
        self.assertEqual(rounds[0]["topics"], [{"name": "Database Indexing", "average": 4.0, "candidates": 2, "weak": 1}])

    def test_non_members_get_404(self):
        outsider = User.objects.create_user(username="out", email="out@x.test", password="pw12345!")
        self.client.force_authenticate(outsider)
        self.assertEqual(self.client.get("/api/enterprise/topic-insights/").status_code, 404)

