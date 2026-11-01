"""Recruiter visibility is now on by default for every candidate, with no
candidate-facing switch: flip the default and turn it on for existing profiles."""

from django.db import migrations, models


def turn_on(apps, schema_editor):
    apps.get_model("careers", "CandidateProfile").objects.filter(open_to_recruiters=False).update(
        open_to_recruiters=True)


class Migration(migrations.Migration):
    dependencies = [("careers", "0008_candidate_open_to_recruiters")]
    operations = [
        migrations.AlterField(
            model_name="candidateprofile",
            name="open_to_recruiters",
            field=models.BooleanField(db_index=True, default=True),
        ),
        migrations.RunPython(turn_on, migrations.RunPython.noop),
    ]
