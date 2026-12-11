"""Grading calibration: re-grade hand-graded answers and measure drift.

`calibration_set.json` holds one-question interviews whose score, covered key
points and wrong-claim flag were set by a person. `run_calibration` grades
each case with the real model through `grade_interview` (the same code path
as production, without the database), several times, and compares the
median score and the majority checklist with those targets.

Run it with `manage.py calibrate_grading` whenever the grading prompt, the
model or the validation around them changes. It costs about a cent per run
of the whole set.
"""

import json
import statistics
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

CASES_PATH = Path(__file__).with_name("calibration_set.json")
MODES = {"practice", "assessment"}
QUESTION_TYPES = {"mcq", "coding", "system_design", "behavioral", "other"}

# The whole set passes only if every case's median score is within its
# tolerance of the target and these aggregate checks hold.
MAX_MEAN_ERROR = 1.0
MIN_POINT_AGREEMENT = 0.8
MIN_WRONG_CLAIM_ACCURACY = 0.9


def load_cases(path=CASES_PATH):
    data = json.loads(Path(path).read_text())
    cases = data["cases"]
    problems = validate_cases(cases)
    if problems:
        raise ValueError("Invalid calibration set:\n" + "\n".join(problems))
    return cases


def validate_cases(cases):
    problems, seen = [], set()
    for number, case in enumerate(cases):
        name = case.get("id") or f"case #{number}"
        if name in seen:
            problems.append(f"{name}: duplicate id")
        seen.add(name)
        if case.get("mode") not in MODES:
            problems.append(f"{name}: mode must be one of {sorted(MODES)}")
        question = case.get("question") or {}
        if not question.get("text") or question.get("type") not in QUESTION_TYPES:
            problems.append(f"{name}: question needs text and a valid type")
        points = question.get("key_points") or []
        if not 2 <= len(points) <= 5:
            problems.append(f"{name}: needs 2 to 5 key points")
        answers = case.get("answers") or []
        if not answers or not all(
            isinstance(a, str) and a.strip() or isinstance(a, dict) and a.get("follow_up") and a.get("answer")
            for a in answers
        ):
            problems.append(f"{name}: answers must be strings or {{follow_up, answer}} objects")
        expected = case.get("expected") or {}
        score, tolerance = expected.get("score"), expected.get("tolerance", 1)
        if type(score) is not int or not 0 <= score <= 10 or type(tolerance) is not int or tolerance < 0:
            problems.append(f"{name}: expected score must be an integer 0-10 with an integer tolerance")
        covered, unsure = expected.get("covered", []), expected.get("unsure_points", [])
        if not all(type(i) is int and 0 <= i < len(points) for i in [*covered, *unsure]) or set(covered) & set(unsure):
            problems.append(f"{name}: covered/unsure_points must be distinct key point indices")
        if type(expected.get("wrong_claim")) is not bool:
            problems.append(f"{name}: expected wrong_claim must be true or false")
    return problems


def interview_for(case):
    """The question plan and transcript `grade_interview` takes for a case."""
    question = case["question"]
    plan = [{
        "question_text": question["text"],
        "question_type": question["type"],
        "ideal_answer": question.get("ideal_answer", ""),
        "rubric_points": question["key_points"],
        "topic_tags": question.get("tags", []),
    }]
    transcript = [{"role": "ai", "question": 0, "text": question["text"]}]
    for answer in case["answers"]:
        if isinstance(answer, dict):
            transcript.append({"role": "ai", "for_question": 0, "kind": "follow_up", "text": answer["follow_up"]})
            answer = answer["answer"]
        transcript.append({"role": "user", "question": 0, "kind": "answer", "text": answer})
    return plan, transcript


def grade_once(case):
    """One grading of a case: (score, covered point indices, wrong claim?)."""
    from .views import grade_interview

    plan, transcript = interview_for(case)
    result = grade_interview(
        questions=plan,
        transcript=transcript,
        company_name="Calibration",
        role_title=case.get("role", "Engineer"),
        round_title=case.get("round", "Interview"),
        assessment=case["mode"] == "assessment",
        detailed=True,
    )
    row = result["insights"]["questions"][0]
    if row["status"] != "answered":
        raise ValueError(f"question graded as {row['status']}")
    covered = {i for i, point in enumerate(row.get("key_points") or []) if point["covered"]}
    return row["score"], covered, bool(row.get("wrong"))


