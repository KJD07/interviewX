"""
Fill a local database with a demo enterprise workspace, so the recruiter
pages (/enterprise/...) have something to show without sending real invites
or running real interviews.

USAGE
-----
    python manage.py seed_enterprise_demo --email you@example.com

The account with that email (created if it doesn't exist; then set a password
with --password or sign in with Google) becomes the admin of an organization:
the one it already belongs to, else a new "EvaluLabs Demo" organization. The
command then adds a small question bank and ten candidate invites in every
stage: pending, live, being scored, assessment failed, finished (with scores,
feedback, a question-by-question report and a duration) and expired. Two
finished candidates start out Selected and one Rejected, for the shortlist CSV.
It also adds job openings: one live posting with three applicants, and one
archived 16 days ago (the next retention run deletes it).

Re-running is safe: the demo candidates (emails @demo.evalulabs.test) and
their interviews are deleted and recreated; your own invites are untouched,
and questions are only added to demo rounds that have none.

Local only: refuses to run unless DJANGO_DEBUG=True.
"""

from __future__ import annotations

from datetime import timedelta

from django.conf import settings
from django.core.management.base import BaseCommand, CommandError
from django.db import transaction
from django.utils import timezone

from apps.accounts.models import User
from apps.companies.models import InterviewQuestion, Role, Round
from apps.enterprise.imports import get_or_create_org_company
from apps.careers.models import CandidateProfile
from apps.enterprise import openings
from apps.enterprise.models import (
    JobOpening, JobOpeningApplication, Organization, OrganizationMember, OrgCandidateInvite,
)
from apps.interviews.models import InterviewSession
from core.read_cache import invalidate_enterprise_dashboard_cache

DEMO_DOMAIN = "demo.evalulabs.test"

# role -> [(round title, round type, [(type, text, ideal answer, starter code, language)])]
QUESTION_BANK = {
    "Backend Engineer": [
        ("Technical Screen", Round.RoundType.TECHNICAL, [
            ("other", "Explain the difference between a process and a thread.",
             "A process has its own memory space; threads share their process's memory. Threads are cheaper to "
             "create and switch, but shared memory needs synchronisation (locks) to avoid race conditions.", "", ""),
            ("coding", "Write a function that returns the first non-repeating character in a string, or an empty string if there is none.",
             "Count characters in one pass (a dict or Counter), then return the first character whose count is 1. O(n) time.",
             "def first_unique(s: str) -> str:\n    pass\n", "python"),
            ("other", "A SQL query that used to take 50 ms now takes 5 seconds. How do you find out why and fix it?",
             "Run EXPLAIN / EXPLAIN ANALYZE, look for sequential scans and bad row estimates, add or fix an index, "
             "check for N+1 queries, update statistics, and consider rewriting joins or paginating.", "", ""),
        ]),
        ("System Design", Round.RoundType.SYSTEM_DESIGN, [
            ("system_design", "Design a URL shortener that handles 10,000 new links and 1 million redirects a day.",
             "Short codes from a counter in base62 or a hash with collision checks; a key-value store for code -> URL; "
             "a cache in front for hot redirects; 301 vs 302; analytics written asynchronously.", "", ""),
            ("system_design", "How would you rate-limit a public API per user?",
             "Token bucket or sliding window per API key, counters in Redis with expiry, return 429 with Retry-After, "
             "and decide what happens when Redis is unavailable (fail open vs closed).", "", ""),
        ]),
    ],
    "Frontend Engineer": [
        ("React Fundamentals", Round.RoundType.TECHNICAL, [
            ("other", "What causes a React component to re-render, and how do you stop unnecessary re-renders?",
             "State or prop changes, a parent re-rendering, or context changing. Use React.memo, useMemo/useCallback for "
             "stable props, split context, and keep state close to where it's used.", "", ""),
            ("coding", "Implement debounce(fn, wait): calls are delayed until `wait` ms have passed without another call.",
             "Keep a timer in a closure; clear it on each call and set a new setTimeout that calls fn with the latest arguments.",
             "function debounce(fn, wait) {\n  // your code\n}\n", "javascript"),
        ]),
        ("Behavioural", Round.RoundType.BEHAVIORAL, [
            ("behavioral", "Tell me about a time you disagreed with a designer or product manager. What happened?",
             "A specific situation, how they understood the other side, the data or prototype they used, the outcome, "
             "and what they would do differently.", "", ""),
        ]),
    ],
}

