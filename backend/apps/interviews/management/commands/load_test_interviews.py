"""Exercise the interview APIs on an isolated, disposable PostgreSQL database."""

import asyncio
from collections import Counter
from contextlib import AsyncExitStack
from datetime import timedelta
from time import perf_counter
from urllib.parse import urlsplit
from uuid import uuid4

import httpx
from django.contrib.auth import get_user_model
from django.contrib.auth.hashers import make_password
from django.core.management.base import BaseCommand, CommandError
from django.db import connection
from django.utils import timezone
from rest_framework_simplejwt.tokens import AccessToken

from apps.companies.models import Company, InterviewQuestion, Role, Round
from apps.enterprise.models import Organization, OrgCandidateInvite
from apps.interviews.models import InterviewSession


class Command(BaseCommand):
    help = "Benchmark the enterprise interview API on a disposable interviewx_load database."

    def add_arguments(self, parser):
        parser.add_argument("--url", action="append", required=True)
        parser.add_argument("--candidates", type=int, default=1000)
        parser.add_argument("--grade-timeout", type=int, default=0)

    def handle(self, *args, **options):
        if connection.settings_dict["NAME"] != "interviewx_load":
            raise CommandError("This benchmark requires a disposable database named interviewx_load.")
        urls = [url.rstrip("/") for url in options["url"]]
        for url in urls:
            parsed = urlsplit(url)
            host = parsed.hostname or ""
            if (
                parsed.scheme != "http"
                or not (host in {"localhost", "127.0.0.1"} or host.startswith("interviewx-load-web-") and "." not in host)
                or parsed.path or parsed.query or parsed.fragment or parsed.username
            ):
                raise CommandError("Use a loopback URL or an interviewx-load-web-* container.")
        count = options["candidates"]
        if not 1 <= count <= 2000:
            raise CommandError("Candidate count must be between 1 and 2,000.")
        invites = self._seed(count)
        started = perf_counter()
        results = asyncio.run(self._exercise(urls, invites))
        elapsed = perf_counter() - started
        session_ids = []
        failures = []
        latencies = {stage: [] for stage in ("start", "answer", "replay", "end", "status")}
        for result in results:
            if isinstance(result, Exception):
                failures.append(str(result))
                continue
            session_id, timings = result
            session_ids.append(session_id)
            for stage, seconds in timings.items():
                latencies[stage].append(seconds)
        self.stdout.write(f"{len(session_ids)}/{count} completed API flow in {elapsed:.2f}s; errors={len(failures)}")
        for stage, values in latencies.items():
            if values:
                values.sort()
                p95 = values[int((len(values) - 1) * 0.95)]
                self.stdout.write(f"{stage}: p95={p95:.3f}s max={max(values):.3f}s")
        if failures:
            counts = dict(Counter(failures))
            raise CommandError(f"API failures: {counts}")

        sessions = InterviewSession.objects.filter(pk__in=session_ids)
        if sessions.filter(status__in=["scoring", "completed"]).count() != count:
            raise CommandError("Some candidate submissions were not durably queued.")
        if options["grade_timeout"]:
            self._wait_for_grades(sessions, count, options["grade_timeout"])

    def _wait_for_grades(self, sessions, count, limit):
        import time

        deadline = perf_counter() + limit
        while perf_counter() < deadline:
            completed = sessions.filter(status="completed").count()
            if completed == count:
                self.stdout.write(f"{count} assessments graded and persisted.")
                return
            failed = sessions.exclude(scoring_error="").count()
            if failed:
                raise CommandError(f"{failed} assessments failed grading.")
            time.sleep(1)
        raise CommandError(f"Timed out waiting for assessment grading ({completed}/{count}).")

    @staticmethod
    def _seed(count):
        run = uuid4().hex[:10]
        now = timezone.now()
        organization = Organization.objects.create(
            name=f"Interview benchmark {run}", contact_email=f"recruiter-{run}@example.invalid",
            contract_ends=now + timedelta(days=1), candidate_quota=count, candidates_used=count,
        )
        company = Company.objects.create(organization=organization, name=f"Benchmark {run}", kind="enterprise")
        role = Role.objects.create(company=company, title="Engineer")
        round_obj = Round.objects.create(role=role, title="Interview benchmark")
        InterviewQuestion.objects.bulk_create([
            InterviewQuestion(round=round_obj, question_type="other", question_text="How would you index a database lookup?"),
            InterviewQuestion(round=round_obj, question_type="other", question_text="How would you measure the impact?"),
        ])
        user_model = get_user_model()
        users = user_model.objects.bulk_create([
            user_model(
                username=f"load-{run}-{index}", email=f"load-{run}-{index}@example.invalid",
                is_email_verified=True, password=make_password(None),
            )
            for index in range(count)
        ], batch_size=250)
        invites = OrgCandidateInvite.objects.bulk_create([
            OrgCandidateInvite(organization=organization, round=round_obj, candidate_email=user.email,
                               expires_at=now + timedelta(hours=1))
            for user in users
        ], batch_size=250)
        return [(str(AccessToken.for_user(user)), invite.token) for user, invite in zip(users, invites)]

    @staticmethod
    async def _exercise(urls, invites):
        # A few dozen candidates per client approximates separate browsers
        # without bottlenecking the benchmark on one enormous HTTP pool.
        limits = httpx.Limits(max_connections=32)
        async with AsyncExitStack() as stack:
            clients = [
                await stack.enter_async_context(httpx.AsyncClient(limits=limits, timeout=45, trust_env=False))
                for _ in range((len(invites) + 31) // 32)
            ]
            async def candidate(index, access, invite):
                timings = {}
                base = urls[index % len(urls)]
                client = clients[index // 32]
                headers = {"Authorization": f"Bearer {access}"}

                async def request(stage, method, path, codes, body=None):
                    started = perf_counter()
                    target = urls[(index + 1) % len(urls)] if stage == "replay" else base
                    try:
                        response = await client.request(method, target + path, headers=headers, json=body)
                    except httpx.HTTPError as exc:
                        raise RuntimeError(f"{stage} {type(exc).__name__}") from exc
                    timings[stage] = perf_counter() - started
                    if response.status_code not in codes:
                        raise RuntimeError(f"{stage} HTTP {response.status_code}")
                    return response.json()

                opened = await request("start", "POST", f"/api/enterprise/invites/{invite}/start/", {201})
                prefix = f"/api/interviews/{opened['session_id']}"
                payload = {
                    "message": "I would add a composite index for this query.",
                    "turn_id": str(uuid4()), "expected_version": opened["version"],
                }
                first = await request("answer", "POST", prefix + "/chat/", {200}, payload)
                replay = await request("replay", "POST", prefix + "/chat/", {200}, payload)
                if first != replay or first["version"] != 3:
                    raise RuntimeError("The candidate answer was not idempotent.")
                ended = await request("end", "POST", prefix + "/end/", {200, 202})
                if ended["scores"] or ended["feedback"] or ended["transcript"]:
                    raise RuntimeError("Private assessment fields were returned to the candidate.")
                status = await request("status", "GET", prefix + "/status/", {200})
                if status["status"] not in {"scoring", "completed"}:
                    raise RuntimeError("The assessment did not enter the grading queue.")
                return opened["session_id"], timings

            return await asyncio.gather(*(
                candidate(index, token, invite) for index, (token, invite) in enumerate(invites)
            ), return_exceptions=True)