def _attempt(case):
    try:
        return grade_once(case), None
    except Exception as exc:  # a failed grading is a result, not a crash
        return None, f"{type(exc).__name__}: {exc}"


def evaluate(case, attempts):
    """Compare a case's gradings (from `_attempt`) with its targets."""
    expected = case["expected"]
    graded = [result for result, _ in attempts if result is not None]
    errors = [error for _, error in attempts if error]
    report = {
        "id": case["id"],
        "mode": case["mode"],
        "target": expected["score"],
        "tolerance": expected.get("tolerance", 1),
        "scores": [result[0] if result else None for result, _ in attempts],
        "errors": errors,
        "median": None,
        "error": None,
        "passed": False,
        "point_mismatches": [],
        "points_checked": 0,
        "wrong_claim_expected": expected["wrong_claim"],
        "wrong_claim_found": None,
    }
    if not graded:
        return report

    median = statistics.median(score for score, _, _ in graded)
    report["median"] = median
    report["error"] = round(abs(median - expected["score"]), 2)
    report["passed"] = report["error"] <= report["tolerance"]

    # A point counts as covered, and a wrong claim as found, when most gradings say so.
    majority = len(graded) / 2
    unsure = set(expected.get("unsure_points", []))
    want = set(expected.get("covered", []))
    points = case["question"]["key_points"]
    for index, point in enumerate(points):
        if index in unsure:
            continue
        report["points_checked"] += 1
        got = sum(index in covered for _, covered, _ in graded) > majority
        if got != (index in want):
            report["point_mismatches"].append({"point": point, "expected": index in want, "got": got})
    report["wrong_claim_found"] = sum(wrong for _, _, wrong in graded) > majority
    return report


def summarise(reports):
    graded = [r for r in reports if r["median"] is not None]
    checked = sum(r["points_checked"] for r in graded)
    mismatched = sum(len(r["point_mismatches"]) for r in graded)
    wrong_right = sum(r["wrong_claim_found"] == r["wrong_claim_expected"] for r in graded)
    summary = {
        "cases": len(reports),
        "failed": [r["id"] for r in reports if not r["passed"]],
        "mean_error": round(statistics.mean(r["error"] for r in graded), 2) if graded else None,
        "max_error": max((r["error"] for r in graded), default=None),
        "point_agreement": round(1 - mismatched / checked, 3) if checked else None,
        "wrong_claim_accuracy": round(wrong_right / len(graded), 3) if graded else None,
        "reasons": [],
    }
    if summary["failed"]:
        summary["reasons"].append(f"{len(summary['failed'])} case(s) outside tolerance or not graded")
    if summary["mean_error"] is not None and summary["mean_error"] > MAX_MEAN_ERROR:
        summary["reasons"].append(f"mean score error {summary['mean_error']} > {MAX_MEAN_ERROR}")
    if summary["point_agreement"] is not None and summary["point_agreement"] < MIN_POINT_AGREEMENT:
        summary["reasons"].append(f"key point agreement {summary['point_agreement']} < {MIN_POINT_AGREEMENT}")
    if summary["wrong_claim_accuracy"] is not None and summary["wrong_claim_accuracy"] < MIN_WRONG_CLAIM_ACCURACY:
        summary["reasons"].append(f"wrong-claim accuracy {summary['wrong_claim_accuracy']} < {MIN_WRONG_CLAIM_ACCURACY}")
    summary["passed"] = not summary["reasons"]
    return summary


def run_calibration(cases, *, runs=3, workers=3):
    """Grade every case `runs` times in parallel and compare with the targets."""
    jobs = [case for case in cases for _ in range(runs)]
    with ThreadPoolExecutor(max_workers=max(1, workers)) as pool:
        attempts = list(pool.map(_attempt, jobs))
    reports = [evaluate(case, attempts[i * runs:(i + 1) * runs]) for i, case in enumerate(cases)]
    return {"cases": reports, "summary": summarise(reports)}
