"""Topic rollups from per-question grades.

Every graded question row in `InterviewSession.insights["questions"]` carries
the question's topic tags and score. These helpers group those scores by tag:
for a candidate across their practice interviews (what to practise next), and
for a recruiter across the candidates of one round (where candidates
struggle). Unreached questions are not evidence about a topic; a skipped one
counts as 0.
"""

from collections import Counter, defaultdict
from functools import reduce
from operator import or_

from django.db.models import Count, Q

from apps.companies.models import Company, InterviewQuestion
from apps.companies.rubrics import tag_key

# A topic is only rated once it has this many graded questions (candidate
# view) or candidates (recruiter view): one bad answer is not a weak topic.
MIN_EVIDENCE = 2
# Each older answer on a topic counts this much less than the next newer one.
RECENCY_DECAY = 0.7
WEAK_BELOW = 6.0
STRONG_FROM = 8.0
# A recruiter-side candidate is weak on a topic below this, matching the
# report's "Weak" verdict.
CANDIDATE_WEAK_BELOW = 5.0
MAX_MISSED_POINTS = 3
MAX_PRACTICE_SUGGESTIONS = 5
MAX_ROUND_TOPICS = 5


def _display_name(spellings):
    """The most used spelling of a tag; on a tie, a capitalised one."""
    return max(spellings.items(), key=lambda item: (item[1], item[0] != item[0].lower(), item[0]))[0]


def _graded_rows(session):
    for row in (session.insights or {}).get("questions") or []:
        if not isinstance(row, dict) or row.get("status") not in ("answered", "skipped"):
            continue
        if isinstance(row.get("score"), (int, float)):
            yield row


def _level(average, evidence):
    if evidence < MIN_EVIDENCE:
        return "early"
    if average < WEAK_BELOW:
        return "weak"
    if average >= STRONG_FROM:
        return "strong"
    return "ok"


def _recency_weighted(scores):
    """Mean of scores (oldest first) with newer ones weighing more."""
    weights = [RECENCY_DECAY ** (len(scores) - 1 - i) for i in range(len(scores))]
    return round(sum(s * w for s, w in zip(scores, weights)) / sum(weights), 1)


def _topic(name, scores, missed=(), variants=()):
    average = _recency_weighted(scores)
    return {
        "name": name,
        "average": average,
        "attempts": len(scores),
        "trend": scores[-3:],
        "level": _level(average, len(scores)),
        "missed_points": list(missed)[:MAX_MISSED_POINTS],
        "practice": None,
        "_variants": sorted(set(variants) | {name}),
    }


def _sort_weakest_first(topics):
    # Rated topics weakest first, then the ones with too little evidence.
    topics.sort(key=lambda t: (t["level"] == "early", t["average"], t["name"]))
    return topics


def candidate_topic_rollups(sessions):
    """Topics across a candidate's sessions (oldest first), weakest first.

    Sessions graded before questions carried tags fall back to the model's
    free-form topic list, so long-time users still see something.
    """
    scores = defaultdict(list)
    spellings = defaultdict(Counter)
    missed = defaultdict(list)
    for session in sessions:
        for row in _graded_rows(session):
            gaps = [kp["point"] for kp in row.get("key_points") or [] if isinstance(kp, dict) and not kp.get("covered")]
            for tag in row.get("tags") or []:
                if not isinstance(tag, str) or not tag_key(tag):
                    continue
                key = tag_key(tag)
                scores[key].append(row["score"])
                spellings[key][tag] += 1
                # What the latest checklist on this topic left unticked; older
                # gaps may have been covered since.
                if row.get("key_points"):
                    missed[key] = gaps

    if scores:
        return _sort_weakest_first([
            _topic(_display_name(spellings[key]), scores[key], missed[key], spellings[key])
            for key in scores
        ])

    legacy = defaultdict(list)
    for session in sessions:
        for item in (session.insights or {}).get("topics") or []:
            name = (item or {}).get("name") if isinstance(item, dict) else None
            score = (item or {}).get("score") if isinstance(item, dict) else None
            if isinstance(name, str) and name and isinstance(score, (int, float)):
                legacy[name].append(score)
    return _sort_weakest_first([_topic(name, values) for name, values in legacy.items()])


