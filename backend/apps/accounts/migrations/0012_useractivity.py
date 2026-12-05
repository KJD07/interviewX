import django.db.models.deletion
import django.utils.timezone
import uuid
from itertools import islice
from django.conf import settings
from django.db import migrations, models


def preserve_last_sign_ins(apps, schema_editor):
    user_model = apps.get_model("accounts", "User")
    activity = apps.get_model("accounts", "UserActivity")
    database = schema_editor.connection.alias
    users = user_model.objects.using(database).filter(is_staff=False, last_login__isnull=False)
    events = (
        activity(user_id=user_id, kind="login", name="legacy_login", occurred_at=last_login)
        for user_id, last_login in users.values_list("pk", "last_login").iterator(chunk_size=1000)
    )
    while batch := list(islice(events, 1000)):
        activity.objects.using(database).bulk_create(batch)


class Migration(migrations.Migration):
    dependencies = [("accounts", "0011_user_tour_state")]

    operations = [
        migrations.CreateModel(
            name="UserActivity",
            fields=[
                ("id", models.BigAutoField(auto_created=True, primary_key=True, serialize=False, verbose_name="ID")),
                ("event_id", models.UUIDField(default=uuid.uuid4, editable=False)),
                ("kind", models.CharField(max_length=16)),
                ("name", models.CharField(max_length=48)),
                ("occurred_at", models.DateTimeField(db_index=True, default=django.utils.timezone.now)),
                ("user", models.ForeignKey(on_delete=django.db.models.deletion.CASCADE, related_name="activity_events", to=settings.AUTH_USER_MODEL)),
            ],
            options={
                "indexes": [models.Index(fields=["user", "-occurred_at", "-id"], name="ix_activity_user_time")],
                "constraints": [models.UniqueConstraint(fields=("user", "event_id"), name="ix_activity_user_event")],
            },
        ),
        migrations.RunPython(preserve_last_sign_ins, migrations.RunPython.noop),
    ]
