from django.db import migrations
from django.utils import timezone


def requeue_failed_assessments(apps, schema_editor):
    db = schema_editor.connection.alias
    invites = apps.get_model("enterprise", "OrgCandidateInvite").objects.using(db)
    sessions = apps.get_model("interviews", "InterviewSession").objects.using(db)
    sessions.filter(
        pk__in=invites.exclude(session_id=None).values("session_id"),
        status="scoring", scoring_available_at=None, scoring_claim=None,
    ).update(scoring_error="", scoring_attempts=0, scoring_available_at=timezone.now())


class Migration(migrations.Migration):
    dependencies = [
        ("interviews", "0011_interview_end_reason"),
        ("enterprise", "0009_invite_delivery"),
    ]
    operations = [migrations.RunPython(requeue_failed_assessments, migrations.RunPython.noop)]
