import json

from django.core.management.base import BaseCommand, CommandError

from apps.interviews.calibration import (
    MAX_MEAN_ERROR,
    MIN_POINT_AGREEMENT,
    MIN_WRONG_CLAIM_ACCURACY,
    load_cases,
    run_calibration,
)


class Command(BaseCommand):
    help = (
        "Re-grade the hand-graded answers in apps/interviews/calibration_set.json with the real "
        "model and fail if scores, key-point checks or wrong-claim flags drift from their targets. "
        "Calls OpenRouter (about a cent per run of the set); needs OPENROUTER_API_KEY, not the database."
    )
    # Grading needs no database, so skip checks that might reach for one.
    requires_system_checks = []

    def add_arguments(self, parser):
        parser.add_argument("--runs", type=int, default=3, help="Gradings per case; the median score is compared.")
        parser.add_argument("--case", action="append", default=[], help="Only this case id (repeatable).")
        parser.add_argument(
            "--workers", type=int, default=3,
            help="Gradings run at once. OpenRouter reserves credit per in-flight request, so keep this low on a small balance.",
        )
        parser.add_argument("--json", dest="json_path", help="Also write the full report to this file.")

    def handle(self, *args, **options):
        if not 1 <= options["runs"] <= 10:
            raise CommandError("--runs must be between 1 and 10.")
        cases = load_cases()
        if options["case"]:
            unknown = set(options["case"]) - {case["id"] for case in cases}
            if unknown:
                raise CommandError(f"Unknown case id(s): {', '.join(sorted(unknown))}")
            cases = [case for case in cases if case["id"] in options["case"]]

        self.stdout.write(f"Grading {len(cases)} case(s) x {options['runs']} run(s)...")
        result = run_calibration(cases, runs=options["runs"], workers=options["workers"])

        for case in result["cases"]:
            scores = ", ".join("err" if s is None else str(s) for s in case["scores"])
            status = self.style.SUCCESS("ok  ") if case["passed"] else self.style.ERROR("FAIL")
            median = "-" if case["median"] is None else case["median"]
            self.stdout.write(
                f"{status} {case['id']:<30} {case['mode']:<10} target {case['target']:>2}±{case['tolerance']}"
                f"  median {median!s:>4}  [{scores}]"
            )
            for mismatch in case["point_mismatches"]:
                want = "covered" if mismatch["expected"] else "not covered"
                self.stdout.write(f"       key point should be {want}: {mismatch['point']}")
            if case["wrong_claim_found"] is not None and case["wrong_claim_found"] != case["wrong_claim_expected"]:
                want = "a wrong claim" if case["wrong_claim_expected"] else "no wrong claim"
                self.stdout.write(f"       expected {want}")
            for error in case["errors"]:
                self.stdout.write(f"       grading failed: {error[:200]}")

        summary = result["summary"]
        self.stdout.write(
            f"\nMean score error {summary['mean_error']} (max {MAX_MEAN_ERROR}), "
            f"largest {summary['max_error']}; key point agreement {summary['point_agreement']} "
            f"(min {MIN_POINT_AGREEMENT}); wrong-claim accuracy {summary['wrong_claim_accuracy']} "
            f"(min {MIN_WRONG_CLAIM_ACCURACY})."
        )
        if options["json_path"]:
            with open(options["json_path"], "w") as handle:
                json.dump(result, handle, indent=2)
        if not summary["passed"]:
            raise CommandError("Grading calibration failed: " + "; ".join(summary["reasons"]))
        self.stdout.write(self.style.SUCCESS("Grading calibration passed."))
