from io import BytesIO

from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import TestCase

from .imports import SpreadsheetImportError, import_spreadsheet
from .models import Company, InterviewQuestion, Role, Round
from .serializers import RoundSerializer


class RoundTypeTests(TestCase):
    """Covers the bug where the frontend read round.round_type but the
    field didn't exist on the model at all."""

    def setUp(self):
        self.company = Company.objects.create(name="Acme", tone_style="formal_strict")
        self.role = Role.objects.create(company=self.company, title="SDE-2")

    def test_round_type_defaults_to_technical(self):
        round_obj = Round.objects.create(role=self.role, title="Technical Round 1")
        self.assertEqual(round_obj.round_type, Round.RoundType.TECHNICAL)

    def test_round_type_is_serialized(self):
        round_obj = Round.objects.create(
            role=self.role, title="HR Round", round_type=Round.RoundType.HR
        )
        data = RoundSerializer(round_obj).data
        self.assertEqual(data["round_type"], "hr")

    def test_infer_round_type_hr(self):
        self.assertEqual(Round.infer_round_type("Googleyness & Leadership"), "hr")
        self.assertEqual(Round.infer_round_type("HR Interview"), "hr")

    def test_infer_round_type_system_design(self):
        self.assertEqual(
            Round.infer_round_type("Technical Round 2 (System Design)"), "system_design"
        )

    def test_infer_round_type_behavioral(self):
        self.assertEqual(Round.infer_round_type("Behavioral Round"), "behavioral")

    def test_infer_round_type_defaults_technical(self):
        self.assertEqual(Round.infer_round_type("Aptitude & Coding Test"), "technical")


HEADER = "Company,Role,Round,Question Title,Difficulty,Category,Date,URL\n"
ROW = "Acme,SDE-2,Technical,Reverse a linked list,Medium,Coding,2025-01-01,http://x.test\n"


def _csv(body: str, name: str = "questions.csv") -> SimpleUploadedFile:
    return SimpleUploadedFile(name, body.encode("utf-8"), content_type="text/csv")


class SpreadsheetImportTests(TestCase):
    """Regression cover for the questions importer — it had none before the
    .xlsx/.csv reading was factored out into core.spreadsheet and shared with
    the sponsorship email importer."""

    def setUp(self):
        Company.objects.all().delete()  # start from an empty catalog, not the seeded skill bank

    def test_imports_a_csv_row_creating_the_full_chain(self):
        result = import_spreadsheet(_csv(HEADER + ROW))

        self.assertEqual(result.questions_created, 1)
        self.assertEqual(result.companies_created, 1)
        self.assertEqual(result.roles_created, 1)
        self.assertEqual(result.rounds_created, 1)

        question = InterviewQuestion.objects.get()
        self.assertEqual(question.question_text, "Reverse a linked list")
        self.assertEqual(question.question_type, "coding")
        self.assertEqual(question.round.role.company.name, "Acme")
        self.assertFalse(question.generated_by_ai)

    def test_skips_rows_missing_a_required_field(self):
        incomplete = ",SDE-2,Technical,Some question,Medium,Coding,2025-01-01,http://x.test\n"
        result = import_spreadsheet(_csv(HEADER + ROW + incomplete))

        self.assertEqual(result.rows_seen, 2)
        self.assertEqual(result.questions_created, 1)
        self.assertEqual(result.rows_skipped, 1)
        self.assertTrue(result.skipped_examples)

    def test_reimporting_skips_already_imported_questions(self):
        import_spreadsheet(_csv(HEADER + ROW))
        result = import_spreadsheet(_csv(HEADER + ROW))

        self.assertEqual(result.questions_created, 0)
        self.assertEqual(result.questions_skipped_duplicate, 1)
        self.assertEqual(InterviewQuestion.objects.count(), 1)

    def test_missing_column_aborts_the_import(self):
        with self.assertRaises(SpreadsheetImportError):
            import_spreadsheet(_csv("Company,Role\nAcme,SDE-2\n"))

        self.assertEqual(Company.objects.count(), 0)

    def test_unsupported_file_type_is_rejected(self):
        with self.assertRaises(SpreadsheetImportError):
            import_spreadsheet(SimpleUploadedFile("questions.txt", (HEADER + ROW).encode()))

    def test_imports_an_xlsx_row(self):
        import openpyxl

        wb = openpyxl.Workbook()
        sheet = wb.active
        sheet.append(HEADER.strip().split(","))
        sheet.append(ROW.strip().split(","))
        buf = BytesIO()
        wb.save(buf)

        result = import_spreadsheet(
            SimpleUploadedFile("questions.xlsx", buf.getvalue())
        )

        self.assertEqual(result.questions_created, 1)


