from concurrent.futures import ThreadPoolExecutor
from threading import Barrier, Event
from unittest.mock import Mock, patch

from django.test import SimpleTestCase

from .management.commands import run_interview_workers as worker


class WorkerTests(SimpleTestCase):
    def test_one_idle_poll_for_all_slots(self):
        stop = Mock()
        stop.is_set.side_effect = [False, True]
        pool = Mock()
        with patch.object(worker, "_claim", return_value=None) as claim:
            worker._dispatch_grades(stop, pool, 8)
        claim.assert_called_once_with(None)
        pool.submit.assert_not_called()
        stop.wait.assert_called_once_with(3)

    def test_parallel_grades_and_exhausted_jobs_do_not_consume_extra_slots(self):
        # Both graders must start before either finishes. The third lease must
        # wait for a slot even though the executor itself has spare threads.
        barrier, stop = Barrier(2, timeout=5), Event()
        calls = iter([(), (1,), (2,), (3,)])
        completed = []

        def claim(_):
            item = next(calls)
            if item == (3,):
                stop.set()
                if not completed:
                    return None
            return item

        def grade(item):
            if item != (3,):
                barrier.wait()
            completed.append(item)

        with patch.object(worker, "_claim", side_effect=claim), patch.object(worker, "grade_claim", side_effect=grade):
            with ThreadPoolExecutor(max_workers=3) as pool:
                worker._dispatch_grades(stop, pool, 2)
        self.assertCountEqual(completed, [(1,), (2,), (3,)])
