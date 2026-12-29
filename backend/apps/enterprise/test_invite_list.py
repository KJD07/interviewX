"""The Interviews table's stage, decision, search and sort run in the database
(invite_list.py). They used to run in the browser over the whole list, so these
tests replay the browser's rules on the full serialized rows and expect the
same rows in the same order."""

from datetime import timedelta
from itertools import product
from unittest.mock import patch

from django.contrib.auth import get_user_model
from django.test import TestCase
from django.utils import timezone
from django.utils.dateparse import parse_datetime
from rest_framework.test import APIClient

from apps.companies.models import Company, Role, Round
from apps.interviews.models import InterviewSession

from .dashboard import invite_dashboard_counts
from .models import OrgCandidateInvite, Organization, OrganizationMember

URL = "/api/enterprise/invites/"
STAGES = ("all", "pending", "live", "finished", "expired")
DECISIONS = ("all", "selected", "rejected", "undecided")
SORT_KEYS = ("recent", "candidate", "role", "status", "score", "duration", "decision", "expires")

# In the order the browser's localeCompare puts them.
EMAILS = [
    "a_c@acme.test", "a-c@acme.test", "a.b@acme.test", "a+x@acme.test", "ab@acme.test", "adam@acme.test",
    "Adam@acme.test", "bob10@acme.test", "bob9@acme.test", "eva@acme.test", "Zoe@acme.test",
]
ROUNDS = [
    ("backend engineer", "System Design"), ("Backend Engineer", "System Design"), ("Backend", "System Design"),
    ("Backend", "Technical Screen"), ("C Developer", "Technical Screen"), ("C++ Developer", "Technical Screen"),
    ("Data-Ops", "100%_live coding"), ("Élève Designer", "System Design"),
]


def browser_view(rows, stage="all", decision="all", query="", key="recent", direction="desc"):
    """What EnterprisePage.tsx showed for these filters. `rows` is newest first."""
    def matches(row):
        if stage != "all" and row["candidate_status"] != stage:
            return False
        if decision == "undecided":
            if row["session_status"] != "completed" or row["decision"]:
                return False
        elif decision != "all" and row["decision"] != decision:
            return False
        text = f"{row['candidate_email']} {row['role_title']} {row['round_title']} {row['candidate_status']}"
        return query.strip().lower() in text.lower()

    rows = [row for row in rows if matches(row)]
    descending = direction == "desc"
    if key in ("score", "duration"):
        def value(row):
            return (row["scores"] or {}).get("overall") if key == "score" else row["duration_seconds"]

        def order(row):
            provisional = key == "score" and row["scoring_provisional"]
            return provisional, -value(row) if descending else value(row)

        return sorted((r for r in rows if value(r) is not None), key=order) + [r for r in rows if value(r) is None]
    keys = {
        "recent": lambda row: (parse_datetime(row["created_at"]), row["id"]),
        "candidate": lambda row: EMAILS.index(row["candidate_email"]),
        "role": lambda row: ROUNDS.index((row["role_title"], row["round_title"])),
        "status": lambda row: ("live", "pending", "finished", "expired").index(row["candidate_status"]),
        "decision": lambda row: ("selected", "", "rejected").index(row["decision"]),
        "expires": lambda row: parse_datetime(row["expires_at"]),
    }
    # reverse=True keeps ties in their original (newest first) order, as the browser did.
    return sorted(rows, key=keys[key], reverse=descending)


