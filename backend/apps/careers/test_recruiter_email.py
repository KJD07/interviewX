from datetime import timedelta
from decimal import Decimal
from unittest.mock import patch

from django.contrib.auth import get_user_model
from django.core.cache import cache
from django.test import SimpleTestCase, TestCase, override_settings
from django.utils import timezone
from rest_framework.test import APIClient

from apps.subscriptions.models import SponsorshipCampaign

from .models import CandidateProfile, Job, JobBoard, JobFeedState, ResumeCheck, SuppressedHiringEmail
from .recruiter_email import build_email


class RecruiterTemplateTests(SimpleTestCase):
    def setUp(self):
        self.job = Job(title="Backend Engineer\n", company="Example", description="Python and Django required.",
                       skills=["python", "django", "react"])
        self.profile = CandidateProfile(full_name="Priya\nDas", phone="9999999999",
                                        linkedin_url="https://www.linkedin.com/in/priyadas")

    def check_size(self, body):
        self.assertTrue(90 <= len(body.split()) <= 140, body)
        for placeholder in ["[Name]", "[]", "<Company>", "None"]:
            self.assertNotIn(placeholder, body)

    def test_work_experience_uses_latest_entry_and_best_matching_fact(self):
        self.profile.total_experience_years = Decimal("4.5")
        self.profile.skills = ["Python", "Django"]
        self.profile.experience = [
            {"title": "Analyst", "company": "Former Co", "end": "2022", "description": "Built reports using React."},
            {"title": "Developer", "company": "Current Co", "end": "Present",
             "description": "Built Django services in Python.\nCut errors by 30%."},
        ]
        subject, body = build_email(self.job, self.profile, "company")
        self.assertEqual(subject, "Backend Engineer – Priya Das")
        for fact in ("Hello Example hiring team,", "Developer at Current Co", "4.5 years",
                     "Built Django services in Python.", "9999999999", "linkedin.com/in/priyadas"):
            self.assertIn(fact, body)
        self.assertNotIn("Former Co", body)
        self.assertNotIn("30%", body)
        self.check_size(body)

    def test_fresher_leads_with_education_and_project_drops_implied_skills(self):
        self.profile.education = [{"degree": "BTech", "institution": "Example College"}]
        self.profile.projects = [{"name": "Weather app", "description": "Built a weather app with React."}]
        self.profile.skills = ["React"]
        self.job.description = "React and JavaScript required."
        _, body = build_email(self.job, self.profile, "posting")
        self.assertTrue(body.startswith("Hello,"))
        self.assertLess(body.index("BTech at Example College"), body.index("weather app"))
        self.assertNotIn("JavaScript", body)
        self.assertNotIn("years of experience", body)
        self.check_size(body)

    def test_nearly_empty_profile(self):
        subject, body = build_email(self.job, CandidateProfile(), "posting")
        self.assertEqual(subject, "Backend Engineer")
        self.assertIn("I've attached my resume", body)
        for invented in ("years of experience", "Relevant skills", "Python", "My education"):
            self.assertNotIn(invented, body)
        self.check_size(body)


