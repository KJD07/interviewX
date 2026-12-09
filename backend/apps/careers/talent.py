"""
Recruiter talent search: paste a JD, get the best-fitting candidate profiles.

Every candidate profile is searched, except ones staff have hidden in Django
admin (`open_to_recruiters` unticked; it defaults to on). Ranking
is deterministic and local, the same ATS scoring candidates see for themselves
(careers/ats.py), run with each candidate's resume against the recruiter's JD:

1. Pull the JD's skill requirements once.
2. Cheap pass over every opted-in profile: how many of those skills its
   profile skills + headline + target roles cover (via the skill graph).
3. Full ATS check (skills by importance, years, title, degree) on the
   PRESCREEN best of those, then sort by that score.
"""

from django.db.models import Case, Q, Value, When

from . import ats, skillgraph
from .models import CandidateProfile

PRESCREEN = 200  # profiles that get the full ATS check
MAX_RESULTS = 50


class NothingToMatch(ValueError):
    """The JD has no skills or title words we can match candidates on."""


def required_skills(title: str, description: str) -> list[str]:
    req = ats._required_skills(title, description, [], "")
    order = sorted(req.items(), key=lambda kv: -kv[1][1])
    return list(dict.fromkeys(s for key, _ in order for s in key))


def _profile_skills(p) -> set[str]:
    raw = [str(s) for s in p.skills or []]
    text = "\n".join(raw + [p.headline or ""] + [str(r) for r in p.target_roles or []])
    return skillgraph.expand(skillgraph.extract_skills(text) | {s.lower() for s in raw})


def profile_text(p) -> str:
    """The resume if uploaded, else the profile written out like one."""
    if (p.resume_text or "").strip():
        return p.resume_text
    lines = [p.full_name, p.headline, p.email, p.phone, p.location, "Summary", p.summary or ""]
    lines += ["Experience"] + [
        f"{e.get('title', '')} at {e.get('company', '')} ({e.get('start', '')} - {e.get('end', '')})\n"
        f"{e.get('description', '')}" for e in p.experience or [] if isinstance(e, dict)]
    lines += ["Education"] + [
        f"{e.get('degree', '')}, {e.get('institution', '')} ({e.get('start', '')} - {e.get('end', '')})"
        for e in p.education or [] if isinstance(e, dict)]
    lines += ["Projects"] + [f"{e.get('name', '')}: {e.get('description', '')}"
                             for e in p.projects or [] if isinstance(e, dict)]
    lines += ["Skills", ", ".join(str(s) for s in p.skills or [])]
    return "\n".join(str(x) for x in lines if x)


def _contact_email(p) -> str:
    return p.email or getattr(p.user, "email", "") or ""


def card(p, result: dict | None = None) -> dict:
    current = next((e for e in p.experience or [] if isinstance(e, dict) and e.get("title")), None)
    school = next((e for e in p.education or [] if isinstance(e, dict) and e.get("institution")), None)
    profile = {
        "id": p.id,
        "name": p.full_name or "Candidate",
        "headline": p.headline,
        "location": p.location,
        "experience_years": float(p.total_experience_years) if p.total_experience_years is not None
        else (result or {}).get("experience", {}).get("resume_years"),
        "current_role": f"{current.get('title')}" + (f" at {current['company']}" if current.get("company") else "")
        if current else "",
        "education": f"{school.get('degree') or ''}{', ' if school.get('degree') else ''}{school['institution']}"
        if school else "",
        "contact": {"email": _contact_email(p), "phone": p.phone, "linkedin_url": p.linkedin_url,
                    "github_url": p.github_url, "portfolio_url": p.portfolio_url},
        "updated_at": p.updated_at,
    }
    if result is None:
        profile["skills"] = list(dict.fromkeys(str(skill) for skill in p.skills or []))[:8]
    else:
        profile.update(
            score=result["ats_score"],
            matched_skills=[skillgraph.label(s) for s in result["matched_keywords"]][:12],
            missing_skills=[skillgraph.label(s) for s in result["missing_keywords"]][:6],
            breakdown=result.get("breakdown", []),
        )
    return profile


def _visible_profiles(exclude_user):
    pool = CandidateProfile.objects.filter(open_to_recruiters=True)
    return pool.exclude(user=exclude_user) if exclude_user is not None else pool


def suggestions(*, exclude_user):
    # Rank by completeness before there is a job description to match against.
    profiles = _visible_profiles(exclude_user).exclude(full_name="").alias(
        completeness=(
            Case(When(~Q(headline=""), then=Value(1)), default=Value(0))
            + Case(When(~Q(skills=[]), then=Value(1)), default=Value(0))
            + Case(When(~Q(experience=[]) | ~Q(projects=[]), then=Value(1)), default=Value(0))
            + Case(When(~Q(education=[]), then=Value(1)), default=Value(0))
        ),
    ).filter(completeness__gt=0).select_related("user").defer("resume_text", "resume_latex")
    return [card(p) for p in profiles.order_by("-completeness", "-updated_at", "pk")[:6]]


def search(title: str, description: str, *, exclude_user=None, limit: int = 20) -> dict:
    title, description = (title or "").strip(), (description or "").strip()
    ordered = required_skills(title, description)  # most important first
    wanted = set(ordered)
    if not wanted:
        raise NothingToMatch("We couldn't find any skills in this job description. Paste the full JD, "
                             "including its requirements.")
    pool = _visible_profiles(exclude_user)
    pool_size = pool.count()

    prescreen = []
    for p in pool.only("id", "skills", "headline", "target_roles").iterator(chunk_size=2000):
        overlap = len(wanted & _profile_skills(p))
        if overlap:
            prescreen.append((overlap, p.id))
    prescreen.sort(key=lambda t: -t[0])
    ids = [pid for _, pid in prescreen[:PRESCREEN]]

    scored = []
    for p in pool.filter(id__in=ids).select_related("user"):
        result = ats.ats_check(profile_text(p), title, description, extra_have=_profile_skills(p))
        if result.get("ats_score") is not None:
            scored.append(card(p, result))
    scored.sort(key=lambda c: (-c["score"], -len(c["matched_skills"]), -c["updated_at"].timestamp()))
    return {
        "results": scored[:max(1, min(limit, MAX_RESULTS))],
        "matched_count": len(scored),
        "pool_size": pool_size,
        "required_skills": [skillgraph.label(s) for s in ordered][:20],
    }
