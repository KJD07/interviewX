from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ("accounts", "0010_user_signup_attribution"),
    ]

    operations = [
        migrations.AddField(
            model_name="user",
            name="tour_state",
            field=models.JSONField(blank=True, default=dict),
        ),
    ]
