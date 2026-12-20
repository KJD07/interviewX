import json
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import Mock, patch

import httpx
from django.test import SimpleTestCase, TestCase
from django.utils import timezone

from . import feeds, hiring_inboxes
from .contacts import extract_contact_email
from .models import Job, JobBoard, SuppressedHiringEmail


class ContactExtractionTests(SimpleTestCase):
    def test_posting_examples(self):
        cases = [
            ("Apply at careers@drivetrain.ai", "careers@drivetrain.ai"),
            ("email resume to careers.us@1x.tech", "careers.us@1x.tech"),
            ("If you've received a message claiming to be Deepgram, please forward it to careers@deepgram.com", ""),
            ("request a human review of any automated decision... contact recruitment@hopper.com", ""),
            ("available from the Human Resources Department upon request hr@capital.com. You may report a violation", ""),
            ("For disability accommodations, contact careers@example.com", ""),
            ("For employment verification, please email HR at hr@example.com", ""),
            ("To verify any job opportunity, mail us at hiring@example.com", ""),
            ("Apply at careers@boards.greenhouse.io", ""),
            ("Apply at jobs@lever.co", ""),
            ("Apply at hr@ashbyhq.com", ""),
            ("Apply at careers@example.com or jobs@example.com", ""),
            ("Questions about this role? Email <a href='mailto:recruiter@example.com'>our recruiter</a>", "recruiter@example.com"),
            ("<p>Send your résumé to <a href='mailto:careers%40example.com?subject=Role'>our team</a></p>",
             "careers@example.com"),
            ("<script>Apply at script@example.com</script><p>Apply at real@example.com</p>", "real@example.com"),
            ("<p>Privacy rights: privacy@example.com</p>" + "x" * 8100 + "<p>Apply at new@example.com.</p>", "new@example.com"),
        ]
        for posting, expected in cases:
            with self.subTest(posting=posting[:100]):
                self.assertEqual(extract_contact_email(posting), expected)


class ContactSweepTests(TestCase):
    def test_lever_raw_html_and_no_contact_writes_on_unchanged_rows(self):
        board = JobBoard.objects.create(ats="lever", token="example", company="Example")
        client = Mock()
        client.get.return_value = httpx.Response(200, json=[{
            "id": "job", "text": "Engineer", "hostedUrl": "https://example.com/job",
            "createdAt": int(timezone.now().timestamp() * 1000),
            "description": "<p>" + "x" * 8100 + "</p>",
            "additional": '<p>Apply at <a href="mailto:careers@example.com">this address</a></p>',
            "additionalPlain": "Apply at this address",
        }], request=httpx.Request("GET", "https://example.com"))
        rows = feeds.fetch_board(board, client)
        feeds._upsert(rows, board)
        job = Job.objects.get()
        self.assertEqual(job.contact_email, "careers@example.com")
        self.assertNotIn("this address", job.description)
        with patch.object(Job.objects, "bulk_create", wraps=Job.objects.bulk_create) as write:
            feeds._upsert(rows, board)
            write.assert_not_called()
        SuppressedHiringEmail.objects.create(email="CAREERS@example.com")
        feeds._upsert(feeds.fetch_board(board, client), board)
        job.refresh_from_db()
        self.assertEqual(job.contact_email, "")

    def test_lazy_backfill_refetches_existing_descriptions_and_resweep_preserves_address(self):
        board = JobBoard.objects.create(ats="greenhouse", token="example", company="Example")
        row = feeds._row(source="greenhouse", external_id="example:1", title="Engineer", company="Example",
                         posted_at=timezone.now(), description="Already populated")
        feeds._upsert([row], board)
        with patch.object(feeds, "_fetch_description_html", return_value="Apply at careers@example.com"):
            self.assertEqual(feeds.backfill_descriptions(limit=5), 1)
        with patch.object(Job.objects, "bulk_create", wraps=Job.objects.bulk_create) as write:
            feeds._upsert([row], board)
            write.assert_not_called()
        self.assertEqual(Job.objects.get().contact_email, "careers@example.com")
        self.assertEqual(feeds.backfill_descriptions(limit=5), 0)

    def test_lazy_ingest_checks_suppression(self):
        board = JobBoard.objects.create(ats="greenhouse", token="example", company="Example")
        job = Job.objects.create(board=board, source="greenhouse", external_id="example:1", posted_at=timezone.now())
        SuppressedHiringEmail.objects.create(email="careers@example.com")
        with patch.object(feeds, "_fetch_description_html", return_value="Apply at careers@example.com"):
            feeds.ensure_description(job)
        job.refresh_from_db()
        self.assertEqual(job.contact_email, "")


class InboxReviewTests(TestCase):
    def test_import_matches_company_and_keeps_admin_and_suppressed_values(self):
        board = JobBoard.objects.create(ats="lever", token="example", company="Example India Pvt Ltd")
        admin = JobBoard.objects.create(ats="ashby", token="example", company="Example", hiring_email="hr@example.com")
        companies = [{"company": "Example", "careers_url": "https://careers.example.com/"}]
        with TemporaryDirectory() as temp:
            path = Path(temp) / "hiring_emails.json"
            path.write_text(json.dumps([{
                "company": "Example", "address": "jobs@example.com", "page": "https://example.com/contact",
            }]), encoding="utf-8")
            self.assertEqual(hiring_inboxes.load_reviewed_inboxes(path, companies, dry_run=True), 1)
            SuppressedHiringEmail.objects.create(email="JOBS@example.com")
            self.assertEqual(hiring_inboxes.load_reviewed_inboxes(path, companies), 0)
            SuppressedHiringEmail.objects.all().delete()
            self.assertEqual(hiring_inboxes.load_reviewed_inboxes(path, companies), 1)
        board.refresh_from_db()
        admin.refresh_from_db()
        self.assertEqual(board.hiring_email, "jobs@example.com")
        self.assertEqual(admin.hiring_email, "hr@example.com")