# Topic tags per question (what the rubric generator would attach), so the
# report's "By topic · weakest first" has something to show.
QUESTION_TAGS = {
    "Explain the difference between a process and a thread.": ["Operating Systems", "Concurrency"],
    "Write a function that returns the first non-repeating character": ["Data Structures", "Algorithms"],
    "A SQL query that used to take 50 ms": ["SQL", "Performance", "Database Design"],
    "Design a URL shortener": ["System Design", "Database Design", "Caching"],
    "How would you rate-limit a public API": ["API Design", "Caching"],
    "What causes a React component to re-render": ["React", "Performance"],
    "Implement debounce(fn, wait)": ["JavaScript", "Component Design"],
    "Tell me about a time you disagreed": ["Communication", "Role Fit"],
}


def _tags_for(text):
    return next((tags for prefix, tags in QUESTION_TAGS.items() if text.startswith(prefix)), [])


# email local part, (role, round), stage, extra
INVITES = [
    ("aarav.sharma", ("Backend Engineer", "Technical Screen"), "finished",
     dict(scores=(8, 9, 8), minutes=(38, 12), end=InterviewSession.EndReason.QUESTIONS_COMPLETED)),
    ("priya.nair", ("Backend Engineer", "System Design"), "finished",
     dict(scores=(7, 6, 7), minutes=(52, 40), end=InterviewSession.EndReason.QUESTIONS_COMPLETED)),
    ("rohan.verma", ("Frontend Engineer", "React Fundamentals"), "finished",
     dict(scores=(5, 4, 5), minutes=(21, 5), end=InterviewSession.EndReason.CANDIDATE_ENDED)),
    ("sneha.iyer", ("Backend Engineer", "Technical Screen"), "finished",
     dict(scores=(6, 7, 6), minutes=(45, 0), end=InterviewSession.EndReason.TIME_EXPIRED)),
    ("kabir.mehta", ("Frontend Engineer", "Behavioural"), "scoring",
     dict(minutes=(17, 48), end=InterviewSession.EndReason.QUESTIONS_COMPLETED)),
    ("ananya.das", ("Backend Engineer", "System Design"), "scoring_failed",
     dict(minutes=(33, 20), end=InterviewSession.EndReason.QUESTIONS_COMPLETED)),
    ("vikram.rao", ("Backend Engineer", "Technical Screen"), "live", dict(minutes=(12, 0))),
    ("meera.kapoor", ("Frontend Engineer", "React Fundamentals"), "live", dict(minutes=(4, 30))),
    ("arjun.patel", ("Backend Engineer", "System Design"), "pending", {}),
    ("diya.singh", ("Frontend Engineer", "Behavioural"), "expired", {}),
]


DEMO_DECISIONS = {"aarav.sharma": "selected", "priya.nair": "selected", "rohan.verma": "rejected"}