class InviteListMatchesBrowserTests(TestCase):
    maxDiff = None

    @classmethod
    def setUpTestData(cls):
        cls.user = get_user_model().objects.create_user(username="rec", email="rec@acme.test", password="pw12345!")
        now = timezone.now()
        cls.org = Organization.objects.create(
            name="Acme", contact_email="hr@acme.test", candidate_quota=500, contract_ends=now + timedelta(days=90),
        )
        OrganizationMember.objects.create(organization=cls.org, user=cls.user, role=OrganizationMember.Role.ADMIN)
        company = Company.objects.create(name="Acme", kind=Company.Kind.ENTERPRISE, organization=cls.org)
        cls.rounds = [
            Round.objects.create(role=Role.objects.get_or_create(company=company, title=role)[0], title=title)
            for role, title in ROUNDS
        ]
        S = InterviewSession.Status
        sessions = [
            None,
            {"status": S.IN_PROGRESS},
            {"status": S.IN_PROGRESS, "awaiting_begin": True},
            {"status": S.ABANDONED, "ended": 60},
            {"status": S.SCORING, "ended": 1800.9},
            {"status": S.SCORING, "ended": 1800, "scoring_error": "grading failed"},
            {"status": S.COMPLETED, "ended": 2535.4, "scores": {"overall": 7.5, "technical": 9}},
            {"status": S.COMPLETED, "ended": 2535.1, "scores": {"overall": 7.5}},
            {"status": S.COMPLETED, "ended": 900, "scores": {"overall": 10}},
            {"status": S.COMPLETED, "ended": -5, "scores": {"overall": 0}},
            {"status": S.COMPLETED, "ended": 1200, "scores": {"overall": 9}, "scoring_provisional": True},
            {"status": S.COMPLETED, "ended": 1200, "scores": {"overall": 3}, "scoring_provisional": True},
            {"status": S.COMPLETED, "scores": {}},
        ]
        # Every invite status with every kind of session, open and past its expiry.
        for i, (invite_status, session, expired) in enumerate(product(
            OrgCandidateInvite.Status.values, sessions, (False, True),
        )):
            linked = None
            if session is not None:
                fields = dict(session)
                ended = fields.pop("ended", None)
                linked = InterviewSession.objects.create(user=cls.user, round=cls.rounds[i % len(ROUNDS)], **fields)
                start = now - timedelta(hours=2)
                InterviewSession.objects.filter(pk=linked.pk).update(
                    started_at=start, ended_at=None if ended is None else start + timedelta(seconds=ended),
                )
            invite = OrgCandidateInvite.objects.create(
                organization=cls.org, round=cls.rounds[i % len(ROUNDS)], candidate_email=EMAILS[i % len(EMAILS)],
                status=invite_status, session=linked, decision=("", "selected", "rejected")[i % 3],
                expires_at=now + timedelta(days=(-1 if expired else 1) * (1 + i % 4)),
            )
            # Some share a creation time, as a bulk invite's rows can.
            OrgCandidateInvite.objects.filter(pk=invite.pk).update(created_at=now - timedelta(minutes=(i * 37 % 100) // 3))

        other = Organization.objects.create(
            name="Other", contact_email="o@other.test", candidate_quota=5, contract_ends=now + timedelta(days=9),
        )
        OrgCandidateInvite.objects.create(
            organization=other, round=cls.rounds[0], candidate_email="ab@acme.test", decision="selected",
            expires_at=now + timedelta(days=3),
        )

    def setUp(self):
        # Hundreds of combinations would trip the per-user rate limit.
        throttle = patch("rest_framework.throttling.SimpleRateThrottle.allow_request", return_value=True)
        throttle.start()
        self.addCleanup(throttle.stop)
        self.client = APIClient()
        self.client.force_authenticate(self.user)
        ids = ",".join(str(pk) for pk in OrgCandidateInvite.objects.filter(organization=self.org).values_list("pk", flat=True))
        rows = self.client.get(URL, {"ids": ids}).json()  # the full rows the browser used to work from
        self.rows = sorted(rows, key=lambda row: (parse_datetime(row["created_at"]), row["id"]), reverse=True)

    def pages(self, page_size=100, **params):
        """Every row over all the pages, checking that `count` agrees."""
        first = self.client.get(URL, {**params, "page_size": page_size}).json()
        found = first["results"]
        for page in range(2, -(-first["count"] // page_size) + 1):
            found += self.client.get(URL, {**params, "page_size": page_size, "page": page}).json()["results"]
        self.assertEqual(len(found), first["count"])
        return found

    def assertSameRows(self, found, expected):
        self.assertEqual([row["id"] for row in found], [row["id"] for row in expected])

    def test_fixture_covers_every_stage_and_agrees_with_the_dashboard(self):
        stages = [row["candidate_status"] for row in self.rows]
        counts = {stage: stages.count(stage) for stage in STAGES[1:]}
        self.assertTrue(all(counts.values()), counts)
        self.assertEqual(counts, invite_dashboard_counts(self.org))

    def test_every_filter_and_sort_combination_matches(self):
        for stage, decision, key, direction in product(STAGES, DECISIONS, SORT_KEYS, ("asc", "desc")):
            with self.subTest(stage=stage, decision=decision, sort=f"{key}-{direction}"):
                self.assertSameRows(
                    self.pages(stage=stage, decision=decision, sort=f"{key}-{direction}"),
                    browser_view(self.rows, stage, decision, "", key, direction),
                )

    def test_search_matches(self):
        for query in ("ADAM", " bob ", "engineer system", "acme.test backend", "live", "pend", "%", "_", "100%_",
                      "élève", "c++", "design expired", "screen finished", "nobody"):
            for stage, decision, sort in (("all", "all", ("recent", "desc")), ("finished", "undecided", ("score", "desc"))):
                with self.subTest(query=query, stage=stage):
                    self.assertSameRows(
                        self.pages(q=query, stage=stage, decision=decision, sort="-".join(sort)),
                        browser_view(self.rows, stage, decision, query, *sort),
                    )

    def test_pages_add_up_to_the_whole_list(self):
        for key, direction in product(SORT_KEYS, ("asc", "desc")):
            with self.subTest(sort=f"{key}-{direction}"):
                self.assertSameRows(
                    self.pages(page_size=25, sort=f"{key}-{direction}"),
                    browser_view(self.rows, key=key, direction=direction),
                )

    def test_defaults_and_unusable_values(self):
        first = self.client.get(URL).json()
        self.assertEqual((first["page"], first["page_size"], first["count"]), (1, 25, len(self.rows)))
        self.assertSameRows(first["results"], self.rows[:25])
        self.assertNotIn("insights", first["results"][0])
        odd = self.client.get(URL, {"stage": "x", "decision": "x", "sort": "x", "page": "x", "page_size": "x"}).json()
        self.assertEqual(odd, first)
        self.assertEqual(self.client.get(URL, {"page_size": 9999}).json()["page_size"], 100)
        last = self.client.get(URL, {"page": 9999}).json()
        self.assertEqual(last["page"], -(-len(self.rows) // 25))

    def test_totals_cover_the_organization_whatever_the_filters(self):
        res = self.client.get(URL, {"q": "nobody"}).json()
        self.assertEqual((res["results"], res["count"], res["total"]), ([], 0, len(self.rows)))
        expected = {}
        for row in self.rows:
            if row["decision"] == "selected" and row["session_status"] == "completed":
                expected[str(row["round"])] = expected.get(str(row["round"]), 0) + 1
        self.assertTrue(expected)
        self.assertEqual(res["shortlist_counts"], expected)

    def test_query_count_does_not_grow_with_the_page(self):
        with self.assertNumQueries(6):
            self.client.get(URL, {"page_size": 5})
        with self.assertNumQueries(6):
            self.client.get(URL, {"page_size": 100})
