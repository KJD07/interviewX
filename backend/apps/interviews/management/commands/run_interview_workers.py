import logging
import signal
from concurrent.futures import ThreadPoolExecutor
from threading import Event

from django.core.management.base import BaseCommand, CommandError
from django.db import close_old_connections, connection

from apps.companies.rubrics import generate_next_rubrics
from apps.enterprise.emails import deliver_next_invite
from apps.interviews.scoring import abandon_unbegun_interviews, expire_due_interviews, run_scoring_job, scoring_runs_inline

logger = logging.getLogger(__name__)


class Command(BaseCommand):
    help = "Expire and abandon interviews, grade submissions, deliver queued invitations, and prepare question rubrics."

    def add_arguments(self, parser):
        parser.add_argument("--concurrency", type=int, default=8)
        parser.add_argument("--once", action="store_true", help="Drain ready jobs and exit.")

    def handle(self, *args, **options):
        concurrency = options["concurrency"]
        if not 1 <= concurrency <= 64:
            raise CommandError("Concurrency must be between 1 and 64.")
        if not connection.features.has_select_for_update_skip_locked:
            raise CommandError("Interview workers require a database with SKIP LOCKED support.")
        if scoring_runs_inline():
            raise CommandError("Set INTERVIEW_SCORING_SYNC=false to use background workers.")

        if options["once"]:
            while expire_due_interviews():
                pass
            while abandon_unbegun_interviews():
                pass
            while deliver_next_invite():
                close_old_connections()
            while run_scoring_job():
                close_old_connections()
            while generate_next_rubrics():
                close_old_connections()
            return

        stop = Event()
        signal.signal(signal.SIGTERM, lambda *_: stop.set())
        signal.signal(signal.SIGINT, lambda *_: stop.set())

        def work(job, delay, *, delay_after_success=False):
            while not stop.is_set():
                close_old_connections()
                try:
                    if job() and not delay_after_success:
                        continue
                except Exception:
                    logger.exception("Interview worker operation failed")
                stop.wait(delay)
            close_old_connections()

        self.stdout.write(f"Interview grading worker started with {concurrency} slots.")
        with ThreadPoolExecutor(max_workers=concurrency + 4) as pool:
            pool.submit(work, expire_due_interviews, 5)
            pool.submit(work, abandon_unbegun_interviews, 60)
            pool.submit(work, deliver_next_invite, 1, delay_after_success=True)
            pool.submit(work, generate_next_rubrics, 5)
            for _ in range(concurrency):
                pool.submit(work, run_scoring_job, 1)
            stop.wait()
