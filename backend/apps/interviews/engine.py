"""Server-owned questions and workspace instructions for live interviews."""

import re

from apps.companies.models import InterviewQuestion, Round

MAX_QUESTIONS = 16
# Interviewer turns allowed per question before the server moves on
# regardless of what the model picks (practice and enterprise alike).
MAX_FOLLOW_UPS = 2
MAX_CLARIFICATIONS = 3
# What the interview page sends when the candidate stays silent for the whole
# answer window in voice mode. The first silence on a question gets a firm
# nudge; after MAX_NUDGES the server moves on, like a real interviewer would.
NO_RESPONSE_MESSAGE = "(No response)"
MAX_NUDGES = 1
NUDGE_TEXT = (
    "I didn't hear an answer. Take a moment if you need to, but I do need a response here. "
    "Walk me through your thinking, even if it's incomplete."
)
MOVE_ON_TEXT = "We'll leave that one there and move on."
FALLBACK_CLARIFICATION = (
    "Good question. Where the question doesn't say, state the assumption you'd make "
    "and answer based on it. Take it from there whenever you're ready."
)
_CLARIFYING_START = re.compile(
    r"^(sorry[, ]+)?(can|could|would|will|do|does|is|are|should|what|which|how|when|where|who|why)\b"
    r"|^(repeat|clarify|rephrase)\b|\b(repeat the question|what do you mean|didn'?t (get|understand))\b",
    re.IGNORECASE,
)
MAX_QUESTION_CHARS = 4000
MAX_RUBRIC_CHARS = 3500
MAX_STARTER_CODE_CHARS = 4000

PRACTICE_QUESTIONS = {
    Round.RoundType.TECHNICAL: [
        "Describe a technical problem you solved recently. How did you choose your approach?",
        "How did you validate your solution and handle edge cases?",
        "What trade-offs would you revisit if the problem grew tenfold?",
    ],
    Round.RoundType.BEHAVIORAL: [
        "Tell me about a time you disagreed with a teammate. How did you handle it?",
        "Describe a setback you were responsible for. What did you change afterward?",
        "Tell me about a project with unclear requirements. How did you decide what to deliver?",
    ],
    Round.RoundType.HR: [
        "What interests you about this role, and which experience has prepared you for it?",
        "Describe the type of team environment in which you do your best work.",
        "Tell me about a recent skill you decided to develop and how you applied it.",
    ],
    Round.RoundType.SYSTEM_DESIGN: [
        "Design a notification service for a web application. It should deliver email and in-app notifications. State your assumptions about traffic, reliability, and latency.",
        "Explain how you would detect and recover from failed deliveries.",
    ],
}


def build_question_plan(round_obj, *, allow_fallback=True):
    questions = round_obj.questions.filter(
        status=InterviewQuestion.Status.APPROVED,
    ).exclude(question_text="").order_by("pk").values(
        "question_text", "question_type", "starter_code", "language", "ideal_answer",
        "topic_tags", "rubric_points",
    )[:MAX_QUESTIONS]
    plan = []
    for question in questions:
        if not question["question_text"].strip():
            continue
        plan.append({
            **question,
            "question_text": question["question_text"].strip()[:MAX_QUESTION_CHARS],
            "starter_code": question["starter_code"][:MAX_STARTER_CODE_CHARS],
            "ideal_answer": question["ideal_answer"][:MAX_RUBRIC_CHARS],
        })
    if plan or not allow_fallback:
        return plan
    questions = PRACTICE_QUESTIONS.get(round_obj.round_type, PRACTICE_QUESTIONS[Round.RoundType.TECHNICAL])
    return [
        {
            "question_text": question,
            "question_type": "system_design" if index == 0 and round_obj.round_type == Round.RoundType.SYSTEM_DESIGN else "other",
            "ideal_answer": "",
        }
        for index, question in enumerate(questions)
    ]


def opening_turn(round_obj, question, ts):
    turn = question_turn(question, 0, ts)
    turn["text"] = f"Hi, I'm Alex. Welcome to the {round_obj.title} interview.\n\n{turn['text']}"
    return turn


def question_turn(question, index, ts):
    turn = {"role": "ai", "text": question["question_text"], "ts": ts, "question": index}
    kind = question["question_type"]
    if kind == "coding":
        turn["workspace"] = {
            "type": kind,
            "language": question.get("language") or "javascript",
            "starter_code": question.get("starter_code") or "",
        }
    elif kind == "system_design":
        turn["workspace"] = {"type": kind}
    return turn


def current_workspace(transcript):
    for turn in reversed(transcript):
        workspace = turn.get("workspace")
        if turn.get("role") == "ai":
            if workspace:
                return workspace
            if "question" in turn:
                return None
        elif (workspace and not workspace.get("draft")) or turn.get("kind") == "skip":
            return None
    return None


def response_for_turn(turn, version):
    return {
        "ai_message": turn["text"],
        "open_workspace": turn.get("workspace"),
        "finished": turn.get("finished", False),
        "version": version,
    }


def question_thread(transcript, index):
    """The turns that belong to question `index`: the question, the candidate's
    turns on it, and the interviewer's follow-ups and clarifications."""
    return [
        turn for turn in transcript
        if turn.get("question") == index or turn.get("for_question") == index
    ]


def interviewer_turn_counts(transcript, index):
    counts = {"follow_up": 0, "clarification": 0, "nudge": 0}
    for turn in transcript:
        if turn.get("role") == "ai" and turn.get("for_question") == index and turn.get("kind") in counts:
            counts[turn["kind"]] += 1
    return counts


def looks_like_clarifying_question(text):
    """Offline fallback only: a short message phrased as a question about the question."""
    text = text.strip()
    if not text or len(text.split()) > 30:
        return False
    return text.endswith("?") or bool(_CLARIFYING_START.search(text))


def legacy_question_position(plan, transcript):
    questions = [question["question_text"].casefold() for question in plan]
    for turn in reversed(transcript):
        if turn.get("role") != "ai":
            continue
        reply = turn.get("text", "").casefold()
        for index, question in enumerate(questions):
            if question in reply:
                return index
    submitted = sum(
        turn.get("role") == "user" and not (turn.get("workspace") or {}).get("draft")
        for turn in transcript
    )
    return min(submitted, len(plan) - 1)
