from datetime import timedelta

from django.db import migrations, models
from django.db.models import Q
from django.utils import timezone


def recover_existing_sessions(apps, schema_editor):
    sessions = apps.get_model("interviews", "InterviewSession").objects.using(schema_editor.connection.alias)
    now = timezone.now()
    sessions.filter(status="scoring", scoring_error="").update(scoring_available_at=now)
    # Stale historical sessions were never submitted for grading. Rehydrate
    # only sessions that could have been active shortly before deployment.
    recent = sessions.filter(status="in_progress", started_at__gte=now - timedelta(hours=2))
    batch = []
    for session in recent.only("started_at", "duration_minutes").iterator():
        session.deadline_at = session.started_at + timedelta(minutes=session.duration_minutes)
        batch.append(session)
        if len(batch) == 500:
            sessions.bulk_update(batch, ["deadline_at"])
            batch.clear()
    if batch:
        sessions.bulk_update(batch, ["deadline_at"])


class Migration(migrations.Migration):
    dependencies = [("interviews", "0009_session_scoring_status")]

    operations = [
        migrations.AddField("interviewsession", "question_plan", models.JSONField(default=list, blank=True)),
        migrations.AddField("interviewsession", "question_position", models.PositiveSmallIntegerField(default=0)),
        migrations.AddField("interviewsession", "deadline_at", models.DateTimeField(null=True, blank=True)),
        migrations.AddField("interviewsession", "scoring_available_at", models.DateTimeField(null=True, blank=True)),
        migrations.AddField("interviewsession", "scoring_claim", models.UUIDField(null=True, blank=True)),
        migrations.AddField("interviewsession", "scoring_attempts", models.PositiveSmallIntegerField(default=0)),
        migrations.RunPython(recover_existing_sessions, migrations.RunPython.noop),
        migrations.AddIndex(
            "interviewsession",
            models.Index(
                fields=["scoring_available_at", "id"], name="interview_scoring_ready",
                condition=Q(status="scoring", scoring_available_at__isnull=False),
            ),
        ),
        migrations.AddIndex(
            "interviewsession",
            models.Index(
                fields=["deadline_at", "id"], name="interview_deadline_ready",
                condition=Q(status="in_progress", deadline_at__isnull=False),
            ),
        ),
    ]
