"""Choose a published recipient and write a draft using candidate evidence."""

import re
from datetime import date

from django.db.models import Case, CharField, Q, Value, When
from django.db.models.functions import Lower

from . import ats, skillgraph
from .contacts import normalize_address
from .models import SuppressedHiringEmail

POSTING = "posting"
COMPANY = "company"


def with_contact_kind(jobs):
    """Annotate/filter listings without an extra lookup per job."""
    blocked = SuppressedHiringEmail.objects.order_by().annotate(normalized=Lower("email")).values("normalized")
    jobs = jobs.alias(posting_inbox=Lower("contact_email"), company_inbox=Lower("board__hiring_email"))
    external = ~Q(source="evalulabs")
    return jobs.annotate(recruiter_email_kind=Case(
        When(external & Q(posting_inbox__gt="") & ~Q(posting_inbox__in=blocked), then=Value(POSTING)),
        When(external & Q(company_inbox__gt="") & ~Q(company_inbox__in=blocked), then=Value(COMPANY)),
        default=Value(None), output_field=CharField(),
    ))


def resolve_contact(job):
    if job.source == "evalulabs":
        return "", None
    candidates = (
        (normalize_address(job.contact_email), POSTING),
        (normalize_address(job.board.hiring_email) if job.board_id else "", COMPANY),
    )
    addresses = [address for address, _ in candidates if address]
    if addresses:
        blocked = set(SuppressedHiringEmail.objects.alias(address=Lower("email")).filter(
            address__in=addresses,
        ).values_list(Lower("email"), flat=True))
        for address, kind in candidates:
            if address and address not in blocked:
                return address, kind
    return "", None


def _line(value, limit=24):
    return " ".join(str(value or "").split()[:limit])


def _words(value, limit):
    words = _line(value, limit + 1).split()
    return " ".join(words) if len(words) <= limit else " ".join(words[:limit]).rstrip(",;:") + "…"


def _date_rank(value):
    value = _line(value).lower()
    if value in {"present", "current", "now", "ongoing"}:
        return 10**6
    if re.search(r"\d{4}", value):
        iso = re.fullmatch(r"(\d{4})-(\d{2})(?:-\d{2})?", value)
        if iso and 1 <= int(iso[2]) <= 12:
            return int(iso[1]) * 12 + int(iso[2])
        # Use the same month/year interpretation as the ATS resume scorer.
        return ats._parse_date(value, date.today()) or 0
    return 0


def _latest(entries):
    return max(entries, key=lambda entry: (_date_rank(entry.get("end")), _date_rank(entry.get("start"))), default={})


def _background(profile):
    experience = [entry for entry in profile.experience if entry.get("title") or entry.get("company")]
    years = profile.total_experience_years
    if experience or (years is not None and years > 0):
        latest = _latest(experience)
        title = _words(latest.get("title"), 9)
        company = _words(latest.get("company"), 8)
        if title and company:
            role = f"My most recent role is {title} at {company}."
        elif title:
            role = f"My most recent role is {title}."
        elif company:
            role = f"My most recent employer is {company}."
        else:
            role = ""
        if years is not None and years > 0:
            value = format(years, "f").rstrip("0").rstrip(".") if "." in str(years) else str(years)
            unit = "year" if years == 1 else "years"
            role = f"{role} I have {value} {unit} of experience.".strip()
        return role

    education = _latest([entry for entry in profile.education if entry.get("degree") or entry.get("institution")])
    degree = _words(education.get("degree"), 8)
    institution = _words(education.get("institution"), 8)
    if degree and institution:
        return f"My education includes {degree} at {institution}."
    if degree or institution:
        return f"My education includes {degree or institution}."
    return ""


def _evidence(profile, job_skills):
    evidence = []
    for entry in [*profile.experience, *profile.projects]:
        name = _words(entry.get("name"), 7)
        label = f"One project I worked on is {name}." if name else ""
        for raw in (entry.get("description") or "").splitlines():
            line = re.sub(r"^[•\-–—*]+\s*", "", raw).strip()
            if line:
                overlap = len(skillgraph.extract_skills(f"{name} {line}") & job_skills)
                evidence.append((overlap, _words(line, 22).rstrip(".!?") + "."))
        if label:
            evidence.append((len(skillgraph.extract_skills(name) & job_skills), label))
    overlap, line = max(evidence, key=lambda item: item[0], default=(0, ""))
    if overlap or not profile.experience:
        return line
    return ""


def build_email(job, profile, recipient_kind):
    title = _words(job.title, 18)
    company = _words(job.company, 12)
    name = _words(profile.full_name, 9)
    subject = " – ".join(part for part in (_line(job.title, 300), _line(profile.full_name, 150)) if part)
    greeting = f"Hello {company} hiring team," if recipient_kind == COMPANY and company else "Hello,"

    profile_skills = {skill for tag in profile.skills if (skill := skillgraph.skill_for_tag(tag))}
    result = ats.ats_check(profile.resume_text, job.title, job.description, job.tags,
                           extra_have=profile_skills, company=job.company)
    matched = [row["label"] for row in result.get("keywords", []) if row["status"] == "matched"][:4]
    skills = f"Relevant skills from my background include {', '.join(matched)}." if matched else ""
    relevant = skillgraph.extract_skills(f"{job.title} {job.description}") | set(job.skills)
    role = f"the {title} role" if title else "this role"
    intro = f"I'm writing to apply for {role}{f' at {company}' if company else ''}."
    evidence = [p for p in (_background(profile), _evidence(profile, relevant), skills) if p]
    closing = [
        "I've attached my resume for your review.",
        "I'd welcome the opportunity to discuss my application and learn more about what the team needs from this role.",
        "Thank you for taking the time to consider my application.",
    ]
    signoff = ["Best regards,", name, _line(profile.phone), _line(profile.linkedin_url)]
    signature = "\n".join(line for line in signoff if line)
    def render():
        parts = [greeting, intro, " ".join(evidence), " ".join(closing), signature]
        return "\n\n".join(p for p in parts if p)

    word_count = len(render().split())
    if word_count < 90:
        closing.insert(2, "If there is anything else that would help you assess whether my background suits the opening, "
                          "I'd be happy to answer questions or share more detail about the information in my resume. "
                          "Please let me know if there are any other steps I should follow.")
    elif word_count > 140:
        closing.pop(1)
        if len(render().split()) > 140:
            # Very long role, company and signature fields can crowd out the example.
            excess = len(render().split()) - 140
            longest = max(range(len(evidence)), key=lambda i: len(evidence[i].split()))
            evidence[longest] = _words(evidence[longest], len(evidence[longest].split()) - excess)
    return subject, render()