class SkillBankTests(TestCase):
    """The curated skill bank is loaded by migration 0010 and by seed_skills."""

    def sync(self):
        from .skill_bank import sync_skill_bank

        return sync_skill_bank(Company, Role, Round, InterviewQuestion)

    def test_bank_entries_are_well_formed(self):
        from .skill_bank import SKILLS

        names = [s["name"] for s in SKILLS]
        self.assertEqual(len(names), len(set(names)))
        valid_types = {t for t, _ in InterviewQuestion.QUESTION_TYPES}
        valid_rounds = set(Round.RoundType.values)
        for skill in SKILLS:
            self.assertIn(skill["tone_style"], {"formal_strict", "casual_friendly", "aggressive"})
            self.assertTrue(skill["category"])
            for title, round_type, questions in skill["rounds"]:
                self.assertIn(round_type, valid_rounds, title)
                self.assertGreaterEqual(len(questions), 3, f"{skill['name']} / {title}")
                for q in questions:
                    self.assertIn(q["question_type"], valid_types)
                    self.assertGreater(len(q["ideal_answer"]), 40, q["question_text"])

    def test_migration_seeded_the_bank_and_sync_is_idempotent(self):
        self.assertGreaterEqual(Company.objects.filter(kind="skill").count(), 20)
        self.assertEqual(self.sync(), {"skills": 0, "rounds": 0, "questions": 0})

    def test_fills_existing_rounds_without_touching_admin_edits(self):
        Company.objects.all().delete()
        react = Company.objects.create(name="React", kind="skill", tone_style="aggressive", description="mine")
        role = Role.objects.create(company=react, title="Intermediate")
        rnd = Round.objects.create(role=role, title="Core Concepts")
        InterviewQuestion.objects.create(round=rnd, question_text="Admin question", question_type="other")
        self.sync()
        react.refresh_from_db()
        self.assertEqual((react.tone_style, react.description), ("aggressive", "mine"))
        self.assertEqual(Round.objects.filter(role__company=react, title="Core Concepts").count(), 1)
        self.assertEqual(rnd.questions.count(), 4)  # admin's question kept + 3 curated ones

    def test_skills_endpoint_lists_the_bank(self):
        from django.contrib.auth import get_user_model
        from rest_framework.test import APIClient

        user = get_user_model().objects.create_user(username="s", email="s@ex.com", password="pw12345!")
        client = APIClient()
        client.force_authenticate(user)
        data = client.get("/api/companies/?kind=skill").data
        by_name = {c["name"]: c for c in data}
        self.assertIn("Data Structures & Algorithms", by_name)
        self.assertGreaterEqual(by_name["React"]["question_count"], 9)