DEMO_QUESTIONS = [
    {"id": "notice", "type": "number", "label": "Notice period (days)", "required": True},
    {"id": "relocate", "type": "yes_no", "label": "Can you work from Bengaluru three days a week?", "required": True},
    {"id": "why", "type": "long", "label": "Why do you want this role?", "required": False},
]
DEMO_OPENINGS = [
    {
        "title": "Senior Backend Engineer", "location": "Bengaluru", "work_mode": "hybrid",
        "employment_type": "full_time", "exp_min": 4, "exp_max": 8, "skills": ["Python", "Django", "PostgreSQL"],
        "description": ("Own our payments APIs end to end. You'll design Django services on PostgreSQL and Redis, "
                        "run them on AWS, and mentor two engineers.\n\nYou have 4+ years building Python "
                        "backends, solid SQL, and have shipped REST APIs that handle real traffic."),
        "questions": DEMO_QUESTIONS, "state": "live",
        "applicants": [
            ("Kavya Menon", "Backend engineer, payments", 6, ["Python", "Django", "PostgreSQL", "AWS", "Redis"],
             {"notice": 30, "relocate": "yes", "why": "I've built payment APIs for 4 years and want to own one."},
             "shortlisted"),
            ("Arjun Rao", "Full-stack developer", 4, ["Python", "Flask", "React", "MySQL"],
             {"notice": 60, "relocate": "yes"}, "new"),
            ("Meera Joshi", "Data engineer", 3, ["Python", "Spark", "Airflow"],
             {"notice": 90, "relocate": "no"}, "new"),
        ],
    },
    {
        "title": "Frontend Engineer (React)", "location": "Remote, India", "work_mode": "remote",
        "employment_type": "full_time", "exp_min": 2, "exp_max": 5, "skills": ["React", "TypeScript"],
        "description": "Build our recruiter dashboard in React and TypeScript.", "questions": [], "state": "archived",
    },
]


