"""
Keyword search for the jobs page.

A search term ("frontend engineer", "sde 2", "ml engineers") is split into
keywords instead of being matched as one exact substring, so a candidate no
longer has to type a posting's exact title:

  * each keyword matches at the start of a word in the title or company
    ("engineer" finds "Engineering"), or a canonical skill on the posting;
  * keywords carry synonyms / abbreviations ("sde" -> "software engineer",
    "front end" == "front-end" == "frontend", "sr" == "senior", plurals);
  * every keyword must match (filler words like "jobs", "role", "in" are
    dropped); if that finds nothing, `relaxed_q` lets one keyword miss;
  * `annotate_relevance` ranks results: whole phrase in the title first,
    then all keywords in the title, then keywords spread over title /
    company / skills.

Pure ORM + regexes (no search engine, no LLM). The regexes use only syntax
that Postgres (`~*`) and Python's `re` both read the same way.
"""

import re
from itertools import combinations

from django.db.models import Case, IntegerField, Q, Value, When
from django.db.models.functions import Greatest

from . import skillgraph

MAX_KEYWORDS = 6

STOPWORDS = {
    "a", "an", "and", "the", "of", "for", "in", "at", "to", "with", "on", "or", "as", "by",
    "job", "jobs", "role", "roles", "position", "positions", "opening", "openings", "vacancy",
    "vacancies", "hiring", "career", "careers", "opportunity", "opportunities",
}

# Multi-word spellings folded into one keyword before splitting.
_PHRASES = [
    (r"front[\s/-]*end", "frontend"), (r"back[\s/-]*end", "backend"), (r"full[\s/-]*stack", "fullstack"),
    (r"dev[\s/-]*ops", "devops"), (r"dev[\s/-]*sec[\s/-]*ops", "devsecops"), (r"ml[\s/-]*ops", "mlops"),
    (r"machine\s+learning", "ml"), (r"artificial\s+intelligence", "ai"), (r"data\s+science", "datascience"),
    (r"quality\s+assurance", "qa"), (r"human\s+resources?", "hr"), (r"user\s+experience", "ux"),
    (r"user\s+interface", "ui"), (r"ui\s*/\s*ux", "uiux"), (r"site\s+reliability", "sre"),
    (r"software\s+development\s+engineer", "sde"), (r"software\s+engineer", "swe"),
    (r"software\s+developer", "swe"), (r"node\s*\.?\s*js", "nodejs"), (r"react\s*\.?\s*js", "react"),
    (r"next\s*\.?\s*js", "nextjs"), (r"vue\s*\.?\s*js", "vue"), (r"\.net", "dotnet"),
]
_PHRASE_RES = [(re.compile(rf"(?<![a-z0-9]){p}(?![a-z0-9])", re.IGNORECASE), w) for p, w in _PHRASES]

# Keyword -> forms it also matches in titles. Multi-word forms tolerate
# space / hyphen / slash between words ("front end", "front-end", "frontend").
_SWE = ["software engineer", "software developer", "software development engineer", "swe", "sde"]
SYNONYMS = {
    "frontend": ["front end", "ui engineer", "ui developer"],
    "backend": ["back end"],
    "fullstack": ["full stack"],
    "devops": ["dev ops", "site reliability", "sre", "platform engineer"],
    "devsecops": ["dev sec ops"],
    "mlops": ["ml ops"],
    "sre": ["site reliability", "devops"],
    "swe": _SWE, "sde": _SWE,
    "engineer": ["engineer", "developer", "programmer"],
    "developer": ["developer", "engineer", "programmer", "dev"],
    "dev": ["developer", "dev"],
    "programmer": ["programmer", "developer"],
    "ml": ["ml", "machine learning"],
    "ai": ["ai", "artificial intelligence", "genai", "gen ai", "generative ai"],
    "genai": ["genai", "gen ai", "generative ai"],
    "datascience": ["data science", "data scientist"],
    "scientist": ["scientist", "science"],
    "qa": ["qa", "quality assurance", "quality engineer", "test engineer", "tester", "testing", "sdet"],
    "sdet": ["sdet", "test automation", "qa automation"],
    "tester": ["tester", "testing", "qa"],
    "hr": ["hr", "human resource", "people operations", "talent"],
    "ux": ["ux", "user experience", "product designer"],
    "ui": ["ui", "user interface"],
    "uiux": ["ui ux", "ux", "product designer"],
    "pm": ["product manager", "project manager", "program manager"],
    "tpm": ["technical program manager", "tpm"],
    "ba": ["business analyst"],
    "sr": ["senior", "sr"], "senior": ["senior", "sr"], "snr": ["senior", "sr"],
    "jr": ["junior", "jr"], "junior": ["junior", "jr"],
    "mgr": ["manager", "mgr"], "manager": ["manager", "mgr"],
    "lead": ["lead", "tech lead"], "head": ["head"],
    "intern": ["intern", "trainee", "apprentice"], "internship": ["intern", "trainee"],
    "fresher": ["fresher", "graduate", "entry level", "trainee", "intern", "junior"],
    "graduate": ["graduate", "fresher", "trainee"],
    "exec": ["executive", "exec"], "executive": ["executive", "exec"],
    "assoc": ["associate"], "asst": ["assistant"],
    "admin": ["admin", "administrator"], "administrator": ["administrator", "admin"],
    "analyst": ["analyst", "analytics"], "analytics": ["analytics", "analyst"],
    "js": ["javascript", "js"], "ts": ["typescript", "ts"], "golang": ["golang", "go"],
    "nodejs": ["node js", "nodejs", "node"], "nextjs": ["next js", "nextjs"], "dotnet": [".net", "dotnet"],
    "k8s": ["kubernetes", "k8s"], "gcp": ["gcp", "google cloud"],
    "mobile": ["mobile", "android", "ios"],
    "sales": ["sales", "business development", "account executive"],
    "bd": ["business development"], "bde": ["business development"],
    "marketing": ["marketing", "growth"],
    "support": ["support", "customer success"],
    "security": ["security", "cyber security", "cybersecurity", "infosec"],
    "cybersecurity": ["cyber security", "cybersecurity", "security"],
}

