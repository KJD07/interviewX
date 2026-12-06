from django.db import migrations, models
from django.db.models import Q
from django.db.models.functions import Lower


class Migration(migrations.Migration):
    dependencies = [("enterprise", "0008_per_candidate_quota")]

    operations = [
        migrations.AddField("orgcandidateinvite", "email_available_at", models.DateTimeField(null=True, blank=True)),
        migrations.AddField("orgcandidateinvite", "email_attempts", models.PositiveSmallIntegerField(default=0)),
        migrations.AddField("orgcandidateinvite", "email_sent_at", models.DateTimeField(null=True, blank=True)),
        migrations.AddField("orgcandidateinvite", "email_failed", models.BooleanField(default=False)),
        migrations.AddField("proctoringevent", "clip_pending", models.BooleanField(default=False)),
        migrations.AddIndex(
            "orgcandidateinvite",
            models.Index("organization", Lower("candidate_email"), name="org_invite_seat_lookup"),
        ),
        migrations.AddIndex(
            "orgcandidateinvite",
            models.Index(
                fields=["email_available_at", "id"], name="org_invite_email_ready",
                condition=Q(email_available_at__isnull=False),
            ),
        ),
    ]
