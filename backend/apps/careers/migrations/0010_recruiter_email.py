from django.db import migrations, models
from django.db.models.functions import Lower


class Migration(migrations.Migration):
    dependencies = [("careers", "0009_open_to_recruiters_default_on")]

    operations = [
        migrations.AddField("job", "contact_email", models.EmailField(blank=True, default="", max_length=254)),
        migrations.AddField("job", "contact_scanned", models.BooleanField(default=False)),
        migrations.AddField("jobboard", "hiring_email", models.EmailField(blank=True, default="", max_length=254)),
        migrations.CreateModel(
            name="SuppressedHiringEmail",
            fields=[
                ("id", models.BigAutoField(auto_created=True, primary_key=True, serialize=False, verbose_name="ID")),
                ("email", models.EmailField(max_length=254)),
            ],
            options={
                "verbose_name_plural": "suppressed hiring emails",
                "constraints": [models.UniqueConstraint(Lower("email"), name="uniq_suppressed_hiring_email")],
            },
        ),
    ]