class QuestionRubricTests(TestCase):
    """Topic tags and key points are generated for approved questions in the
    background; editing a question queues a fresh rubric."""

    def setUp(self):
        # The seeded skill bank is pending too; keep these tests to their own questions.
        InterviewQuestion.objects.update(rubric_status=InterviewQuestion.RubricStatus.READY)
        company = Company.objects.create(name="Acme")
        role = Role.objects.create(company=company, title="Backend Engineer")
        self.round = Round.objects.create(role=role, title="Screen")

    def _question(self, text="How would you design a rate limiter?", **kwargs):
        return InterviewQuestion.objects.create(round=self.round, question_text=text, question_type="system_design", **kwargs)

    @staticmethod
    def _reply(entries):
        import json
        return json.dumps({"questions": entries})

    def test_generates_tags_and_points_and_reuses_known_tag_spelling(self):
        from unittest.mock import patch

        from .rubrics import generate_next_rubrics

        self._question("Old question", rubric_status="ready", topic_tags=["Rate Limiting", "Hash Maps"], rubric_points=["a", "b"])
        question = self._question()
        reply = self._reply([{
            "id": question.pk,
            "tags": ["rate limiting", "Technical", "Core Concepts", "screen", "hash map", "Redis", "Redis"],
            "points": ["Token bucket or sliding window", "Atomic counter in Redis", "Return 429", ""],
        }])
        with patch("apps.companies.rubrics.chat_completion", return_value=reply) as llm:
            self.assertTrue(generate_next_rubrics())
            self.assertFalse(generate_next_rubrics())
        record = __import__("json").loads(llm.call_args.args[0][1]["content"])
        self.assertEqual(record["known_tags"], ["Rate Limiting", "Hash Maps"])
        self.assertEqual(record["questions"][0]["role"], "Backend Engineer")
        question.refresh_from_db()
        self.assertEqual(question.rubric_status, "ready")
        self.assertEqual(question.topic_tags, ["Rate Limiting", "Hash Maps", "Redis"])
        self.assertEqual(question.rubric_points, ["Token bucket or sliding window", "Atomic counter in Redis", "Return 429"])

    def test_round_title_tag_kept_only_when_nothing_more_specific(self):
        from .rubrics import clean_tags

        self.assertEqual(clean_tags(["Dynamic Programming"], {}, "Dynamic Programming"), ["Dynamic Programming"])
        self.assertEqual(clean_tags(["API Design", "Idempotency"], {}, "API Design"), ["Idempotency"])
        self.assertEqual(clean_tags(["Fundamentals"], {}, "Fundamentals"), [])

    def test_unapproved_questions_are_left_alone(self):
        from unittest.mock import patch

        from .rubrics import generate_next_rubrics

        self._question(status=InterviewQuestion.Status.PENDING)
        with patch("apps.companies.rubrics.chat_completion") as llm:
            self.assertFalse(generate_next_rubrics())
        llm.assert_not_called()

    def test_failures_back_off_then_give_up(self):
        from unittest.mock import patch

        from .rubrics import MAX_ATTEMPTS, generate_next_rubrics

        question = self._question()
        with patch("apps.companies.rubrics.chat_completion", side_effect=RuntimeError("down")):
            for attempt in range(1, MAX_ATTEMPTS + 1):
                InterviewQuestion.objects.filter(pk=question.pk).update(rubric_available_at=None)
                self.assertTrue(generate_next_rubrics())
                question.refresh_from_db()
                self.assertEqual(question.rubric_attempts, attempt)
        self.assertEqual(question.rubric_status, "failed")

    def test_answer_missing_points_counts_as_failed_attempt(self):
        from unittest.mock import patch

        from .rubrics import generate_next_rubrics

        question = self._question()
        reply = self._reply([{"id": question.pk, "tags": ["Rate Limiting"], "points": ["Only one"]}])
        with patch("apps.companies.rubrics.chat_completion", return_value=reply):
            generate_next_rubrics()
        question.refresh_from_db()
        self.assertEqual((question.rubric_status, question.rubric_attempts), ("pending", 1))
        self.assertIsNotNone(question.rubric_available_at)

    def test_editing_the_question_queues_a_new_rubric(self):
        question = self._question(rubric_status="ready", topic_tags=["Rate Limiting"], rubric_points=["a", "b"], rubric_attempts=1)
        question.language = "python"
        question.save()
        question.refresh_from_db()
        self.assertEqual(question.rubric_status, "ready")

        question.ideal_answer = "Use a token bucket."
        question.save(update_fields=["ideal_answer"])
        question.refresh_from_db()
        self.assertEqual((question.rubric_status, question.topic_tags, question.rubric_points, question.rubric_attempts), ("pending", [], [], 0))

    def test_question_plan_carries_tags_and_points(self):
        from apps.interviews.engine import build_question_plan

        self._question(rubric_status="ready", topic_tags=["Rate Limiting"], rubric_points=["a", "b"])
        plan = build_question_plan(self.round)
        self.assertEqual(plan[0]["topic_tags"], ["Rate Limiting"])
        self.assertEqual(plan[0]["rubric_points"], ["a", "b"])
