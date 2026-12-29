import json
import shutil
import tempfile
from datetime import timedelta
from unittest.mock import patch

from django.contrib.auth import get_user_model
from django.core.cache import cache
from django.core.files.base import ContentFile
from django.core.files.storage import default_storage
from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import TestCase, override_settings
from django.utils import timezone
from rest_framework.test import APIClient

from apps.careers.models import CandidateProfile, Job, JobApplication
from apps.careers import feeds
from apps.companies.models import Company, Role, Round

from . import openings
from .models import JobOpening, JobOpeningApplication, Organization, OrganizationMember, OrgCandidateInvite

User = get_user_model()
MEDIA = tempfile.mkdtemp()
RESUME = ("Priya Nair\npriya@cand.test | +91 99999 00000\nBackend engineer with 5 years of experience building Python and Django services, "
          "PostgreSQL, Redis, REST APIs, Docker and AWS. Led a payments team.\nExperience\nSkills\nPython, Django")


@override_settings(MEDIA_ROOT=MEDIA, FRONTEND_URL="http://localhost:3000")
class JobOpeningTests(TestCase):
    @classmethod
    def tearDownClass(cls):
        super().tearDownClass()
        shutil.rmtree(MEDIA, ignore_errors=True)

    def setUp(self):
        cache.clear()
        self.recruiter = User.objects.create_user(username="rec", email="rec@acme.test", password="pw12345!")
        self.org = Organization.objects.create(
            name="Acme Hiring", contact_email="hiring@acme.test", candidate_quota=5,
            contract_ends=timezone.now() + timedelta(days=90))
        OrganizationMember.objects.create(organization=self.org, user=self.recruiter)
        company = Company.objects.create(name="Acme", kind=Company.Kind.ENTERPRISE, organization=self.org)
        self.round = Round.objects.create(role=Role.objects.create(company=company, title="Backend"), title="Screen")
        self.rec = APIClient()
        self.rec.force_authenticate(self.recruiter)

        self.candidate = User.objects.create_user(
            username="priya", email="priya@cand.test", password="pw12345!", is_email_verified=True)
        profile = CandidateProfile.objects.create(
            user=self.candidate, full_name="Priya Nair", headline="Backend engineer", phone="+91 99999 00000",
            email="priya.personal@cand.test", location="Bengaluru", skills=["Python", "Django"],
            total_experience_years=5, resume_text=RESUME, resume_filename="priya.txt")
        profile.resume_file.save("priya.txt", ContentFile(RESUME.encode()), save=True)
        self.cand = APIClient()
        self.cand.force_authenticate(self.candidate)

    def _opening(self, **extra):
        body = {"title": "Backend Engineer", "location": "Bengaluru", "work_mode": "hybrid",
                "description": "We need a Python Django engineer with PostgreSQL and AWS. 3+ years.",
                "skills": ["Python", "Django"], "exp_min": 3, "exp_max": 6,
                "questions": [
                    {"id": "notice", "type": "number", "label": "Notice period (days)", "required": True},
                    {"id": "blr", "type": "yes_no", "label": "Can you work from Bengaluru?", "required": True},
                    {"id": "mode", "type": "choice", "label": "Preferred shift", "options": ["Day", "Night"]},
                    {"id": "why", "type": "long", "label": "Why us?"},
                ], **extra}
        res = self.rec.post("/api/enterprise/openings/", body, format="json")
        self.assertEqual(res.status_code, 201, res.content)
        return JobOpening.objects.get(pk=res.json()["id"])

    def _live(self, **extra):
        opening = self._opening(**extra)
        self.assertEqual(self.rec.post(f"/api/enterprise/openings/{opening.pk}/status/",
                                       {"status": "live"}, format="json").status_code, 200)
        opening.refresh_from_db()
        return opening

    def _apply(self, opening, client=None, answers=None, **extra):
        data = {"profile": json.dumps({"headline": "Senior backend engineer"}),
                "answers": json.dumps(answers if answers is not None else {"notice": "30", "blr": "yes", "mode": "Day"}),
                "use_profile_resume": "1", **extra}
        return (client or self.cand).post(f"/api/openings/{opening.pk}/apply/", data, format="multipart")

    def test_lifecycle_public_page_and_jobs_mirror(self):
        opening = self._opening()
        self.assertEqual(APIClient().get(f"/api/openings/{opening.pk}/").status_code, 404)  # draft
        self.assertFalse(Job.objects.filter(source="evalulabs").exists())

        opening = self._live()
        public = APIClient().get(f"/api/openings/{opening.pk}/")
        self.assertEqual(public.status_code, 200)
        self.assertEqual(public.json()["organization"], "Acme Hiring")
        mirror = Job.objects.get(source="evalulabs", external_id=str(opening.pk))
        self.assertRegex(mirror.url, rf"^http://localhost:3000/openings/{opening.pk}/[a-z0-9-]+-at-acme-hiring$")
        self.assertTrue(mirror.in_india)
        with patch("apps.careers.feeds.refresh_if_stale"):  # no background sweep thread in tests
            listed = self.cand.get("/api/careers/jobs/", {"q": "backend"}).json()["results"]
        self.assertIn(opening.pk, [j["opening_id"] for j in listed])

        # The feed's age purge leaves organizations' postings alone.
        Job.objects.filter(pk=mirror.pk).update(posted_at=timezone.now() - timedelta(days=200))
        Job.objects.filter(posted_at__lt=feeds._max_age_cutoff()).exclude(source="evalulabs").delete()
        self.assertTrue(Job.objects.filter(pk=mirror.pk).exists())

        self.rec.post(f"/api/enterprise/openings/{opening.pk}/status/", {"status": "archived"}, format="json")
        self.assertEqual(APIClient().get(f"/api/openings/{opening.pk}/").status_code, 404)
        self.assertFalse(Job.objects.filter(source="evalulabs").exists())

    def test_public_opening_job_posting_fields(self):
        opening = self._live()
        body = APIClient().get(f"/api/openings/{opening.pk}/").json()
        self.assertEqual(body["country_code"], "IN")  # Bengaluru
        until = opening.published_at + timedelta(days=openings.max_live_days())
        self.assertEqual(body["valid_through"][:19], until.isoformat()[:19])

        abroad = self._live(title="Platform Engineer", location="London, UK", work_mode="onsite")
        self.assertEqual(APIClient().get(f"/api/openings/{abroad.pk}/").json()["country_code"], "")
        anywhere = self._live(title="Remote Engineer", location="Anywhere", work_mode="remote")
        self.assertEqual(APIClient().get(f"/api/openings/{anywhere.pk}/").json()["country_code"], "")

    def test_public_list_has_only_live_openings_for_the_sitemap(self):
        draft = self._opening(title="Draft Role")
        live = self._live()
        archived = self._live(title="Old Role")
        self.rec.post(f"/api/enterprise/openings/{archived.pk}/status/", {"status": "archived"}, format="json")
        self._apply(live)

        res = APIClient().get("/api/openings/")
        self.assertEqual(res.status_code, 200)
        rows = res.json()["results"]
        self.assertEqual([r["id"] for r in rows], [live.pk])
        self.assertNotIn(draft.pk, [r["id"] for r in rows])
        self.assertEqual(set(rows[0]), {"id", "title", "organization", "updated_at"})
        self.assertEqual(rows[0]["organization"], "Acme Hiring")

    def test_going_live_needs_location_and_description(self):
        opening = self._opening(location="", description="")
        res = self.rec.post(f"/api/enterprise/openings/{opening.pk}/status/", {"status": "live"}, format="json")
        self.assertEqual(res.status_code, 400)
        self.assertIn("location", res.json()["detail"])

    def test_question_builder_validation(self):
        bad = self.rec.post("/api/enterprise/openings/", {
            "title": "X", "questions": [{"type": "choice", "label": "Pick", "options": ["Only one"]}]}, format="json")
        self.assertEqual(bad.status_code, 400)
        self.assertIn("at least 2 options", bad.json()["detail"])

    def test_apply_copies_profile_and_resume_and_validates_answers(self):
        opening = self._live()
        self.assertEqual(APIClient().post(f"/api/openings/{opening.pk}/apply/", {}).status_code, 401)

        prefill = self.cand.get(f"/api/openings/{opening.pk}/apply/").json()
        self.assertEqual(prefill["profile"]["full_name"], "Priya Nair")
        self.assertEqual(prefill["profile_resume"], "priya.txt")
        self.assertIsNone(prefill["applied_at"])

        missing = self._apply(opening, answers={"blr": "yes"})
        self.assertEqual(missing.status_code, 400)
        self.assertIn("Notice period", missing.json()["answers"])
        self.assertEqual(self._apply(opening, answers={"notice": 30, "blr": "yes", "mode": "Evening"}).status_code, 400)

        self.assertEqual(self._apply(opening).status_code, 201)
        app = JobOpeningApplication.objects.get(opening=opening)
        self.assertEqual(app.answers, {"notice": 30, "blr": "yes", "mode": "Day"})
        self.assertEqual(app.profile["headline"], "Senior backend engineer")  # edit for this application
        self.assertEqual(app.profile["email"], "priya@cand.test")  # account email, not the profile's
        self.assertIsNotNone(app.match_score)
        # Only the resume's text is kept, with contact details already hidden.
        self.assertIn("Django", app.resume_text)
        self.assertNotIn("priya@cand.test", app.resume_text)
        self.assertNotIn("99999", app.resume_text)
        self.assertEqual(JobApplication.objects.get(user=self.candidate).title, "Backend Engineer")
        self.assertEqual(self._apply(opening).status_code, 409)

    def test_uploaded_resume_is_used_and_profile_resume_untouched(self):
        opening = self._live()
        upload = SimpleUploadedFile("new.txt", (RESUME + " Kubernetes").encode(), content_type="text/plain")
        res = self.cand.post(f"/api/openings/{opening.pk}/apply/", {
            "answers": json.dumps({"notice": 15, "blr": "no"}), "resume_file": upload}, format="multipart")
        self.assertEqual(res.status_code, 201, res.content)
        app = JobOpeningApplication.objects.get(opening=opening)
        self.assertIn("Kubernetes", app.resume_text)
        self.assertEqual(CandidateProfile.objects.get(user=self.candidate).resume_filename, "priya.txt")

    def test_recruiter_never_receives_applicant_email_or_phone(self):
        opening = self._live()
        self._apply(opening)
        app = JobOpeningApplication.objects.get(opening=opening)
        responses = [
            self.rec.get(f"/api/enterprise/openings/{opening.pk}/applications/"),
            self.rec.get(f"/api/enterprise/openings/applications/{app.pk}/"),
            self.rec.patch(f"/api/enterprise/openings/applications/{app.pk}/", {"status": "shortlisted"}, format="json"),
            self.rec.post("/api/enterprise/invites/from-applications/", {
                "round": self.round.pk, "application_ids": [app.pk],
                "expires_at": (timezone.now() + timedelta(days=3)).isoformat()}, format="json"),
        ]
        for res in responses:
            self.assertLess(res.status_code, 300, res.content)
            body = res.content.decode()
            for private in ("priya@cand.test", "priya.personal@cand.test", "99999"):
                self.assertNotIn(private, body)
        detail = responses[1].json()
        self.assertEqual(detail["name"], "Priya Nair")
        self.assertEqual([a["label"] for a in detail["answers"]][:2], ["Notice period (days)", "Can you work from Bengaluru?"])

        # The resume is shown as redacted text only; no file endpoint exists.
        self.assertIn("[email hidden]", detail["resume_text"])
        self.assertIn("Django", detail["resume_text"])
        self.assertEqual(self.rec.get(f"/api/enterprise/openings/applications/{app.pk}/resume/").status_code, 404)

    def test_openings_are_paged_and_the_picker_lists_all_with_applicants(self):
        rows = [self._opening(title=f"Role {i}") for i in range(12)]
        for opening in (rows[0], rows[11]):  # oldest and newest: on different pages
            JobOpeningApplication.objects.create(opening=opening, user=self.candidate, profile={})
        first, second = (self.rec.get(f"/api/enterprise/openings/?status=draft&page={n}").json() for n in (1, 2))
        self.assertEqual((first["count"], len(first["results"]), len(second["results"])), (12, 10, 2))
        self.assertEqual([o["id"] for o in first["results"] + second["results"]], [o.pk for o in reversed(rows)])
        self.assertEqual(second["status_counts"]["draft"], 12)
        self.assertEqual(second["results"][1]["applicant_count"], 1)
        self.assertEqual(self.rec.get("/api/enterprise/openings/?picker=1").json(), {"results": [
            {"id": rows[11].pk, "title": "Role 11", "applicant_count": 1},
            {"id": rows[0].pk, "title": "Role 0", "applicant_count": 1}]})

    def test_applicants_are_paged_within_a_status(self):
        opening = self._live()
        for i in range(23):
            user = User.objects.create_user(username=f"a{i}", email=f"a{i}@cand.test", password="pw12345!")
            JobOpeningApplication.objects.create(
                opening=opening, user=user, profile={"full_name": f"Applicant {i}"}, match_score=70,
                status="shortlisted" if i < 21 else "new")
        url = f"/api/enterprise/openings/{opening.pk}/applications/?status=shortlisted&sort=match"
        first, second, past_end = (self.rec.get(f"{url}&page={n}").json() for n in (1, 2, 3))
        self.assertEqual((first["count"], first["page_size"], len(first["results"])), (21, 20, 20))
        self.assertEqual(len({a["id"] for a in first["results"] + second["results"]}), 21)
        self.assertEqual((past_end["count"], past_end["results"]), (21, []))

    def test_redact_contacts(self):
        self.assertEqual(openings.redact_contacts("Mail a.b+c@x.co.in or call +91 98765 43210 / (080) 4123-4567. 2019-2023"),
                         "Mail [email hidden] or call [phone hidden] / [phone hidden]. 2019-2023")

    def test_invite_applicants_uses_account_email_and_quota_once(self):
        opening = self._live()
        self._apply(opening)
        app = JobOpeningApplication.objects.get(opening=opening)
        body = {"round": self.round.pk, "application_ids": [app.pk],
                "expires_at": (timezone.now() + timedelta(days=3)).isoformat()}
        res = self.rec.post("/api/enterprise/invites/from-applications/", body, format="json")
        self.assertEqual(res.json(), {"created_count": 1, "skipped_count": 0})
        invite = OrgCandidateInvite.objects.get()
        self.assertEqual(invite.candidate_email, "priya@cand.test")
        app.refresh_from_db()
        self.assertEqual((app.status, app.invite_id), ("invited", invite.pk))
        self.org.refresh_from_db()
        self.assertEqual(self.org.candidates_used, 1)
        self.assertEqual(self.rec.post("/api/enterprise/invites/from-applications/", body, format="json").status_code, 400)
        # The verified candidate can open their invite (same check as emailed invites).
        self.assertNotEqual(self.cand.get(f"/api/enterprise/invites/{invite.token}/start/").status_code, 403)

        other_rec = User.objects.create_user(username="o", email="o@other.test", password="pw12345!")
        other_org = Organization.objects.create(name="Other", contact_email="o@other.test", candidate_quota=5,
                                                contract_ends=timezone.now() + timedelta(days=9))
        OrganizationMember.objects.create(organization=other_org, user=other_rec)
        other = APIClient()
        other.force_authenticate(other_rec)
        self.assertEqual(other.get(f"/api/enterprise/openings/applications/{app.pk}/").status_code, 404)
        self.assertEqual(other.get(f"/api/enterprise/openings/{opening.pk}/applications/").status_code, 404)

    def test_retention_auto_archives_purges_and_removes_files(self):
        opening = self._live()
        self._apply(opening)
        now = timezone.now()

        JobOpening.objects.filter(pk=opening.pk).update(published_at=now - timedelta(days=61))
        self.assertEqual(openings.run_retention(now)["archived"], 1)
        opening.refresh_from_db()
        self.assertEqual(opening.status, "archived")
        self.assertFalse(Job.objects.filter(source="evalulabs").exists())

        JobOpening.objects.filter(pk=opening.pk).update(archived_at=now - timedelta(days=14))
        with self.captureOnCommitCallbacks(execute=True):
            self.assertEqual(openings.run_retention(now)["purged"], 0)
        JobOpening.objects.filter(pk=opening.pk).update(archived_at=now - timedelta(days=16))
        with self.captureOnCommitCallbacks(execute=True):
            self.assertEqual(openings.run_retention(now)["purged"], 1)
        self.assertFalse(JobOpeningApplication.objects.exists())
        self.assertTrue(JobApplication.objects.filter(user=self.candidate).exists())  # candidate's own tracker stays

        draft = self._opening()
        JobOpening.objects.filter(pk=draft.pk).update(updated_at=now - timedelta(days=91))
        self.assertEqual(openings.run_retention(now)["drafts_deleted"], 1)

    def test_deleting_an_account_removes_its_profile_resume(self):
        name = CandidateProfile.objects.get(user=self.candidate).resume_file.name
        with self.captureOnCommitCallbacks(execute=True):
            self.candidate.delete()
        self.assertFalse(default_storage.exists(name))