class Command(BaseCommand):
    help = "Local only: seed a demo enterprise organization, question bank and candidate invites."

    def add_arguments(self, parser):
        parser.add_argument("--email", required=True, help="Account to make the organization's admin.")
        parser.add_argument("--password", help="Set this password on the account (local login).")

    def handle(self, *args, email, password=None, **options):
        if not settings.DEBUG:
            raise CommandError("seed_enterprise_demo only runs with DJANGO_DEBUG=True (local development).")
        email = email.strip().lower()
        with transaction.atomic():
            user, organization = self._admin_and_org(email, password)
            rounds = self._question_bank(organization)
            created = self._invites(organization, rounds, user)
            self._openings(organization, user)
            organization.candidates_used = (
                OrgCandidateInvite.objects.filter(organization=organization)
                .values("candidate_email").distinct().count()
            )
            organization.candidate_quota = max(organization.candidate_quota, organization.candidates_used + 40)
            organization.save(update_fields=["candidates_used", "candidate_quota"])
        invalidate_enterprise_dashboard_cache(organization.pk)
        self.stdout.write(self.style.SUCCESS(
            f"{user.email} is admin of '{organization.name}': {len(rounds)} demo rounds, {created} demo invites. "
            "Open http://localhost:3000/enterprise/dashboard"
        ))

    def _admin_and_org(self, email, password):
        user = User.objects.filter(email__iexact=email).first()
        if user is None:
            username = email.split("@")[0][:140]
            while User.objects.filter(username=username).exists():
                username += "_"
            user = User(username=username, email=email, is_email_verified=True)
            user.set_unusable_password()
            user.save()
        if password:
            user.set_password(password)
            user.save(update_fields=["password"])

        membership = OrganizationMember.objects.select_related("organization").filter(user=user).first()
        if membership is None:
            organization, _ = Organization.objects.get_or_create(
                name="EvaluLabs Demo",
                defaults=dict(
                    contact_email=email, candidate_quota=50,
                    contract_ends=timezone.now() + timedelta(days=365),
                ),
            )
            membership = OrganizationMember.objects.create(
                organization=organization, user=user, role=OrganizationMember.Role.ADMIN,
            )
        elif membership.role != OrganizationMember.Role.ADMIN:
            membership.role = OrganizationMember.Role.ADMIN
            membership.save(update_fields=["role"])
        organization = membership.organization
        organization.is_active = True
        organization.live_camera_enabled = True
        if organization.contract_ends <= timezone.now() + timedelta(days=30):
            organization.contract_ends = timezone.now() + timedelta(days=365)
        organization.save(update_fields=["is_active", "live_camera_enabled", "contract_ends"])
        return user, organization

    def _question_bank(self, organization):
        company = get_or_create_org_company(organization)
        rounds = {}
        for role_title, round_specs in QUESTION_BANK.items():
            role, _ = Role.objects.get_or_create(company=company, title=role_title)
            for order, (round_title, round_type, questions) in enumerate(round_specs, start=1):
                round_obj, _ = Round.objects.get_or_create(
                    role=role, title=round_title, defaults=dict(order=order, round_type=round_type),
                )
                if not round_obj.questions.exists():
                    InterviewQuestion.objects.bulk_create([
                        InterviewQuestion(
                            round=round_obj, question_type=kind, question_text=text, ideal_answer=ideal,
                            starter_code=starter, language=language or "javascript",
                        )
                        for kind, text, ideal, starter, language in questions
                    ])
                rounds[(role_title, round_title)] = round_obj
        return rounds

    def _openings(self, organization, admin):
        JobOpening.objects.filter(organization=organization, title__in=[o["title"] for o in DEMO_OPENINGS]).delete()
        now = timezone.now()
        for spec in DEMO_OPENINGS:
            fields = {k: v for k, v in spec.items() if k not in ("state", "applicants")}
            opening = JobOpening.objects.create(organization=organization, created_by=admin, **fields)
            openings.set_status(opening, JobOpening.Status.LIVE)
            if spec["state"] == "archived":
                openings.set_status(opening, JobOpening.Status.ARCHIVED)
                JobOpening.objects.filter(pk=opening.pk).update(archived_at=now - timedelta(days=16))
            for name, headline, years, skills, answers, app_status in spec.get("applicants", []):
                handle = name.lower().replace(" ", ".")
                user = User.objects.create_user(
                    username=f"{handle}.applicant", email=f"{handle}.applicant@{DEMO_DOMAIN}",
                    password=None, is_email_verified=True)
                resume = (f"{name}\n{handle}@example.com | +91 90000 00000\n{headline}\n{years} years of experience.\nSkills: {', '.join(skills)}\n"
                          "Experience\nBuilt and ran production services end to end, owned on-call and design reviews.")
                CandidateProfile.objects.create(
                    user=user, full_name=name, headline=headline, phone="+91 90000 00000", location="Bengaluru",
                    total_experience_years=years, skills=skills, resume_text=resume, resume_filename=f"{handle}.txt")
                snapshot = openings.profile_snapshot(CandidateProfile.objects.get(user=user), user, {})
                score, matched = openings.score_application(opening, resume, skills)
                app = JobOpeningApplication(
                    opening=opening, user=user, profile=snapshot, answers=answers,
                    resume_text=openings.redact_contacts(resume),
                    resume_filename=f"{handle}.txt", match_score=score, matched_skills=matched, status=app_status)
                app.save()

    def _invites(self, organization, rounds, admin):
        OrgCandidateInvite.objects.filter(
            organization=organization, candidate_email__iendswith=f"@{DEMO_DOMAIN}",
        ).delete()
        User.objects.filter(email__iendswith=f"@{DEMO_DOMAIN}").delete()  # cascades to their sessions

        now = timezone.now()
        for position, (name, round_key, stage, extra) in enumerate(INVITES):
            round_obj = rounds[round_key]
            email = f"{name}@{DEMO_DOMAIN}"
            invited_at = now - timedelta(days=len(INVITES) - position, hours=position)
            invite = OrgCandidateInvite.objects.create(
                organization=organization, round=round_obj, candidate_email=email,
                expires_at=now - timedelta(days=1) if stage == "expired" else now + timedelta(days=7),
            )
            invite_status = OrgCandidateInvite.Status.PENDING
            if stage not in ("pending", "expired"):
                invite.session = self._session(round_obj, email, stage, extra, now)
                invite_status = (
                    OrgCandidateInvite.Status.STARTED if stage == "live" else OrgCandidateInvite.Status.COMPLETED
                )
            elif stage == "expired":
                invite_status = OrgCandidateInvite.Status.EXPIRED
            invite.status = invite_status
            invite.save(update_fields=["session", "status"])
            OrgCandidateInvite.objects.filter(pk=invite.pk).update(created_at=invited_at)
        # A few hiring calls already made, so the Decision column and the
        # shortlist CSV have something in them.
        for name, decision in DEMO_DECISIONS.items():
            OrgCandidateInvite.objects.filter(
                organization=organization, candidate_email=f"{name}@{DEMO_DOMAIN}",
            ).update(decision=decision, decided_by=admin)
        return len(INVITES)

    def _session(self, round_obj, email, stage, extra, now):
        candidate = User(username=email.split("@")[0], email=email, is_email_verified=True)
        candidate.set_unusable_password()
        candidate.save()
        minutes, seconds = extra["minutes"]
        spent = timedelta(minutes=minutes, seconds=seconds)
        live = stage == "live"
        ended_at = None if live else now - timedelta(hours=2)
        started_at = (now - spent) if live else ended_at - spent

        session = InterviewSession.objects.create(
            user=candidate, round=round_obj, duration_minutes=45,
            status={
                "live": InterviewSession.Status.IN_PROGRESS,
                "finished": InterviewSession.Status.COMPLETED,
            }.get(stage, InterviewSession.Status.SCORING),
            deadline_at=started_at + timedelta(minutes=45),
        )
        fields = dict(started_at=started_at)
        if not live:
            fields.update(ended_at=ended_at, end_reason=extra["end"],
                          time_expired=extra["end"] == InterviewSession.EndReason.TIME_EXPIRED)
        if stage == "scoring":
            # Far enough ahead that the list's stalled-scoring rescue leaves it alone.
            fields.update(scoring_available_at=now + timedelta(days=365))
        if stage == "scoring_failed":
            fields.update(scoring_error="The AI grader returned an invalid response. Retry the assessment.")
        if stage == "finished":
            fields.update(**self._assessment(round_obj, extra["scores"]))
        InterviewSession.objects.filter(pk=session.pk).update(**fields)
        return session

    def _assessment(self, round_obj, dimensions):
        communication, technical, problem_solving = dimensions
        questions = list(round_obj.questions.order_by("id"))
        results = []
        for index, question in enumerate(questions):
            score = max(0, min(10, technical - index))
            results.append(dict(
                index=index, question=question.question_text, type=question.question_type,
                status="answered", score=score, tags=_tags_for(question.question_text),
                covered="Explained the main idea clearly with a concrete example." if score >= 6
                else "Gave a partial answer.",
                missed="" if score >= 8 else "Did not discuss trade-offs or edge cases.",
                key_points=[
                    {"point": "States the core concept correctly", "covered": True},
                    {"point": "Gives a concrete example", "covered": score >= 6},
                    {"point": "Discusses trade-offs or edge cases", "covered": score >= 8},
                ],
            ))
        overall = round(sum(r["score"] for r in results) / len(results), 1) if results else 0
        return dict(
            scores=dict(overall=overall, communication=communication, technical=technical,
                        problem_solving=problem_solving),
            feedback=(
                "Clear communicator with solid fundamentals. Answers were structured and backed by examples; "
                "the weakest area was reasoning about trade-offs under load."
                if overall >= 7 else
                "Knows the basics but answers stayed high level. Probe deeper on edge cases before moving forward."
            ),
            insights=dict(
                questions=results,
                evidence=["I'd put a cache in front of the lookups and invalidate on write.",
                          "First I'd check EXPLAIN to see whether it's doing a sequential scan."],
                topics=[
                    {"name": "Fundamentals", "score": technical, "note": "Core concepts explained correctly."},
                    {"name": "Trade-offs", "score": max(0, problem_solving - 2), "note": "Rarely compared alternatives."},
                ],
                improvement_areas=[
                    {"area": "Trade-offs", "suggestion": "Compare at least two approaches before choosing one."},
                ],
            ),
        )