@override_settings(PLATFORM_FREE=True)
class RecruiterEmailAPITests(TestCase):
    def setUp(self):
        cache.clear()
        self.addCleanup(cache.clear)
        self.user = get_user_model().objects.create_user(username="candidate", email="candidate@example.edu")
        self.client = APIClient()
        self.client.force_authenticate(self.user)
        self.board = JobBoard.objects.create(ats="lever", token="example", company="Example")
        self.job = Job.objects.create(board=self.board, title="Backend Engineer", company="Example", source="lever",
                                      external_id="example:1", contact_email="jobs@example.com",
                                      description="Python required. Apply at jobs@example.com.", posted_at=timezone.now())
        self.path = f"/api/careers/jobs/{self.job.pk}/"
        JobFeedState.objects.create(pk=1, last_refreshed_at=timezone.now())
        for target in ("core.openrouter_client.chat_completion", "apps.careers.profile_parser.chat_completion",
                       "apps.careers.jev.assess", "apps.careers.views.run_ats_check"):
            patcher = patch(target, side_effect=AssertionError("Draft preparation cannot call AI or use ATS quota."))
            patcher.start()
            self.addCleanup(patcher.stop)

    def _resume(self):
        CandidateProfile.objects.create(user=self.user, full_name="Priya Das",
                                        resume_file="resumes/test.txt", resume_text="Python")

    def _draft(self, path=None):
        return self.client.post(f"{path or self.path}recruiter-email/", {}, format="json")

    def test_free_user_is_locked_even_when_platform_is_free(self):
        response = self._draft()
        self.assertEqual(response.status_code, 403)
        self.assertEqual(response.data["code"], "paid_only")

    def test_paid_and_sponsored_candidates_get_a_draft(self):
        self._resume()
        self.user.subscription_plan = "pro"
        response = self._draft()
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.data["to"], "jobs@example.com")
        self.assertEqual(response.data["to_kind"], "posting")
        self.assertIn("no-store", response["Cache-Control"])
        self.user.subscription_plan = "free"
        self.user.sponsorship_campaign = SponsorshipCampaign.objects.create(
            name="Sponsor", email_domain="example.edu", granted_plan="pro", interview_limit=10, cycle_days=30,
            sponsor_covers_until=timezone.now() + timedelta(days=30),
        )
        self.assertEqual(self._draft().status_code, 200)
        self.assertFalse(ResumeCheck.objects.exists())

    def test_missing_resume(self):
        self.user.subscription_plan = "pro"
        self.assertEqual(self._draft().status_code, 400)
        self.assertEqual(self._draft().data["code"], "no_resume")

    def test_suppression_applies_to_draft_badges_filter_and_company_fallback(self):
        self.user.subscription_plan = "pro"
        self._resume()
        SuppressedHiringEmail.objects.create(email="JOBS@example.com")
        response = self._draft()
        self.assertEqual(response.status_code, 404)
        self.assertEqual(response.data["code"], "no_contact")
        self.assertFalse(self.client.get(self.path).data["has_recruiter_email"])
        result = self.client.get("/api/careers/jobs/?has_email=1")
        self.assertEqual(result.data["count"], 0)
        self.board.hiring_email = "careers@example.com"
        self.board.save(update_fields=["hiring_email"])
        self.assertEqual(self._draft().data["to_kind"], "company")
        result = self.client.get("/api/careers/jobs/?has_email=1")
        self.assertEqual(result.data["count"], 1)
        self.assertEqual(result.data["results"][0]["recruiter_email_kind"], "company")
        self.assertNotContains(result, "careers@example.com")

    def test_list_detail_and_evalulabs_rows_never_expose_address(self):
        self.job.tags = ["jobs@example.com"]
        self.job.save(update_fields=["tags"])
        own = Job.objects.create(board=self.board, title="Other role", company="Example", source="evalulabs",
                                 external_id="42", contact_email="jobs@example.com", posted_at=timezone.now())
        self.user.subscription_plan = "pro"
        self._resume()
        listing = self.client.get("/api/careers/jobs/")
        self.assertNotContains(listing, "jobs@example.com")
        detail = self.client.get(self.path)
        self.assertNotContains(detail, "jobs@example.com")
        self.assertTrue(detail.data["has_recruiter_email"])
        own_path = f"/api/careers/jobs/{own.pk}/"
        self.assertIsNone(self.client.get(own_path).data["recruiter_email_kind"])
        self.assertEqual(self._draft(own_path).status_code, 404)

    def test_daily_throttle(self):
        self.user.subscription_plan = "pro"
        self._resume()
        for _ in range(20):
            self.assertEqual(self._draft().status_code, 200)
        self.assertEqual(self._draft().status_code, 429)
