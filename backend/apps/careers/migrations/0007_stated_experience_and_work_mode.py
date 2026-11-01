"""Drop guessed experience and work mode from stored jobs.

Jobs used to get a years range and an "onsite" work mode from defaults when the
posting didn't say, and the jobs filters matched on those guesses. Experience is
now re-read from each job's own text, NULL when it states none; work mode keeps
remote/hybrid and keeps onsite only when the posting says so.

The parsing below is a frozen copy of apps.careers.feeds as of this migration,
so later changes there can't change what this migration does.
"""
import re

from django.db import migrations

ENTRY_RE = re.compile(r"\b(intern|internship|junior|jr|graduate|new grad|entry[- ]level|fresher|trainee|apprentice|associate engineer|campus)\b")
RANGE_RE = re.compile(r"(\d{1,2})\s*(?:-|–|to)\s*(\d{1,2})\s*\+?\s*(?:years?|yrs?)")
PLUS_RE = re.compile(r"(\d{1,2})\s*\+?\s*(?:years?|yrs?)")
ONSITE_RE = re.compile(r"\bon[- ]?site\b|\bin[- ]office\b|\bwork from (?:the )?office\b|\boffice[- ]based\b|\bwfo\b")
TOP = 15


def stated_years(title, description):
    if ENTRY_RE.search((title or "").lower()):
        return 0, 1
    text = (description or "").lower()[:6000]
    for rx in (RANGE_RE, PLUS_RE):
        for m in rx.finditer(text):
            if "experience" not in text[max(0, m.start() - 50):m.end() + 50]:
                continue
            lo = min(int(m.group(1)), TOP)
            if rx is RANGE_RE:
                hi = int(m.group(2))
                if hi >= lo:
                    return lo, min(hi, TOP)
            else:
                return lo, None
    return None, None


def forwards(apps, schema_editor):
    Job = apps.get_model("careers", "Job")
    batch = []
    for job in Job.objects.only("id", "title", "description", "location", "work_mode", "exp_min", "exp_max").iterator(chunk_size=2000):
        lo, hi = stated_years(job.title, job.description)
        mode = job.work_mode
        if mode == "onsite" and not ONSITE_RE.search(" ".join((job.location, job.title, job.description)).lower()):
            mode = ""
        if (lo, hi, mode) != (job.exp_min, job.exp_max, job.work_mode):
            job.exp_min, job.exp_max, job.work_mode = lo, hi, mode
            batch.append(job)
        if len(batch) >= 2000:
            Job.objects.bulk_update(batch, ["exp_min", "exp_max", "work_mode"])
            batch = []
    if batch:
        Job.objects.bulk_update(batch, ["exp_min", "exp_max", "work_mode"])


class Migration(migrations.Migration):
    dependencies = [("careers", "0006_latex_resume_tailoring")]
    operations = [migrations.RunPython(forwards, migrations.RunPython.noop)]
