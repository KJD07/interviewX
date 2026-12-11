"""Topic tags and answer checklists for interview questions.

Recruiters (and the seed banks) only supply a question and, optionally, an
ideal answer. The interview worker turns each approved question into 1-3
topic tags and 2-5 key points with one model call per small batch, and
stores them on the question. Interviews snapshot them with the question plan;
the grader marks each key point covered or not, and the tags let later
weak-topic rollups group questions across banks.
"""

import json
import logging
import re
from collections import Counter
from datetime import timedelta

from django.db import transaction
from django.db.models import Q
from django.utils import timezone

from core.openrouter_client import build_rubric_prompt, chat_completion

from .models import InterviewQuestion

logger = logging.getLogger(__name__)

BATCH_SIZE = 8
MAX_ATTEMPTS = 4
LEASE = timedelta(minutes=10)
MAX_TAGS = 3
MAX_POINTS = 5
MAX_TAG_CHARS = 40
MAX_POINT_CHARS = 160
KNOWN_TAG_LIMIT = 150
GENERIC_TAGS = {
    "technical", "interview", "general", "other", "behavioral", "behavioural", "coding",
    "core concepts", "concepts", "fundamentals", "basics", "best practices", "general knowledge", "theory",
}


def _clean(text, limit):
    return re.sub(r"\s+", " ", text).strip()[:limit].strip() if isinstance(text, str) else ""


def tag_key(tag):
    """Spelling-insensitive identity of a tag: "Concurrency Controls" and
    "concurrency control" are the same topic."""
    words = re.findall(r"[a-z0-9+#]+", tag.casefold())
    return " ".join(word[:-1] if len(word) > 3 and word.endswith("s") and not word.endswith("ss") else word for word in words)


GENERIC_KEYS = {tag_key(tag) for tag in GENERIC_TAGS}


def known_tags():
    """Tags already in use, most common first, so new questions reuse them."""
    counts = Counter()
    ready = InterviewQuestion.objects.filter(rubric_status=InterviewQuestion.RubricStatus.READY)
    for tags in ready.values_list("topic_tags", flat=True).iterator():
        counts.update(tag for tag in tags or [] if isinstance(tag, str) and tag_key(tag) not in GENERIC_KEYS)
    return [tag for tag, _ in counts.most_common(KNOWN_TAG_LIMIT)]


def clean_tags(raw, canonical, round_title=""):
    """1-3 short, distinct tags, spelled like an existing tag when one matches.

    Broad labels are dropped. The round's own title (often a section name
    like "Views, Serializers & Auth") is dropped only when the question has
    more specific tags; a "Dynamic Programming" round's question may well be
    about exactly that.
    """
    if not isinstance(raw, list):
        return []
    tags = []
    for item in raw:
        tag = _clean(item, MAX_TAG_CHARS)
        key = tag_key(tag)
        if not key or key in GENERIC_KEYS or key in {tag_key(t) for t in tags}:
            continue
        tags.append(canonical.get(key, tag))
    specific = [tag for tag in tags if tag_key(tag) != tag_key(round_title)]
    return (specific or tags)[:MAX_TAGS]


def clean_points(raw):
    if not isinstance(raw, list):
        return []
    points = []
    for item in raw:
        point = _clean(item, MAX_POINT_CHARS)
        if point and point.casefold() not in {p.casefold() for p in points}:
            points.append(point)
        if len(points) == MAX_POINTS:
            break
    return points


def _claim(batch_size):
    """Lease a batch of approved questions that still need a rubric."""
    now = timezone.now()
    with transaction.atomic():
        rows = list(
            InterviewQuestion.objects.select_for_update(skip_locked=True, of=("self",))
            .select_related("round__role")
            .filter(
                status=InterviewQuestion.Status.APPROVED,
                rubric_status=InterviewQuestion.RubricStatus.PENDING,
            )
            .filter(Q(rubric_available_at__isnull=True) | Q(rubric_available_at__lte=now))
            .exclude(question_text="")
            .order_by("pk")[:batch_size]
        )
        if rows:
            InterviewQuestion.objects.filter(pk__in=[row.pk for row in rows]).update(rubric_available_at=now + LEASE)
    return rows


def _mark_failed_attempt(rows):
    """Back off and retry later; give up after MAX_ATTEMPTS."""
    now = timezone.now()
    for row in rows:
        attempts = row.rubric_attempts + 1
        fields = {"rubric_attempts": attempts}
        if attempts >= MAX_ATTEMPTS:
            fields["rubric_status"] = InterviewQuestion.RubricStatus.FAILED
        else:
            fields["rubric_available_at"] = now + timedelta(minutes=2 ** attempts)
        # Only touch the row if nobody edited it meanwhile (an edit resets it to attempt 0).
        InterviewQuestion.objects.filter(
            pk=row.pk, rubric_status=InterviewQuestion.RubricStatus.PENDING, rubric_attempts=row.rubric_attempts,
        ).update(**fields)


def generate_next_rubrics(batch_size=BATCH_SIZE):
    """Generate tags and key points for one batch. Returns True if it did work."""
    rows = _claim(batch_size)
    if not rows:
        return False

    tags_in_use = known_tags()
    canonical = {}
    for tag in tags_in_use:  # most common spelling wins
        canonical.setdefault(tag_key(tag), tag)
    record = [
        {
            "id": row.pk,
            "role": row.round.role.title if row.round else "",
            "round": row.round.title if row.round else "",
            "type": row.question_type,
            "question": row.question_text,
            "ideal_answer": row.ideal_answer,
        }
        for row in rows
    ]
    try:
        raw = chat_completion(
            build_rubric_prompt(record, tags_in_use), max_tokens=300 * len(rows) + 200, temperature=0, json_object=True,
        )
        result = json.loads(raw.strip().removeprefix("```json").removeprefix("```").removesuffix("```").strip())
        entries = result.get("questions") if isinstance(result, dict) else None
        if not isinstance(entries, list):
            raise ValueError("Invalid rubric result")
    except Exception as exc:
        logger.warning("Question rubric generation failed: questions=%s error=%s", len(rows), type(exc).__name__)
        _mark_failed_attempt(rows)
        return True

    by_id = {entry.get("id"): entry for entry in entries if isinstance(entry, dict)}
    missing = []
    for row in rows:
        entry = by_id.get(row.pk) or {}
        tags = clean_tags(entry.get("tags"), canonical, row.round.title if row.round else "")
        points = clean_points(entry.get("points"))
        if not tags or len(points) < 2:
            missing.append(row)
            continue
        for tag in tags:
            canonical.setdefault(tag_key(tag), tag)
        # Skip the write if the question was edited after it was claimed.
        InterviewQuestion.objects.filter(
            pk=row.pk, rubric_status=InterviewQuestion.RubricStatus.PENDING,
            question_text=row.question_text, question_type=row.question_type, ideal_answer=row.ideal_answer,
        ).update(
            topic_tags=tags, rubric_points=points,
            rubric_status=InterviewQuestion.RubricStatus.READY, rubric_available_at=None,
        )
    if missing:
        _mark_failed_attempt(missing)
    return True