# Level numbers ("sde 2", "engineer II") are matched in either spelling.
_ROMAN = {"1": "i", "2": "ii", "3": "iii", "4": "iv", "5": "v"}
_ROMAN |= {v: k for k, v in _ROMAN.items()}

_W = "a-zA-Z0-9"  # word characters for the hand-made boundaries
_START, _END = f"(^|[^{_W}])", f"([^{_W}]|$)"


def _form_regex(form: str, whole_word: bool) -> str:
    parts = [re.escape(p) for p in re.split(r"[\s/-]+", form.strip()) if p]
    body = "[ /-]*".join(parts)
    start = _START if form[:1].isalnum() else ""
    end = _END if whole_word and form[-1:].isalnum() else ""
    return f"{start}{body}{end}"


def _stem(word: str) -> str:
    if len(word) > 4 and word.endswith("ies"):
        return word[:-3] + "y"
    if len(word) > 4 and word.endswith("s") and not word.endswith(("ss", "us", "is", "ops")):
        return word[:-1]
    return word


class Keyword:
    """One search keyword: regex for title/company + canonical skills it implies."""

    def __init__(self, word: str, raw: str = ""):
        self.word = word
        forms = list(dict.fromkeys([word, *SYNONYMS.get(word, []), *([_ROMAN[word]] if word in _ROMAN else [])]))
        self.skills = {s for f in {*forms, raw} if f and (s := skillgraph.skill_for_tag(f))}
        # Short words, numbers and skill names must be whole words ("ai" shouldn't
        # hit "maintenance", "2" not "2025", "java" not "javascript"); other words
        # match as word prefixes so "engineer" also finds "Engineering".
        self.regex = "|".join(f"({_form_regex(f, whole_word=self._whole(f))})" for f in forms)

    @staticmethod
    def _whole(form: str) -> bool:
        return len(form) <= 3 or form.isdigit() or form in _ROMAN or skillgraph.skill_for_tag(form) is not None

    def q(self) -> Q:
        q = Q(title__iregex=self.regex) | Q(company__iregex=self.regex)
        for skill in self.skills:
            q |= Q(skills__contains=[skill])
        return q

    def title_q(self) -> Q:
        return Q(title__iregex=self.regex)


def keywords(term: str) -> list[Keyword]:
    text = (term or "").lower()
    for rx, word in _PHRASE_RES:
        text = rx.sub(f" {word} ", text)
    out, seen = [], set()
    for raw in re.findall(r"[a-z0-9][a-z0-9+#.]*", text):
        raw = raw.rstrip(".")
        if raw in STOPWORDS:
            continue
        w = raw if raw in SYNONYMS or skillgraph.skill_for_tag(raw) else _stem(raw)
        if w and w not in seen:
            seen.add(w)
            out.append(Keyword(w, raw))
    return out[:MAX_KEYWORDS]


def _all(qs) -> Q:
    out = Q()
    for q in qs:
        out &= q
    return out


def term_q(term: str, allow_missing: int = 0) -> Q:
    """Postings matching `term`: all its keywords (or all but `allow_missing` of them)."""
    kws = keywords(term)
    if not kws:
        return Q(title__icontains=term.strip())
    need = max(1, len(kws) - allow_missing)
    q = Q()
    for combo in combinations(kws, need):
        q |= _all(k.q() for k in combo)
    if skill := skillgraph.skill_for_tag(term):  # "machine learning", "node js" as a single skill
        q |= Q(skills__contains=[skill])
    return q | Q(company__icontains=term.strip())  # "J.P. Morgan", "Tata 1mg" as typed


def search_q(terms: list[str], allow_missing: int = 0) -> Q:
    """Any of the terms (each term itself is an AND of its keywords)."""
    q = Q()
    for t in terms:
        q |= term_q(t, allow_missing)
    return q


def can_relax(terms: list[str]) -> bool:
    return any(len(keywords(t)) >= 2 for t in terms)


def _term_rank(term: str):
    kws = keywords(term)
    whens = [When(title__icontains=term.strip(), then=Value(3))]
    if kws:
        whens.append(When(_all(k.title_q() for k in kws), then=Value(2)))
    return Case(*whens, default=Value(1), output_field=IntegerField())


def annotate_relevance(qs, terms: list[str]):
    """Adds `relevance` (3 = phrase in title, 2 = all keywords in title, 1 = other match)."""
    if not terms:
        return qs.annotate(relevance=Value(0, output_field=IntegerField()))
    ranks = [_term_rank(t) for t in terms]
    return qs.annotate(relevance=ranks[0] if len(ranks) == 1 else Greatest(*ranks))
