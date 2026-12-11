from django.core.management.base import BaseCommand
from django.db import close_old_connections

from apps.companies.models import InterviewQuestion
from apps.companies.rubrics import generate_next_rubrics


class Command(BaseCommand):
    help = (
        "Generate topic tags and key points for approved questions that lack them. "
        "The interview worker does this on its own; run this to backfill without the worker "
        "(e.g. when scoring runs inline) or to retry questions that failed."
    )

    def add_arguments(self, parser):
        parser.add_argument("--retry-failed", action="store_true", help="Queue questions whose generation gave up.")
        parser.add_argument("--regenerate", action="store_true", help="Queue every question again, replacing existing rubrics.")

    def handle(self, *args, **options):
        questions = InterviewQuestion.objects.all()
        if options["regenerate"]:
            queued = questions.update(rubric_status=InterviewQuestion.RubricStatus.PENDING, rubric_attempts=0, rubric_available_at=None)
            self.stdout.write(f"Queued {queued} questions.")
        elif options["retry_failed"]:
            queued = questions.filter(rubric_status=InterviewQuestion.RubricStatus.FAILED).update(
                rubric_status=InterviewQuestion.RubricStatus.PENDING, rubric_attempts=0, rubric_available_at=None,
            )
            self.stdout.write(f"Queued {queued} failed questions.")

        batches = 0
        while generate_next_rubrics():
            batches += 1
            close_old_connections()
        counts = {
            status: questions.filter(status=InterviewQuestion.Status.APPROVED, rubric_status=status).count()
            for status in InterviewQuestion.RubricStatus.values
        }
        self.stdout.write(self.style.SUCCESS(f"Ran {batches} batches. Approved questions by rubric status: {counts}"))
