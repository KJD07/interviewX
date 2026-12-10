from datetime import timedelta
from unittest.mock import patch
from uuid import uuid4

from django.contrib.auth.models import Group, Permission
from django.core.cache import cache
from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import TestCase, override_settings
from django.utils import timezone
from rest_framework.test import APIClient

from apps.careers.models import CandidateProfile, JobApplication
from apps.companies.models import Company, Role, Round
from apps.enterprise.models import OrgCandidateInvite, Organization
from apps.interviews.models import InterviewSession
from apps.subscriptions.models import PaymentOrder

from .models import User, UserActivity


class AdminInsightsTests(TestCase):
    overview = "/api/admin/insights/overview/"
    users = "/api/admin/insights/users/"
    ingest = "/api/analytics/activity/"

    def setUp(self):
        cache.clear()
        self.client = APIClient()
        self.staff = User.objects.create_superuser("root", "root@example.com", "Strong-demo-password!")
        self.member = User.objects.create_user(
            "candidate", "candidate@example.com", "Strong-demo-password!",
            first_name="Priya", last_name="Singh", signup_source="linkedin",
            is_email_verified=True, subscription_plan="pro",
        )
        self.client.force_authenticate(self.staff)

    def test_permissions_are_separate_from_product_analytics(self):
        self.member.can_view_analytics = True
        self.client.force_authenticate(self.member)
        self.assertEqual(self.client.get(self.overview).status_code, 403)
        staff = User.objects.create_user("analyst", is_staff=True)
        staff.user_permissions.add(Permission.objects.get(codename="view_user"))
        self.client.force_authenticate(staff)
        self.assertEqual(self.client.get(self.users).status_code, 403)
        staff.user_permissions.add(Permission.objects.get(codename="view_useractivity"))
        self.client.force_authenticate(User.objects.get(pk=staff.pk))
        self.assertEqual(self.client.get(self.users).status_code, 200)
        self.assertEqual(self.client.patch(f"/api/admin/accounts/user/{self.member.pk}/", {"first_name": "New"}, format="json").status_code, 403)

    def test_activity_is_authenticated_idempotent_and_allowlisted(self):
        key = str(uuid4())
        event = {"id": key, "kind": "page_view", "name": "jobs", "user": self.staff.pk}
        self.client.force_authenticate(None)
        self.assertEqual(self.client.post(self.ingest, event, format="json").status_code, 401)
        self.client.force_authenticate(self.member)
        for _ in range(2):
            self.assertEqual(self.client.post(self.ingest, event, format="json").status_code, 204)
        self.assertEqual(UserActivity.objects.get().user, self.member)
        event.update(id=str(uuid4()), name="/enterprise/invite/secret")
        self.assertEqual(self.client.post(self.ingest, event, format="json").status_code, 400)
        self.assertEqual(UserActivity.objects.count(), 1)

    def test_repeated_navigation_writes_once_per_section_per_day(self):
        self.client.force_authenticate(self.member)
        now = timezone.now()

        def record(kind, name):
            response = self.client.post(self.ingest, {"id": str(uuid4()), "kind": kind, "name": name}, format="json")
            self.assertEqual(response.status_code, 204)

        with patch("apps.accounts.activity.timezone.now", return_value=now):
            record("page_view", "jobs")
            record("page_view", "jobs")
            record("page_view", "profile")
            record("feature", "checkout_started")
            record("feature", "checkout_started")
        with patch("apps.accounts.activity.timezone.now", return_value=now + timedelta(days=1)):
            record("page_view", "jobs")

        self.assertEqual(UserActivity.objects.filter(kind="page_view", name="jobs").count(), 2)
        self.assertEqual(UserActivity.objects.filter(kind="page_view", name="profile").count(), 1)
        self.assertEqual(UserActivity.objects.filter(kind="feature").count(), 2)

    def test_activity_metrics_merge_sources_and_keep_prior_period(self):
        earlier = timezone.now() - timedelta(days=9)
        UserActivity.objects.create(user=self.member, kind="login", name="login", occurred_at=earlier)
        UserActivity.objects.create(user=self.member, kind="page_view", name="jobs")
        UserActivity.objects.create(user=self.member, kind="feature", name="checkout_started")
        JobApplication.objects.create(user=self.member, title="Engineer", company="Example")
        purchase = PaymentOrder.objects.create(
            user=self.member, payu_txnid="paid-example", plan="pro", amount=19900,
            status=PaymentOrder.Status.PAID, paid_at=timezone.now(),
        )
        PaymentOrder.objects.create(user=self.member, payu_txnid="failed-example", amount=49900, status=PaymentOrder.Status.FAILED)
        company = Company.objects.create(name="Example")
        role = Role.objects.create(company=company, title="Engineer")
        interview_round = Round.objects.create(role=role, title="Technical")
        session = InterviewSession.objects.create(
            user=self.member, round=interview_round, status=InterviewSession.Status.COMPLETED,
            ended_at=timezone.now(),
        )
        organization = Organization.objects.create(name="Example hiring", contact_email="hiring@example.com", contract_ends=timezone.now() + timedelta(days=1))
        OrgCandidateInvite.objects.create(
            organization=organization, round=interview_round, candidate_email=self.member.email,
            session=session, expires_at=timezone.now() + timedelta(days=1),
        )
        response = self.client.get(self.overview, {"days": 7})
        self.assertEqual(response.status_code, 200, response.content)
        data = response.json()
        self.assertEqual((data["signups"], data["active"], data["previous_active"], data["returning"]), (1, 1, 1, 1))
        self.assertEqual(data["daily"][-1]["active"], 1)
        self.assertEqual(data["cohort"], {"joined": 1, "started": 1, "completed": 1, "purchased": 1, "both": 1})
        self.assertEqual(data["consumer_revenue"], purchase.amount)
        self.assertEqual(data["checkout"], {"created": 2, "paid": 1, "failed": 1})
        self.assertEqual(data["practice"], {"started": 0, "completed": 0})
        self.assertEqual(data["enterprise"]["completed"], 1)
        self.assertEqual(self.client.get(self.overview, {"days": -7}).status_code, 400)

    def test_directory_search_by_name_and_id_with_filters(self):
        for query in ("Priya Singh", "candidate@example.com", f"#{self.member.pk}"):
            response = self.client.get(self.users, {"q": query, "plan": "pro", "source": "LinkedIn", "sort": "recent"})
            self.assertEqual(response.status_code, 200, response.content)
            self.assertEqual([item["id"] for item in response.json()["results"]], [self.member.pk])

    def test_traction_timeline_rolls_up_usage_before_pagination(self):
        moment = timezone.now() - timedelta(minutes=5)
        UserActivity.objects.create(user=self.member, kind="page_view", name="jobs", occurred_at=moment)
        UserActivity.objects.create(user=self.member, kind="login", name="login", occurred_at=moment)
        for day in range(12):
            for _ in range(2):
                UserActivity.objects.create(user=self.member, kind="feature", name="enterprise_invite_sent",
                                            occurred_at=moment - timedelta(days=day))
        JobApplication.objects.create(user=self.member, title="Engineer", company="Example")
        path = f"{self.users}{self.member.pk}/"
        first = self.client.get(path).json()
        self.assertEqual(len(first["events"]), 10)
        token = first["next_cursor"]
        second = self.client.get(path, {"cursor": token}).json()
        self.assertIsNone(second["next_cursor"])
        events = first["events"] + second["events"]
        self.assertEqual(len({item["id"] for item in events}), 14)
        sent = [e for e in events if e["title"] == "Invitation batches sent"]
        self.assertEqual(len(sent), 12)
        self.assertTrue(all(e["detail"] == "2 that day" for e in sent))
        self.assertEqual({e["title"] for e in events}, {
            "Invitation batches sent", "Applications tracked", "Account created",
        })
        self.assertEqual(self.client.get(path, {"cursor": token, "category": "account"}).status_code, 400)

    def test_record_editor_has_defaults_supports_partial_saves_and_logs_changes(self):
        group = Group.objects.create(name="Career support")
        self.member.groups.add(group)
        self.member.signup_attribution = {"first_touch": {"utm_campaign": "launch"}}
        self.member.save(update_fields=["signup_attribution"])
        path = f"/api/admin/accounts/user/{self.member.pk}/"
        schema = self.client.get("/api/admin/schema/")
        self.assertEqual(schema.status_code, 200, schema.content)
        groups = schema.json()["groups"]
        account_model = next(model for group in groups for model in group["models"] if model["app_label"] == "accounts")
        self.assertIn("bonus_interviews", [field["name"] for field in account_model["fields"]])
        self.assertTrue(next(field for field in account_model["add_fields"] if field["name"] == "password")["required"])
        record = self.client.get(path).json()["object"]
        self.assertNotIn("password", record)
        self.assertEqual(record["groups"], [group.pk])
        response = self.client.patch(path, {"bonus_interviews": 8}, format="json")
        self.assertEqual(response.status_code, 200, response.content)
        self.member.refresh_from_db()
        self.assertEqual(self.member.bonus_interviews, 8)
        self.assertEqual(self.member.subscription_plan, "pro")
        self.assertEqual(self.member.signup_attribution["first_touch"]["utm_campaign"], "launch")
        self.assertEqual(list(self.member.groups.all()), [group])
        history = self.client.get(path + "history/").json()["entries"]
        self.assertEqual(len(history), 1)
        self.assertIn("bonus interviews", history[0]["change_message"].lower())
        self.assertEqual(self.client.patch(path, {"password": "123"}, format="json").status_code, 400)
        expiration = timezone.now() + timedelta(days=30)
        self.assertEqual(self.client.patch(path, {"subscription_end_date": expiration.isoformat()}, format="json").status_code, 200)
        self.assertEqual(self.client.patch(path, {"subscription_end_date": "bad-date"}, format="json").status_code, 400)
        self.member.refresh_from_db()
        self.assertEqual(self.member.subscription_end_date, expiration)
        relation = self.client.get("/api/admin/accounts/user/relations/groups/", {"q": "Career support"})
        self.assertEqual(relation.json()["results"], [{"value": group.pk, "label": group.name}])

    def test_creating_user_keeps_account_enabled_and_hashes_password(self):
        path = "/api/admin/accounts/user/"
        response = self.client.post(path, {"username": "added", "password": "Very-strong-example-442!"}, format="json")
        self.assertEqual(response.status_code, 201, response.content)
        account = User.objects.get(username="added")
        self.assertTrue(account.is_active)
        self.assertTrue(account.check_password("Very-strong-example-442!"))
        self.assertNotIn("password", response.json()["object"])
        self.assertEqual(self.client.get(f"{path}{account.pk}/history/").json()["entries"][0]["action"], "Added")

    @override_settings(STORAGES={
        "default": {"BACKEND": "django.core.files.storage.InMemoryStorage"},
        "staticfiles": {"BACKEND": "django.contrib.staticfiles.storage.StaticFilesStorage"},
    })
    def test_related_record_accepts_file_uploads_without_overwriting_other_data(self):
        profile = CandidateProfile.objects.create(
            user=self.member, skills=["Python"], resume_text="Stored resume text",
        )
        path = f"/api/admin/careers/candidateprofile/{profile.pk}/"
        response = self.client.patch(path, {
            "record_data": '{"headline": "Backend engineer"}',
            "resume_file": SimpleUploadedFile("resume.pdf", b"Test upload", content_type="application/pdf"),
        }, format="multipart")
        self.assertEqual(response.status_code, 200, response.content)
        profile.refresh_from_db()
        self.assertEqual(profile.headline, "Backend engineer")
        self.assertEqual(profile.skills, ["Python"])
        self.assertEqual(profile.resume_text, "Stored resume text")
        self.assertTrue(profile.resume_file.name.endswith("/resume.pdf"))

    def test_non_superuser_cannot_modify_privileged_accounts_or_escalate(self):
        operator = User.objects.create_user("support", is_staff=True)
        operator.user_permissions.add(Permission.objects.get(codename="change_user"))
        self.client.force_authenticate(operator)
        self.assertEqual(self.client.patch(f"/api/admin/accounts/user/{self.staff.pk}/", {"first_name": "New"}, format="json").status_code, 403)
        self.assertEqual(self.client.patch(f"/api/admin/accounts/user/{self.member.pk}/", {"is_staff": True}, format="json").status_code, 403)
        self.assertFalse(User.objects.get(pk=self.member.pk).is_staff)