def attach_practice_rounds(topics, plan, practised_round_ids=()):
    """Suggest a practice round for each of the weakest topics.

    Picks, among practice rounds the user's plan can open, the one with the
    most questions on that topic, preferring rounds the user has practised
    least.
    """
    practised = Counter(practised_round_ids)
    wanted = [t for t in topics if t["level"] in ("weak", "early") and t["average"] < WEAK_BELOW]
    for topic in wanted[:MAX_PRACTICE_SUGGESTIONS]:
        matches = reduce(or_, (Q(topic_tags__contains=[variant]) for variant in topic["_variants"]))
        rows = (
            InterviewQuestion.objects.filter(
                matches,
                status=InterviewQuestion.Status.APPROVED,
                rubric_status=InterviewQuestion.RubricStatus.READY,
                round__role__company__organization__isnull=True,
            )
            .exclude(round__role__company__kind=Company.Kind.ENTERPRISE)
            .values(
                "round_id", "round__title", "round__role__title",
                "round__role__company__name", "round__role__company__kind", "round__role__company__is_free",
            )
            .annotate(matching=Count("id"))
        )
        candidates = [
            row for row in rows
            if Company(kind=row["round__role__company__kind"], is_free=row["round__role__company__is_free"]).is_accessible_by(plan)
        ]
        if not candidates:
            continue
        best = min(candidates, key=lambda row: (-row["matching"], practised[row["round_id"]], row["round_id"]))
        topic["practice"] = {
            "round_id": best["round_id"],
            "round": best["round__title"],
            "role": best["round__role__title"],
            "company": best["round__role__company__name"],
            "kind": best["round__role__company__kind"],
        }
    return topics


def public_topics(topics):
    return [{key: value for key, value in topic.items() if not key.startswith("_")} for topic in topics]


def round_topic_rollups(sessions):
    """Per round, the topics its candidates score lowest on.

    Each candidate's score on a topic is the mean of their questions on it;
    a topic is listed once MIN_EVIDENCE candidates have been graded on it.
    """
    rounds = {}
    for session in sessions:
        per_topic = defaultdict(list)
        spellings = defaultdict(Counter)
        for row in _graded_rows(session):
            for tag in row.get("tags") or []:
                if isinstance(tag, str) and tag_key(tag):
                    per_topic[tag_key(tag)].append(row["score"])
                    spellings[tag_key(tag)][tag] += 1
        if not per_topic:
            continue
        entry = rounds.setdefault(session.round_id, {
            "round_id": session.round_id,
            "role": session.round.role.title,
            "round": session.round.title,
            "candidates": 0,
            "_topics": defaultdict(list),
            "_names": defaultdict(Counter),
        })
        entry["candidates"] += 1
        for key, values in per_topic.items():
            entry["_topics"][key].append(sum(values) / len(values))
            entry["_names"][key].update(spellings[key])

    result = []
    for entry in rounds.values():
        topics = []
        for key, values in entry.pop("_topics").items():
            if len(values) < MIN_EVIDENCE:
                continue
            topics.append({
                "name": _display_name(entry["_names"][key]),
                "average": round(sum(values) / len(values), 1),
                "candidates": len(values),
                "weak": sum(value < CANDIDATE_WEAK_BELOW for value in values),
            })
        entry.pop("_names")
        if topics:
            topics.sort(key=lambda t: (t["average"], t["name"]))
            entry["topics"] = topics[:MAX_ROUND_TOPICS]
            result.append(entry)
    result.sort(key=lambda r: (-r["candidates"], r["role"], r["round"]))
    return result
