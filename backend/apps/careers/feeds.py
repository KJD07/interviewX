"""
Live jobs, from two kinds of free, keyless sources (no API cost):

  * company boards — ~1400 companies' public careers boards on Greenhouse,
    Lever, Ashby, SmartRecruiters, and (mostly Indian companies) Keka, Workday
    and Freshteam, plus Oracle Recruiting, Eightfold, Rippling, amazon.jobs and
    big employers' own careers sites (SuccessFactors, TalentBrew, Phenom, UBS,
    Macquarie, IBM, Apple). JobBoard rows, seeded from data/job_boards.json; Indian
    companies are found by `manage.py discover_job_boards`. These are the
    companies' own postings, so a role disappears here as soon as the company
    closes it.
  * aggregator feeds — Remotive and Arbeitnow (remote / EU roles).

A full sweep runs at most once per JOB_REFRESH_HOURS (5h). This stack has no
cron/Celery, so the first request that finds the feed stale claims the sweep
and runs it on a background thread (HTTP fetches fan out over a small thread
pool; DB writes stay on the sweep thread). `manage.py refresh_jobs` runs the
same sweep from a shell or an external scheduler.
"""

import ctypes
import gc
import html
import json
import logging
import re
import threading
import time
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime, timedelta, timezone as dt_tz
from pathlib import Path
from urllib.parse import unquote, urlsplit

import httpx
from django.conf import settings
from django.db import close_old_connections, transaction
from django.db.models import Count, Q
from django.utils import timezone

from . import skillgraph
from .models import Job, JobBoard, JobFeedState

logger = logging.getLogger(__name__)

REMOTIVE_URL = "https://remotive.com/api/remote-jobs?limit=100"
ARBEITNOW_URL = "https://www.arbeitnow.com/api/job-board-api"
GREENHOUSE_JOBS = "https://boards-api.greenhouse.io/v1/boards/{token}/jobs"
GREENHOUSE_JOB = "https://boards-api.greenhouse.io/v1/boards/{token}/jobs/{id}"
LEVER_JOBS = "https://api.lever.co/v0/postings/{token}?mode=json"
ASHBY_JOBS = "https://api.ashbyhq.com/posting-api/job-board/{token}"
# country=in: the platform serves Indian candidates, and big SmartRecruiters
# employers (Bosch, ServiceNow…) list thousands of roles worldwide.
SMARTRECRUITERS_JOBS = "https://api.smartrecruiters.com/v1/companies/{token}/postings?country=in&limit=100&offset={offset}"
SMARTRECRUITERS_JOB = "https://api.smartrecruiters.com/v1/companies/{token}/postings/{id}"
KEKA_CAREERS = "https://{token}.keka.com/careers/"
KEKA_JOBS = "https://{token}.keka.com/careers/api/embedjobs/default/active/{org}"
KEKA_JOB_URL = "https://{token}.keka.com/careers/jobdetails/{id}"
KEKA_ORG_INFO = "https://{token}.keka.com/careers/api/organization/default/careerportalinfo"
_KEKA_ORG_RE = re.compile(r"/ats/documents/([0-9a-f-]{36})/")
FRESHTEAM_JOBS = "https://{token}.freshteam.com/hire/widgets/jobs.json"
# Workday token: "<tenant>/<wdN>/<site>", e.g. "nvidia/wd5/NVIDIAExternalCareerSite".
WORKDAY_HOST = "https://{tenant}.{wd}.myworkdayjobs.com"
WORKDAY_PAGE = 20  # Workday's max page size
_WORKDAY_POSTED_RE = re.compile(r"(\d+)\+?\s+days?", re.I)
# Oracle Recruiting token: "<host>/<site>", e.g. "eeho.fa.us2.oraclecloud.com/CX_45001".
ORACLE_API = "https://{host}/hcmRestApi/resources/latest/"
ORACLE_JOBS = ORACLE_API + ("recruitingCEJobRequisitions?onlyData=true&expand=requisitionList&finder=findReqs;siteNumber={site},"
                            "limit=100,offset={offset},location=India,sortBy=POSTING_DATES_DESC")
ORACLE_JOB = ORACLE_API + ('recruitingCEJobRequisitionDetails?onlyData=true&finder=ById;Id="{id}",siteNumber={site}')
ORACLE_JOB_URL = "https://{host}/hcmUI/CandidateExperience/en/sites/{site}/job/{id}"
# Eightfold token: "<careers host>/<company domain>", e.g. "explore.jobs.netflix.net/netflix.com".
EIGHTFOLD_INTERVAL = 1.0  # seconds between pages (ten jobs each)
RIPPLING_JOBS = "https://api.rippling.com/platform/api/ats/v1/board/{token}/jobs"
AMAZON_JOBS = ("https://www.amazon.jobs/en/search.json?normalized_country_code%5B%5D={token}"
               "&result_limit=100&sort=recent&offset={offset}")
SF_SEARCH = "https://{host}/search/?locationsearch=India&sortColumn=referencedate&sortDirection=desc&startrow={start}"
AVATURE_SEARCH = ("https://{site}/SearchJobs/India/?listFilterMode=1&jobSort=postedDate&jobSortDirection=DESC"
                  "&jobRecordsPerPage=9&jobOffset={offset}")
IBM_JOBS = "https://www-api.ibm.com/search/api/v2"
APPLE_JOBS = "https://jobs.apple.com/en-in/search?location={token}&sort=newest&page={page}"
PHENOM_PAGE = 500
BOARDS_FILE = Path(__file__).resolve().parent / "data" / "job_boards.json"

TIMEOUT = 15
LEVER_TIMEOUT = 45
# Jobs posted more than settings.JOB_MAX_AGE_DAYS ago are dropped at ingest and
# deleted every sweep; otherwise board jobs live until the company closes them.
MAX_PER_BOARD = 200       # newest N per company keeps one mega-board from flooding the list
MAX_PER_ATS = {"amazon": 500, "ibm": 500}  # one board, but by far the largest India employer in the list
MAX_DESCRIPTION = 8000
JOB_PAGES_SECONDS = 60    # per board and sweep, on opening job pages where the list lacks the date; the rest wait
OLD_IN_A_ROW = 5          # postings past the age limit in a row before the rest of a newest-first list is skipped
DEACTIVATE_AFTER = 5      # consecutive failed sweeps before a board is switched off
RECHECK_OFF_AFTER = timedelta(hours=24)  # how often a board that switched itself off is tried again
# Workday tenants share data centres (wd1, wd3, ...), so requests to it go out
# one at a time, spaced, and one that keeps rate limiting us is left alone.
# A bot check varies by company and over time, so it never affects other boards.
WORKDAY_INTERVAL = 1.0          # seconds between requests
WORKDAY_BACKOFF = (15, 30)      # seconds to wait before each retry of a rate-limited request
WORKDAY_MAX_WAIT = 60           # a longer Retry-After means "not this sweep"
WORKDAY_GIVE_UP_AFTER = 2       # rate-limited boards in a row before skipping the rest of that data centre
WORKDAY_DESCRIPTIONS = 300      # description fetches per sweep (they are paced too)
_TAG_RE = re.compile(r"<[^>]+>")
_SCRIPT_RE = re.compile(r"<(script|style)\b.*?(?:</\1>|$)", re.S | re.I)
_LD_JSON_RE = re.compile(r"<script[^>]+application/ld\+json[^>]*>(.*?)</script>", re.S)
_OG_TITLE_RE = re.compile(r'property="og:title" content="([^"]+)"')
_SITEMAP_LOC_RE = re.compile(r"<loc>([^<]+)</loc>")
_SF_ROW_RE = re.compile(r'<tr class="data-row.*?</tr>', re.S)
_SF_LINK_RE = re.compile(r'<a href="([^"]+/(\d+)/)" class="jobTitle-link"[^>]*>(.*?)</a>', re.S)
_SF_PLACE_RE = re.compile(r'<td class="colLocation[^>]*>(.*?)</td>', re.S)
_SF_DATE_RE = re.compile(r'<span class="jobDate[^>]*>(.*?)</span>', re.S)
_SF_PAGE_DATE_RE = re.compile(r'itemprop="datePosted" content="([^"]+)"')
_SF_TOTAL_RE = re.compile(r"</b> of <b>(\d+)</b>")
_SF_DESCRIPTION_RE = re.compile(r'<(\w+)[^>]*itemprop="description"[^>]*>')
# /job/<City>-<Title>/<id>/ — the city comes first.
_SF_SITEMAP_JOB_RE = re.compile(
    r"/job/((?:New-|Navi-|Greater-)?(?:India|Bengaluru|Bangalore|Hyderabad|Mumbai|Pune|Gurgaon|Gurugram|Noida|Delhi"
    r"|Chennai|Kolkata|Ahmedabad|Jaipur|Kochi|Coimbatore|Indore|Chandigarh|Vadodara|Mysore|Mysuru))[-/].*?(\d+)/?$", re.I)
_TB_JOB_RE = re.compile(r"<loc>([^<]+/job/([^/<]+)/[^<]+/(\d+))</loc>")
_AVATURE_ROW_RE = re.compile(r'<article class="article article--result.*?</article>', re.S)
_AVATURE_LINK_RE = re.compile(r'<a class="link" href="([^"]+jobId=(\d+))"[^>]*>(.*?)</a>', re.S)
_AVATURE_PLACE_RE = re.compile(r"\b(Gurugram|Gurgaon|Hyderabad|Mumbai|Delhi|Bengaluru|Bangalore|Pune|Chennai) Office\b")
_AVATURE_FIELD_RE = re.compile(r'article__content__view__field__value">(.*?)</div>', re.S)
_APPLE_DATA_RE = re.compile(r'__staticRouterHydrationData = JSON\.parse\((".*?")\);', re.S)
# Plain alternation (no \b) so the same patterns work in Postgres regex too —
# migration 0003 froze a copy to backfill in_india.
INDIA_LOCATION_PATTERN = (
    r"india|bengaluru|bangalore|hyderabad|mumbai|pune|gurgaon|gurugram|noida|delhi|chennai|kolkata"
    r"|ahmedabad|jaipur|kochi|cochin|coimbatore|indore|chandigarh|thiruvananthapuram|trivandrum|mysore"
    r"|mysuru|vadodara|nagpur|bhubaneswar|lucknow|visakhapatnam"
)
OPEN_REMOTE_PATTERN = r"anywhere|worldwide|global|apac|asia"
_INDIA_RE = re.compile(INDIA_LOCATION_PATTERN, re.I)
_OPEN_REMOTE_RE = re.compile(OPEN_REMOTE_PATTERN, re.I)
# Sources whose list payload has no description; it's fetched on first open.
LAZY_DESCRIPTION_SOURCES = ("greenhouse", "smartrecruiters", "workday", "oracle", "eightfold",
                            "successfactors", "talentbrew", "phenom", "avature")
# Their dates (and more) are only on the job page, opened once per job: see _with_known_jobs.
OPENS_JOB_PAGES = ("successfactors", "talentbrew")


_BLOCK_BREAK_RE = re.compile(r"</(?:p|div|h[1-6]|ul|ol|tr|section)\s*>|<br\s*/?>", re.I)
_LI_RE = re.compile(r"<li\b[^>]*>", re.I)


def _clean_description(text: str) -> str:
    """Strip HTML to text, keeping one line per paragraph and "- " list bullets
    so the jobs page can render the posting's structure instead of one wall of text."""
    text = _LI_RE.sub("\n- ", _BLOCK_BREAK_RE.sub("\n", _SCRIPT_RE.sub(" ", text or "")))
    text = html.unescape(_TAG_RE.sub(" ", text))
    lines = (re.sub(r"\s+", " ", line).strip() for line in text.split("\n"))
    return "\n".join(line for line in lines if line and line != "-")


def _html_lines(plain: str) -> str:
    """Plain-text fields carry real newlines; turn them into <br> so
    _clean_description keeps them alongside the HTML parts it's joined with."""
    return html.escape(plain or "").replace("\n", "<br>")


def _parse_dt(value) -> datetime:
    if isinstance(value, (int, float)):
        # Lever sends epoch milliseconds.
        return datetime.fromtimestamp(value / 1000 if value > 10**11 else value, tz=dt_tz.utc)
    try:
        dt = datetime.fromisoformat(str(value).replace("Z", "+00:00"))
        return dt if dt.tzinfo else dt.replace(tzinfo=dt_tz.utc)
    except ValueError:
        return timezone.now()


# ---------------------------------------------------------------------------
# Classification (work mode, seniority) — plain keyword rules, zero cost
# ---------------------------------------------------------------------------

_ENTRY_RE = re.compile(r"\b(intern|internship|junior|jr|graduate|new grad|entry[- ]level|fresher|trainee|apprentice|associate engineer|campus)\b")
_SENIOR_RE = re.compile(r"\b(senior|sr|staff|principal|lead|head|director|vp|vice president|chief|architect|distinguished)\b")
_YEARS_RE = re.compile(r"(\d{1,2})\s*\+?\s*(?:-|–|to)?\s*(?:\d{1,2}\s*)?\+?\s*years?")


def infer_level(title: str, description: str = "") -> str:
    t = title.lower()
    if _ENTRY_RE.search(t):
        return Job.Level.ENTRY
    if _SENIOR_RE.search(t):
        return Job.Level.SENIOR
    m = _YEARS_RE.search(description.lower()[:4000])
    if m:
        years = int(m.group(1))
        if years <= 1:
            return Job.Level.ENTRY
        return Job.Level.SENIOR if years >= 5 else Job.Level.MID
    return Job.Level.MID  # no seniority marker in the title: the common case is mid-level


_YEARS_RANGE_RE = re.compile(r"(\d{1,2})\s*(?:-|–|to)\s*(\d{1,2})\s*\+?\s*(?:years?|yrs?)")
_YEARS_PLUS_RE = re.compile(r"(\d{1,2})\s*\+?\s*(?:years?|yrs?)")
LEVEL_YEARS = {Job.Level.ENTRY: (0, 1), Job.Level.MID: (2, 5), Job.Level.SENIOR: (5, None)}
OPEN_ENDED_YEARS = 15  # the slider's top stop means "15+"; also the cap on parsed values


def infer_years(title: str, description: str = "", level: str = "") -> tuple[int | None, int | None]:
    """(min, max) years of experience the posting itself states; max None = open-ended.
    Intern/fresher titles are 0–1. Otherwise the first "N-M years" / "N+ years" near
    the word "experience" in the description. (None, None) when the posting doesn't
    say: a guess from the seniority level used to sit here, and the experience filter
    then matched on the guess (a "Mgr" role asking 10-14 years showed up for 0-3)."""
    if _ENTRY_RE.search((title or "").lower()):
        return LEVEL_YEARS[Job.Level.ENTRY]
    text = (description or "").lower()[:6000]
    for rx in (_YEARS_RANGE_RE, _YEARS_PLUS_RE):
        for m in rx.finditer(text):
            if "experience" not in text[max(0, m.start() - 50):m.end() + 50]:
                continue
            lo = min(int(m.group(1)), OPEN_ENDED_YEARS)
            if rx is _YEARS_RANGE_RE:
                hi = int(m.group(2))
                if hi >= lo:
                    return lo, min(hi, OPEN_ENDED_YEARS)
            else:
                return lo, None
    return None, None


_ONSITE_RE = re.compile(r"\bon[- ]?site\b|\bin[- ]office\b|\bwork from (?:the )?office\b|\boffice[- ]based\b|\bwfo\b")


def infer_work_mode(explicit: str = "", *texts: str) -> str:
    """Remote / hybrid / onsite only when the board or the posting says so, else ""
    (unknown). Unknown used to default to onsite, so the On-site filter matched
    postings that never said where the work happens."""
    e = (explicit or "").lower().replace("-", "").replace("_", "")
    if "remote" in e:
        return Job.WorkMode.REMOTE
    if "hybrid" in e:
        return Job.WorkMode.HYBRID
    if "onsite" in e or "office" in e:
        return Job.WorkMode.ONSITE
    blob = " ".join(t for t in texts if t).lower()
    if "hybrid" in blob:
        return Job.WorkMode.HYBRID
    if "remote" in blob or "anywhere" in blob:
        return Job.WorkMode.REMOTE
    return Job.WorkMode.ONSITE if _ONSITE_RE.search(blob) else ""


def mentions_india(location: str) -> bool:
    """The location names India or an Indian city."""
    return bool(_INDIA_RE.search(location or ""))


def is_india_job(location: str, work_mode: str) -> bool:
    """In India, or remote and open to India (anywhere / APAC / Asia)."""
    return mentions_india(location) or (
        work_mode == Job.WorkMode.REMOTE and bool(_OPEN_REMOTE_RE.search(location or "")))


def job_skills(title: str, tags, description: str) -> list[str]:
    return sorted(skillgraph.extract_skills(f"{title}\n{' '.join(tags or [])}\n{description[:MAX_DESCRIPTION]}"))


def _row(**kw) -> dict:
    kw["title"] = (kw["title"] or "").strip()[:300]
    if "url" in kw and not str(kw["url"] or "").lower().startswith(("http://", "https://")):
        kw["url"] = ""  # bulk_create skips URLField validation; never store e.g. javascript: links
    kw["company"] = (kw.get("company") or "")[:200]
    kw["location"] = (kw.get("location") or "")[:200]
    kw["description"] = (kw.get("description") or "")[:MAX_DESCRIPTION]
    kw["tags"] = [str(t)[:60] for t in (kw.get("tags") or []) if t][:20]
    kw.setdefault("work_mode", infer_work_mode("", kw["location"], kw["title"]))
    kw["level"] = infer_level(kw["title"], kw["description"])
    kw["exp_min"], kw["exp_max"] = infer_years(kw["title"], kw["description"], kw["level"])
    kw["in_india"] = is_india_job(kw["location"], kw["work_mode"])
    return kw


# ---------------------------------------------------------------------------
# Aggregator feeds
# ---------------------------------------------------------------------------

def fetch_remotive() -> list[dict]:
    data = httpx.get(REMOTIVE_URL, timeout=TIMEOUT).raise_for_status().json()
    return [
        _row(source="remotive", external_id=str(j["id"]), title=j["title"], company=j.get("company_name"),
             location=j.get("candidate_required_location"), url=j["url"],
             description=_clean_description(j.get("description", "")), tags=list(j.get("tags") or []),
             work_mode=Job.WorkMode.REMOTE, posted_at=_parse_dt(j.get("publication_date")))
        for j in data.get("jobs", [])
    ]


def fetch_arbeitnow() -> list[dict]:
    data = httpx.get(ARBEITNOW_URL, timeout=TIMEOUT).raise_for_status().json()
    return [
        _row(source="arbeitnow", external_id=j["slug"], title=j["title"], company=j.get("company_name"),
             location=j.get("location"), url=j["url"], description=_clean_description(j.get("description", "")),
             tags=list(j.get("tags") or []),
             work_mode=Job.WorkMode.REMOTE if j.get("remote") else infer_work_mode("", j.get("location", "")),
             posted_at=_parse_dt(j.get("created_at")))
        for j in data.get("data", [])
    ]


FETCHERS = (fetch_remotive, fetch_arbeitnow)


# ---------------------------------------------------------------------------
# Company boards
# ---------------------------------------------------------------------------

def _fetch_greenhouse(board: JobBoard, client: httpx.Client) -> list[dict]:
    # The list endpoint without ?content=true is ~20x smaller; descriptions are
    # fetched lazily per job (ensure_description) when a candidate opens one.
    data = client.get(GREENHOUSE_JOBS.format(token=board.token)).raise_for_status().json()
    return [
        _row(source="greenhouse", external_id=f"{board.token}:{j['id']}", title=j.get("title"),
             company=j.get("company_name") or board.company, location=(j.get("location") or {}).get("name"),
             url=j.get("absolute_url"), posted_at=_parse_dt(j.get("first_published") or j.get("updated_at")))
        for j in data.get("jobs", []) if j.get("absolute_url")
    ]


def _fetch_lever(board: JobBoard, client: httpx.Client) -> list[dict]:
    # Lever returns every posting with full descriptions in one payload — slow for big boards.
    data = client.get(LEVER_JOBS.format(token=board.token), timeout=LEVER_TIMEOUT).raise_for_status().json()
    if not isinstance(data, list):
        raise ValueError("unexpected Lever payload")
    rows = []
    for j in data:
        cats = j.get("categories") or {}
        lists = "\n".join(f"{li.get('text', '')}\n{li.get('content', '')}" for li in j.get("lists") or [])
        rows.append(_row(
            source="lever", external_id=f"{board.token}:{j['id']}", title=j.get("text"), company=board.company,
            location=cats.get("location"), url=j.get("hostedUrl"),
            description=_clean_description(
                f"{_html_lines(j.get('descriptionPlain', ''))}\n{lists}\n{_html_lines(j.get('additionalPlain', ''))}"),
            tags=[cats.get("team"), cats.get("commitment")],
            work_mode=infer_work_mode(j.get("workplaceType", ""), cats.get("location", ""), j.get("text", "")),
            posted_at=_parse_dt(j.get("createdAt")),
        ))
    return rows


def _fetch_ashby(board: JobBoard, client: httpx.Client) -> list[dict]:
    data = client.get(ASHBY_JOBS.format(token=board.token)).raise_for_status().json()
    return [
        _row(source="ashby", external_id=f"{board.token}:{j['id']}", title=j.get("title"), company=board.company,
             location=j.get("location"), url=j.get("jobUrl"), description=_clean_description(
                 j.get("descriptionHtml") or _html_lines(j.get("descriptionPlain", ""))),
             tags=[j.get("department"), j.get("team"), j.get("employmentType")],
             work_mode=Job.WorkMode.REMOTE if j.get("isRemote") and not j.get("workplaceType")
             else infer_work_mode(j.get("workplaceType", ""), j.get("location", ""), j.get("title", "")),
             posted_at=_parse_dt(j.get("publishedAt")))
        for j in data.get("jobs", []) if j.get("isListed", True) and j.get("jobUrl")
    ]


def _fetch_smartrecruiters(board: JobBoard, client: httpx.Client) -> list[dict]:
    # Paged at 100; descriptions are fetched lazily per job (ensure_description).
    postings = []
    for offset in range(0, MAX_PER_BOARD, 100):
        data = client.get(SMARTRECRUITERS_JOBS.format(token=board.token, offset=offset)).raise_for_status().json()
        page = data.get("content") or []
        postings += page
        if len(postings) >= (data.get("totalFound") or 0) or len(page) < 100:
            break
    rows = []
    for j in postings:
        loc = j.get("location") or {}
        city = loc.get("city") or ""
        location = ", ".join(p for p in (city, "India" if loc.get("country") == "in" else "") if p)
        work_mode = (Job.WorkMode.REMOTE if loc.get("remote") else Job.WorkMode.HYBRID if loc.get("hybrid")
                     else infer_work_mode("", location, j.get("name", "")))
        rows.append(_row(
            source="smartrecruiters", external_id=f"{board.token}:{j['id']}", title=j.get("name"),
            company=board.company, location=location,
            url=f"https://jobs.smartrecruiters.com/{(j.get('company') or {}).get('identifier') or board.token}/{j['id']}",
            tags=[(j.get(k) or {}).get("label") for k in ("department", "function", "typeOfEmployment")],
            work_mode=work_mode, posted_at=_parse_dt(j.get("releasedDate")),
        ))
    return rows


def _india_location(cities, country_code: str) -> str:
    cities = list(dict.fromkeys(c for c in cities if c))
    place = ", ".join(cities[:4]) + (" +more" if len(cities) > 4 else "")
    return ", ".join(p for p in (place, "India" if country_code.upper() == "IN" else "") if p)


def _fetch_keka(board: JobBoard, client: httpx.Client) -> list[dict]:
    # The jobs API is keyed by the org's GUID, which only appears on the careers page.
    page = client.get(KEKA_CAREERS.format(token=board.token)).raise_for_status().text
    org = _KEKA_ORG_RE.search(page)
    if not org:
        raise ValueError("Keka org id not found on careers page")
    data = client.get(KEKA_JOBS.format(token=board.token, org=org.group(1))).raise_for_status().json()
    if not isinstance(data, list):
        raise ValueError("unexpected Keka payload")
    rows = []
    for j in data:
        locs = j.get("jobLocations") or []
        location = _india_location([loc.get("city") for loc in locs],
                                   "IN" if any(loc.get("countryCode") == "IN" for loc in locs) else "")
        rows.append(_row(
            source="keka", external_id=f"{board.token}:{j['id']}", title=j.get("title"), company=board.company,
            location=location, url=KEKA_JOB_URL.format(token=board.token, id=j["id"]),
            description=_clean_description(j.get("description") or ""),
            tags=[j.get("departmentName"), j.get("experience")], posted_at=_parse_dt(j.get("publishedOn")),
        ))
    return rows


def _fetch_freshteam(board: JobBoard, client: httpx.Client) -> list[dict]:
    data = client.get(FRESHTEAM_JOBS.format(token=board.token)).raise_for_status().json()
    branches = {b["id"]: b for b in data.get("branches") or []}
    roles = {r["id"]: r.get("name") for r in data.get("job_roles") or []}
    rows = []
    for j in data.get("jobs") or []:
        # New accounts come with a placeholder posting.
        if j.get("deleted") or not j.get("url") or (j.get("title") or "").strip().lower() == "sample job posting":
            continue
        branch = branches.get(j.get("branch_id")) or {}
        location = _india_location([branch.get("city")], branch.get("country_code") or "")
        rows.append(_row(
            source="freshteam", external_id=f"{board.token}:{j['id']}", title=j.get("title"), company=board.company,
            location=location, url=j["url"], description=_clean_description(j.get("description") or ""),
            tags=[roles.get(j.get("job_role_id"))],
            work_mode=Job.WorkMode.REMOTE if j.get("remote") else infer_work_mode("", location, j.get("title", "")),
            posted_at=_parse_dt(j.get("created_at")),
        ))
    return rows


def _workday_india_facet(facets) -> tuple[str, str] | None:
    """(facetParameter, id) of the "India" country value, wherever this tenant nests it."""
    for facet in facets or []:
        for value in facet.get("values") or []:
            if "values" in value:  # a facet group, e.g. locationMainGroup -> locationHierarchy1
                found = _workday_india_facet([value])
                if found:
                    return found
            elif (value.get("descriptor") or "").strip().lower() == "india":
                return facet["facetParameter"], value["id"]
    return None


def _workday_posted(text: str) -> datetime:
    # Only relative dates in the list ("Posted Today", "Posted 3 Days Ago", "Posted 30+ Days Ago").
    text = (text or "").lower()
    days = 0 if "today" in text else 1 if "yesterday" in text else None
    if days is None:
        m = _WORKDAY_POSTED_RE.search(text)
        days = int(m.group(1)) if m else 30
    return timezone.now() - timedelta(days=days)


class BotCheckBlocked(Exception):
    """The site answered with a bot check. We don't try to get past those."""


def _status(exc: Exception) -> int | None:
    return exc.response.status_code if isinstance(exc, httpx.HTTPStatusError) else None


def _refused(exc: Exception) -> bool:
    return isinstance(exc, BotCheckBlocked) or _status(exc) == 429


_workday_lock = threading.Lock()
_workday_last = 0.0


def _workday_pace() -> None:
    global _workday_last
    with _workday_lock:
        wait = _workday_last + WORKDAY_INTERVAL - time.monotonic()
        if wait > 0:
            time.sleep(wait)
        _workday_last = time.monotonic()


def _workday_send(send, url: str, **kwargs):
    """One paced Workday request, waiting and retrying when rate limited."""
    for backoff in (*WORKDAY_BACKOFF, None):
        _workday_pace()
        resp = send(url, **kwargs)
        if resp.status_code != 429:
            return resp.raise_for_status()
        if resp.headers.get("cf-mitigated") == "challenge":
            raise BotCheckBlocked("blocked by the site's bot check (Cloudflare challenge)")
        asked = resp.headers.get("retry-after", "")
        asked = int(asked) if asked.isdigit() else 0
        if backoff is None or asked > WORKDAY_MAX_WAIT:
            return resp.raise_for_status()
        time.sleep(max(backoff, asked))


def _fetch_workday(board: JobBoard, client: httpx.Client) -> list[dict]:
    # Big multinational tenants: only their India roles (the tenant's own India
    # location facet). Descriptions are fetched lazily per job (ensure_description).
    tenant, wd, site = board.token.split("/")
    host = WORKDAY_HOST.format(tenant=tenant, wd=wd)
    api = f"{host}/wday/cxs/{tenant}/{site}/jobs"

    def page(offset: int, facets: dict) -> dict:
        body = {"appliedFacets": facets, "limit": WORKDAY_PAGE, "offset": offset, "searchText": ""}
        return _workday_send(client.post, api, json=body).json()

    first = page(0, {})
    india = _workday_india_facet(first.get("facets"))
    facets = {india[0]: [india[1]]} if india else {}
    data = page(0, facets) if india else first
    total, postings = data.get("total") or 0, list(data.get("jobPostings") or [])
    cutoff = _max_age_cutoff()
    # Newest first, so once a whole page is too old to keep, the rest is as well.
    while (len(postings) < min(total, MAX_PER_BOARD) and data.get("jobPostings")
           and any(_workday_posted(j.get("postedOn")) >= cutoff for j in data["jobPostings"])):
        data = page(len(postings), facets)
        postings += data.get("jobPostings") or []
    rows = []
    for j in postings:
        path = j.get("externalPath")
        if not path:
            continue
        location = j.get("locationsText") or ""
        if india and not _INDIA_RE.search(location):
            location = f"India ({location})" if location else "India"
        rows.append(_row(
            source="workday", external_id=f"{tenant}:{path.rsplit('/', 1)[-1][-120:]}", title=j.get("title"),
            company=board.company, location=location, url=f"{host}/{site}{path}",
            posted_at=_workday_posted(j.get("postedOn")),
        ))
    return rows


def _fetch_oracle(board: JobBoard, client: httpx.Client) -> list[dict]:
    # Descriptions are fetched lazily per job (ensure_description).
    host, site = board.token.split("/")
    cutoff, rows = _max_age_cutoff(), []
    for offset in range(0, MAX_PER_BOARD, 100):
        data = client.get(ORACLE_JOBS.format(host=host, site=site, offset=offset)).raise_for_status().json()
        page = data["items"][0].get("requisitionList") or []
        rows += [
            _row(source="oracle", external_id=f"{host.split('.')[0]}:{site}:{j['Id']}", title=j.get("Title"),
                 company=board.company, location=j.get("PrimaryLocation"),
                 url=ORACLE_JOB_URL.format(host=host, site=site, id=j["Id"]), posted_at=_parse_dt(j.get("PostedDate")))
            for j in page if j.get("PrimaryLocationCountry") == "IN"
        ]
        if len(page) < 100 or _parse_dt(page[-1].get("PostedDate")) < cutoff:  # newest first
            break
    return rows


def _eightfold_get(client, host: str, path: str, newer_path: str) -> dict:
    """Sites on Eightfold's newer careers pages answer 403 on the older public API and use pcsx instead."""
    resp = client.get(f"https://{host}{path}", timeout=TIMEOUT)
    if resp.status_code == 403:
        return client.get(f"https://{host}{newer_path}", timeout=TIMEOUT).raise_for_status().json()["data"]
    return resp.raise_for_status().json()


def _fetch_eightfold(board: JobBoard, client: httpx.Client) -> list[dict]:
    # Ten per page; descriptions are fetched lazily per job (ensure_description).
    host, domain = board.token.split("/")
    cutoff, rows, offset = _max_age_cutoff(), [], 0
    while offset < MAX_PER_BOARD:
        if offset:
            time.sleep(EIGHTFOLD_INTERVAL)
        query = f"domain={domain}&start={offset}&location=India&sort_by=timestamp"
        data = _eightfold_get(client, host, f"/api/apply/v2/jobs?{query}&num=10", f"/api/pcsx/search?{query}&query=")
        page = data["positions"]
        posted = [_parse_dt(j.get("postedTs") or j.get("t_create")) for j in page]
        for j, posted_at in zip(page, posted):
            places = [p for p in j.get("locations") or [j.get("location") or ""] if mentions_india(p)]
            if not places:
                continue
            location = "; ".join(places[:4])
            rows.append(_row(
                source="eightfold", external_id=f"{domain}:{j['id']}", title=j.get("name"), company=board.company,
                location=location, url=f"https://{host}/careers/job/{j['id']}?domain={domain}", tags=[j.get("department")],
                work_mode=infer_work_mode(j.get("workLocationOption") or j.get("work_location_option") or "",
                                          location, j.get("name") or ""),
                posted_at=posted_at,
            ))
        offset += len(page)
        if not page or offset >= (data.get("count") or 0) or max(posted) < cutoff:  # newest first
            break
    return rows


def _fetch_rippling(board: JobBoard, client: httpx.Client) -> list[dict]:
    # One row per job and location, without a date; the date and description
    # come from the job itself, so only India roles are looked up.
    data = client.get(RIPPLING_JOBS.format(token=board.token)).raise_for_status().json()
    places: dict[str, list[str]] = {}
    for j in data:
        place = (j.get("workLocation") or {}).get("label") or ""
        if mentions_india(place):
            places.setdefault(j["uuid"], []).append(place)
    rows = []
    for uuid, found in list(places.items())[:MAX_PER_BOARD]:
        j = client.get(f"{RIPPLING_JOBS.format(token=board.token)}/{uuid}").raise_for_status().json()
        text = j.get("description") or {}
        rows.append(_row(
            source="rippling", external_id=f"{board.token}:{uuid}", title=j.get("name"), company=board.company,
            location="; ".join(dict.fromkeys(found)), url=j.get("url"),
            description=_clean_description(f"{text.get('role') or ''}{text.get('company') or ''}"),
            tags=[(j.get("department") or {}).get("name")], posted_at=_parse_dt(j.get("createdOn")),
        ))
    return rows


def _fetch_amazon(board: JobBoard, client: httpx.Client) -> list[dict]:
    cutoff, rows = _max_age_cutoff(), []
    for offset in range(0, MAX_PER_ATS["amazon"], 100):
        page = client.get(AMAZON_JOBS.format(token=board.token, offset=offset)).raise_for_status().json()["jobs"]
        for j in page:
            posted = datetime.strptime(j["posted_date"], "%B %d, %Y").replace(tzinfo=dt_tz.utc)
            rows.append(_row(
                source="amazon", external_id=f"amazon:{j['id_icims']}", title=j.get("title"), company=board.company,
                location=re.sub(r"\bIND$", "India", j.get("normalized_location") or j.get("location") or ""),
                url=f"https://www.amazon.jobs{j['job_path']}",
                description=_clean_description(
                    f"{j.get('description') or ''}<h3>Basic qualifications</h3>{j.get('basic_qualifications') or ''}"
                    f"<h3>Preferred qualifications</h3>{j.get('preferred_qualifications') or ''}"),
                tags=[j.get("job_category"), j.get("job_schedule_type")], posted_at=posted,
            ))
        if len(page) < 100 or rows[-1]["posted_at"] < cutoff:  # newest first
            break
    return rows


# ---------------------------------------------------------------------------
# Company careers sites without a public job API: their own search page, sitemap
# or the JSON behind their job list, within each site's robots.txt. India only.
# ---------------------------------------------------------------------------

def _text(fragment: str) -> str:
    return re.sub(r"\s+", " ", html.unescape(_TAG_RE.sub(" ", fragment or ""))).strip()


def _site_date(text: str) -> datetime | None:
    """A date as careers sites print it, or None: a missing date must not become "today"."""
    for fmt in ("%d %b %Y", "%b %d, %Y", "%d-%b-%Y", "%a %b %d %H:%M:%S UTC %Y"):
        try:
            return datetime.strptime(text.strip(), fmt).replace(tzinfo=dt_tz.utc)
        except ValueError:
            continue
    return None


def _open_job_page(client, url: str) -> str:
    """The page's HTML, or "" when the job closed after it was listed."""
    resp = client.get(url)
    return "" if resp.status_code in (404, 410) else resp.raise_for_status().text


def _job_posting(page: str) -> dict:
    """The schema.org JobPosting embedded in a job page, or {}."""
    for block in _LD_JSON_RE.findall(page):
        try:
            data = json.loads(block, strict=False)
        except ValueError:
            continue
        for item in data if isinstance(data, list) else [data]:
            if isinstance(item, dict) and item.get("@type") == "JobPosting":
                return item
    return {}


def _successfactors_place(text: str) -> str:
    """"Pune, MH, IN, 411001" -> "Pune, MH, India"; "" elsewhere ("Gary, IN, US" is Indiana)."""
    parts = [p.strip() for p in text.split(",")]
    if "IN" not in parts or "US" in parts:
        return ""
    return ", ".join(parts[:parts.index("IN")] + ["India"])


def _successfactors_description(page: str) -> str:
    """The contents of every itemprop="description" element (some sites split the posting over several)."""
    parts, end = [], 0
    for m in _SF_DESCRIPTION_RE.finditer(page):
        if m.start() < end:
            continue
        depth, end = 1, len(page)
        for tag in re.compile(rf"<(/?){m.group(1)}\b", re.I).finditer(page, m.end()):
            depth += -1 if tag.group(1) else 1
            if not depth:
                end = tag.start()
                break
        parts.append(page[m.end():end])
    return "<br>".join(parts)


def _fetch_successfactors(board: JobBoard, client: httpx.Client) -> list[dict]:
    # The public search page, newest first. Some sites leave the date out of the
    # list, so it's read from the job page; a few never state one.
    host, cutoff, known = board.token, _max_age_cutoff(), getattr(board, "known_jobs", {})
    rows, start, old, stop_opening = [], 0, 0, time.monotonic() + JOB_PAGES_SECONDS
    while start < MAX_PER_BOARD:
        page = client.get(SF_SEARCH.format(host=host, start=start)).raise_for_status().text
        listed = _SF_ROW_RE.findall(page)
        for item in listed:
            link, place = _SF_LINK_RE.search(item), _SF_PLACE_RE.search(item)
            place = _successfactors_place(_text(place.group(1))) if place else ""
            if not link or not place:
                continue
            url, external_id = f"https://{host}{html.unescape(link.group(1))}", f"{host}:{link.group(2)}"
            stated = _SF_DATE_RE.search(item)
            posted_at, description = _site_date(_text(stated.group(1))) if stated else None, ""
            if posted_at is None and external_id in known:
                posted_at = known[external_id]["posted_at"]
            if posted_at is None:
                if time.monotonic() > stop_opening:
                    continue
                job_page = _open_job_page(client, url)
                stated = _SF_PAGE_DATE_RE.search(job_page)
                posted_at = _site_date(stated.group(1)) if stated else None
                if posted_at is None:
                    if rows or old or not job_page:
                        continue
                    return _fetch_successfactors_undated(board, client)
                description = _clean_description(_successfactors_description(job_page))
            if posted_at < cutoff:
                old += 1
                if old >= OLD_IN_A_ROW:
                    return rows
                continue
            old = 0
            rows.append(_row(
                source="successfactors", external_id=external_id, title=_text(link.group(3)),
                company=board.company, location=place, url=url, description=description, posted_at=posted_at,
            ))
        start += len(listed)
        total = _SF_TOTAL_RE.search(page)
        if not start:
            return _fetch_successfactors_undated(board, client)  # newer layout: the list needs JavaScript
        if not listed or not total or start >= int(total.group(1)):
            break
    return rows


def _fetch_successfactors_undated(board: JobBoard, client: httpx.Client) -> list[dict]:
    """Sites that never say when a job was posted. Their sitemap is compared with
    board.first_seen: jobs already listed on the first sweep are of unknown age
    and never shown; later ones are dated by the sweep that found them."""
    host, urls = board.token, {}
    for url in _SITEMAP_LOC_RE.findall(client.get(f"https://{host}/sitemap.xml").raise_for_status().text):
        url = html.unescape(url)
        m = _SF_SITEMAP_JOB_RE.search(unquote(url))
        if m:
            urls[m.group(2)] = (url, f"{m.group(1).replace('-', ' ').title()}, India")
    seen = board.first_seen
    # A half-empty sitemap would make every returning job look new.
    if not urls or (len(urls) < len(seen) / 2 and board.consecutive_failures < DEACTIVATE_AFTER):
        raise ValueError(f"sitemap lists {len(urls)} India jobs, {len(seen)} known")
    if not seen:
        board.first_seen = dict.fromkeys(urls)
        return []
    known, rows, now, stop_opening = {}, [], timezone.now().isoformat(), time.monotonic() + JOB_PAGES_SECONDS
    for job_id, (url, place) in urls.items():
        if job_id in seen:
            known[job_id] = seen[job_id]
        elif time.monotonic() < stop_opening:  # the rest wait for the next sweep
            title = _OG_TITLE_RE.search(_open_job_page(client, url))
            if title:
                known[job_id] = [now, _text(title.group(1))]
        if known.get(job_id):
            found_at, title = known[job_id]
            rows.append(_row(source="successfactors", external_id=f"{host}:{job_id}", title=title,
                             company=board.company, location=place, url=url, posted_at=_parse_dt(found_at)))
    board.first_seen = known
    return rows


def _fetch_talentbrew(board: JobBoard, client: httpx.Client) -> list[dict]:
    # robots.txt closes /search-jobs/, so jobs come from the sitemap, whose URLs
    # carry the city and an id that grows over time; the rest is on the job page.
    sitemap = client.get(f"https://{board.token}/sitemap.xml").raise_for_status().text
    jobs = {int(job_id): url for url, city, job_id in _TB_JOB_RE.findall(sitemap)
            if mentions_india(city.replace("-", " "))}
    cutoff, known = _max_age_cutoff(), getattr(board, "known_jobs", {})
    rows, old, stop_opening = [], 0, time.monotonic() + JOB_PAGES_SECONDS
    for job_id in sorted(jobs, reverse=True)[:MAX_PER_BOARD]:
        external_id = f"{board.token}:{job_id}"
        job = known.get(external_id)
        if job is None:
            if time.monotonic() > stop_opening:
                continue
            j = _job_posting(_open_job_page(client, jobs[job_id]))
            places = j.get("jobLocation") or []
            addresses = [p.get("address") or {} for p in (places if isinstance(places, list) else [places])]
            cities = [a.get("addressLocality") for a in addresses if a.get("addressCountry") in ("India", "IN")]
            if not j.get("datePosted") or not cities:
                continue
            job = {"title": html.unescape(j.get("title") or ""), "posted_at": _parse_dt(j["datePosted"]),
                   "location": "; ".join(f"{c}, India" if c else "India" for c in dict.fromkeys(cities[:4])),
                   "description": _clean_description(html.unescape(j.get("description") or ""))}
        if job["posted_at"] < cutoff:
            old += 1
            if old >= OLD_IN_A_ROW:
                break
            continue
        old = 0
        rows.append(_row(source="talentbrew", external_id=external_id, company=board.company, url=jobs[job_id], **job))
    return rows


def _fetch_phenom(board: JobBoard, client: httpx.Client) -> list[dict]:
    # The list isn't in date order, so take every India role; descriptions are lazy.
    host, country, lang = board.token.split("/")
    query = {"lang": f"{lang}_{country}", "deviceType": "desktop", "country": country, "pageName": "search-results",
             "ddoKey": "refineSearch", "from": 0, "jobs": True, "counts": False, "size": PHENOM_PAGE,
             "jdsource": "facets", "siteType": "external", "keywords": "", "global": True,
             "selected_fields": {"country": ["India"]}}
    data = client.post(f"https://{host}/widgets", json=query, timeout=LEVER_TIMEOUT).raise_for_status().json()
    rows = []
    for j in (data["refineSearch"].get("data") or {}).get("jobs") or []:
        if j.get("country") != "India" or not j.get("postedDate"):
            continue
        location = ", ".join(p for p in (j.get("city"), "India") if p)
        rows.append(_row(
            source="phenom", external_id=f"{host}:{j['jobSeqNo']}", title=j.get("title"), company=board.company,
            location=location, url=f"https://{host}/{country}/{lang}/job/{j['jobSeqNo']}",
            tags=[j.get("category"), j.get("type")], posted_at=_parse_dt(j["postedDate"]),
        ))
    return rows


def _fetch_brassring(board: JobBoard, client: httpx.Client) -> list[dict]:
    host, partner, site = board.token.split("/")
    cutoff, rows = _max_age_cutoff(), []
    for page_number in range(1, MAX_PER_BOARD // 50 + 1):
        # formtext23 is the country facet on the one BrassRing site in the list (UBS).
        data = client.post(f"https://{host}/TgNewUI/Search/Ajax/ProcessSortAndShowMoreJobs", json={
            "partnerId": partner, "siteId": site, "keyword": "", "location": "", "keywordCustomSolrFields": "",
            "locationCustomSolrFields": "", "linkId": "", "Latitude": 0, "Longitude": 0,
            "facetfilterfields": {"Facet": [{"Name": "formtext23", "SelectedCount": 1, "Options": [
                {"OptionValue": "India", "OptionName": "India", "Selected": True}]}]},
            "powersearchoptions": {"PowerSearchOption": []}, "SortType": "LastUpdated", "pageNumber": page_number,
        }).raise_for_status().json()
        page = (data.get("Jobs") or {}).get("Job") or []
        for j in page:
            f = {q["QuestionName"]: q.get("Value") or "" for q in j["Questions"]}
            posted_at = _site_date(f.get("lastupdated", ""))
            if f.get("formtext23") != "India" or posted_at is None:
                continue
            rows.append(_row(
                source="brassring", external_id=f"{host}:{f['reqid']}", title=html.unescape(f.get("jobtitle", "")),
                company=board.company, location="India", url=j["Link"],
                description=_clean_description(f.get("jobdescription", "")),
                tags=[f.get("department", "").strip()], posted_at=posted_at,
            ))
        if len(page) < 50 or (rows and rows[-1]["posted_at"] < cutoff):  # newest first
            break
    return rows


def _fetch_avature(board: JobBoard, client: httpx.Client) -> list[dict]:
    cutoff, rows, offset = _max_age_cutoff(), [], 0
    while offset < MAX_PER_BOARD:
        page = client.get(AVATURE_SEARCH.format(site=board.token, offset=offset)).raise_for_status().text
        listed = _AVATURE_ROW_RE.findall(page)
        posted_at = None
        for item in listed:
            link, facts = _AVATURE_LINK_RE.search(item), _text(item)
            place, stated = _AVATURE_PLACE_RE.search(facts), re.search(r"\b\d{1,2} [A-Z][a-z]{2} \d{4}\b", facts)
            posted_at = _site_date(stated.group(0)) if stated else None
            if not link or not place or posted_at is None:
                continue
            rows.append(_row(
                source="avature", external_id=f"{board.token.split('/')[0]}:{link.group(2)}", title=_text(link.group(3)),
                company=board.company, location=f"{place.group(1)}, India", url=link.group(1), posted_at=posted_at,
            ))
        offset += len(listed)
        if not listed or (posted_at and posted_at < cutoff):  # newest first
            break
    return rows


def _fetch_ibm(board: JobBoard, client: httpx.Client) -> list[dict]:
    rows = []
    for offset in range(0, MAX_PER_ATS["ibm"], 100):
        hits = client.post(IBM_JOBS, json={
            "appId": "careers", "scopes": ["careers2"], "query": {"bool": {"must": []}},
            "post_filter": {"term": {"field_keyword_05": board.token}}, "size": 100, "from": offset,
            "sort": [{"dcdate": "desc"}], "lang": "zz", "localeSelector": {}, "sm": {"query": "", "lang": "zz"},
            "_source": ["title", "url", "body", "dcdate", "field_keyword_08", "field_keyword_17", "field_keyword_19"],
        }).raise_for_status().json()["hits"]["hits"]
        for j in (h["_source"] for h in hits):
            city = (j.get("field_keyword_19") or "").removesuffix(", IN").title()
            rows.append(_row(
                source="ibm", external_id=f"ibm:{j['url'].rpartition('=')[2]}", title=j.get("title"),
                company=board.company, location=", ".join(p for p in (city, "India") if p), url=j["url"],
                description=_clean_description(_html_lines(j.get("body") or "")), tags=[j.get("field_keyword_08")],
                work_mode=infer_work_mode(j.get("field_keyword_17") or ""), posted_at=_parse_dt(j["dcdate"]),
            ))
        if len(hits) < 100:
            break
    return rows


def _fetch_apple(board: JobBoard, client: httpx.Client) -> list[dict]:
    # Twenty per page, in the JSON the search page is rendered from.
    cutoff, rows = _max_age_cutoff(), []
    for page_number in range(1, MAX_PER_BOARD // 20 + 1):
        page = client.get(APPLE_JOBS.format(token=board.token, page=page_number)).raise_for_status().text
        search = json.loads(json.loads(_APPLE_DATA_RE.search(page).group(1)))["loaderData"]["search"]
        for j in search["searchResults"]:
            posted_at = _site_date(j.get("postingDate") or "")
            if posted_at is None:
                continue
            places = [p.get("name") for p in j.get("locations") or [] if p.get("countryName") == "India"]
            rows.append(_row(
                source="apple", external_id=f"apple:{j['positionId']}", title=j.get("postingTitle"),
                company=board.company, location="; ".join(p if p == "India" else f"{p}, India" for p in places[:4] if p),
                url=f"https://jobs.apple.com/en-in/details/{j['positionId']}/{j.get('transformedPostingTitle') or ''}",
                description=_clean_description(_html_lines(j.get("jobSummary") or "")),
                tags=[(j.get("team") or {}).get("teamName")], posted_at=posted_at,
            ))
        if len(search["searchResults"]) < 20 or (rows and rows[-1]["posted_at"] < cutoff):  # newest first
            break
    return rows


BOARD_FETCHERS = {
    JobBoard.ATS.GREENHOUSE: _fetch_greenhouse,
    JobBoard.ATS.LEVER: _fetch_lever,
    JobBoard.ATS.ASHBY: _fetch_ashby,
    JobBoard.ATS.SMARTRECRUITERS: _fetch_smartrecruiters,
    JobBoard.ATS.KEKA: _fetch_keka,
    JobBoard.ATS.WORKDAY: _fetch_workday,
    JobBoard.ATS.FRESHTEAM: _fetch_freshteam,
    JobBoard.ATS.ORACLE: _fetch_oracle,
    JobBoard.ATS.EIGHTFOLD: _fetch_eightfold,
    JobBoard.ATS.RIPPLING: _fetch_rippling,
    JobBoard.ATS.AMAZON: _fetch_amazon,
    JobBoard.ATS.SUCCESSFACTORS: _fetch_successfactors,
    JobBoard.ATS.TALENTBREW: _fetch_talentbrew,
    JobBoard.ATS.PHENOM: _fetch_phenom,
    JobBoard.ATS.BRASSRING: _fetch_brassring,
    JobBoard.ATS.AVATURE: _fetch_avature,
    JobBoard.ATS.IBM: _fetch_ibm,
    JobBoard.ATS.APPLE: _fetch_apple,
}


def fetch_board(board: JobBoard, client: httpx.Client) -> list[dict]:
    # Paged APIs (Workday) can repeat a posting across pages; one row per id
    # keeps the bulk upsert from touching the same row twice.
    rows = list({r["external_id"]: r for r in BOARD_FETCHERS[board.ats](board, client)
                 if r.get("url")}.values())  # _row blanks non-http(s) links
    rows.sort(key=lambda r: r["posted_at"], reverse=True)
    return rows[:MAX_PER_ATS.get(board.ats, MAX_PER_BOARD)]


def sync_boards_from_file() -> int:
    """Insert any board in data/job_boards.json that isn't in the DB yet.
    Never re-activates or edits existing rows, so admin changes stick."""
    try:
        entries = json.loads(BOARDS_FILE.read_text())
    except (OSError, ValueError) as exc:
        logger.warning("job boards file unreadable: %s", exc)
        return 0
    existing = set(JobBoard.objects.order_by().values_list("ats", "token"))
    missing = [JobBoard(ats=e["ats"], token=e["token"], company=e["company"][:200])
               for e in entries if (e["ats"], e["token"]) not in existing]
    if not missing:
        return 0
    JobBoard.objects.bulk_create(missing, ignore_conflicts=True)
    return JobBoard.objects.count() - len(existing)


# ---------------------------------------------------------------------------
# Persistence
# ---------------------------------------------------------------------------

UPDATE_FIELDS = ["title", "company", "location", "url", "tags", "work_mode", "in_india", "posted_at", "fetched_at",
                 "board"]


def _max_age_cutoff():
    return timezone.now() - timedelta(days=settings.JOB_MAX_AGE_DAYS)


def _upsert(rows: list[dict], board: JobBoard | None = None) -> set[str]:
    """Bulk upsert rows of one source; returns every external_id seen.
    Only new or changed rows are written (most of a re-sweep is unchanged), and
    skills are only re-extracted for new or retitled rows. Postings older than
    JOB_MAX_AGE_DAYS are skipped (and so left out of the returned ids)."""
    cutoff = _max_age_cutoff()
    rows = list({r["external_id"]: r for r in rows if r["posted_at"] >= cutoff}.values())  # one per id for ON CONFLICT
    if not rows:
        return set()
    source = rows[0]["source"]
    ids = [r["external_id"] for r in rows]
    # Lazy-description rows carry none in the list payload, so don't wipe the
    # description and what was derived from it once filled in.
    fields = UPDATE_FIELDS + ([] if source in LAZY_DESCRIPTION_SOURCES else ["description", "skills", "level", "exp_min", "exp_max"])
    compared = [f for f in fields if f not in ("fetched_at", "board", "skills")]
    known = {eid: (board_id, skills, dict(zip(compared, vals))) for eid, board_id, skills, *vals in
             Job.objects.filter(source=source, external_id__in=ids).order_by()
             .values_list("external_id", "board_id", "skills", *compared)}
    board_id = board.pk if board else None
    now = timezone.now()
    objs = []
    for r in rows:
        old_board, skills, old = known.get(r["external_id"], (None, None, None))
        # Workday supplies a calendar day. Keep the original time when a later
        # sweep resolves its relative label to the same date.
        if old is not None and source == "workday" and old["posted_at"].date() == r["posted_at"].date():
            r["posted_at"] = old["posted_at"]
        if old is not None and source in LAZY_DESCRIPTION_SOURCES and not r["work_mode"]:
            r["work_mode"] = old["work_mode"]  # learned from the description, which the list lacks
        if old is not None and old_board == board_id and all(old[f] == r[f] for f in compared):
            continue
        if old is None or old["title"] != r["title"]:  # skill extraction is the costly step
            skills = job_skills(r["title"], r["tags"], r["description"])
        objs.append(Job(board=board, skills=skills, fetched_at=now, **r))
    if objs:
        Job.objects.bulk_create(objs, update_conflicts=True, unique_fields=["source", "external_id"],
                                update_fields=fields)
    return set(ids)


def _save_board_result(board: JobBoard, rows: list[dict] | None, exc: Exception | None = None) -> None:
    board.last_fetched_at = timezone.now()
    if rows is None:
        board.last_error = f"{type(exc).__name__}: {exc}"[:200]
        # Being rate limited says nothing about whether the board still exists.
        if _status(exc) != 429:
            board.consecutive_failures += 1
        if board.consecutive_failures >= DEACTIVATE_AFTER:
            board.is_active = False
            if _status(exc) in (404, 410):  # the board is gone: its roles can't be confirmed open
                Job.objects.filter(board=board).delete()
        board.save(update_fields=["last_fetched_at", "consecutive_failures", "last_error", "is_active"])
        return
    seen = _upsert(rows, board)
    # Roles the company has closed drop out of its board -> remove them here.
    Job.objects.filter(board=board).exclude(external_id__in=seen).delete()
    board.consecutive_failures = 0
    board.last_error = ""
    board.last_job_count = len(rows)
    fields = ["last_fetched_at", "consecutive_failures", "last_error", "last_job_count"]
    if board.ats == JobBoard.ATS.SUCCESSFACTORS:
        fields.append("first_seen")
    if not board.is_active:  # switched off earlier and answering again (else leave an admin's mid-sweep change alone)
        board.is_active = True
        fields.append("is_active")
    board.save(update_fields=fields)


def boards_to_sweep() -> list[JobBoard]:
    """Active boards, plus those that switched themselves off and are due another
    try. A board an admin switched off (too few failures) stays off."""
    due = Q(is_active=False, consecutive_failures__gte=DEACTIVATE_AFTER,
            last_fetched_at__lt=timezone.now() - RECHECK_OFF_AFTER)
    return list(JobBoard.objects.filter(Q(is_active=True) | due))


def _refresh_workday(boards: list[JobBoard], client: httpx.Client) -> tuple[int, int]:
    """Workday boards one at a time. After WORKDAY_GIVE_UP_AFTER rate-limited
    in a row on one data centre its other boards are skipped, untouched; least
    recently tried go first, so the skipped ones lead the next sweep."""
    ok = failed = 0
    limited: dict[str, int] = {}
    boards = sorted(boards, key=lambda b: (b.last_fetched_at is not None, b.last_fetched_at))
    for board in boards:
        centre = board.token.partition("/")[2].partition("/")[0]
        if limited.get(centre, 0) >= WORKDAY_GIVE_UP_AFTER:
            failed += 1
            continue
        try:
            rows = fetch_board(board, client)
        except Exception as exc:
            limited[centre] = limited.get(centre, 0) + 1 if _status(exc) == 429 else 0
            if limited[centre] == WORKDAY_GIVE_UP_AFTER:
                logger.warning("workday %s keeps rate limiting, skipping its other boards: %s", centre, exc)
            _save_board_result(board, None, exc)
            failed += 1
            continue
        limited[centre] = 0
        try:
            _save_board_result(board, rows)
            ok += 1
        except Exception:
            logger.exception("saving board %s failed", board)
            failed += 1
    return ok, failed


def _with_known_jobs(board: JobBoard) -> JobBoard:
    """Attach the board's stored jobs, so its fetcher only opens pages it hasn't read.
    Runs on the sweep thread: fetch threads don't use the database."""
    if board.ats in OPENS_JOB_PAGES:
        board.known_jobs = {j.pop("external_id"): j for j in Job.objects.filter(board=board).values(
            "external_id", "title", "location", "posted_at")}
    return board


def refresh_boards(boards=None) -> tuple[int, int]:
    """Fetch every board due (Workday one at a time, the rest concurrently). Returns (ok, failed)."""
    if boards is None:
        sync_boards_from_file()
        boards = boards_to_sweep()
    workday = [b for b in boards if b.ats == JobBoard.ATS.WORKDAY]
    ok = failed = 0
    headers = {"User-Agent": "EvaluLabs-Jobs/1.0 (+https://evalulabs.dev)"}
    with httpx.Client(timeout=TIMEOUT, headers=headers, follow_redirects=True) as client:
        # Second pass retries this sweep's failures at low concurrency (timeouts under load are common).
        pending, workers = [b for b in boards if b.ats != JobBoard.ATS.WORKDAY], max(1, settings.JOB_FETCH_CONCURRENCY)
        for last_pass in (False, True):
            retry = []
            with ThreadPoolExecutor(max_workers=workers) as pool:
                # Submit in small batches: fetching outpaces the single DB-writing
                # thread, and finished futures hold their whole payload in RAM
                # until consumed. Batching keeps a sweep's footprint bounded.
                for start in range(0, len(pending), workers * 2):
                    futures = {pool.submit(fetch_board, _with_known_jobs(b), client): b for b in pending[start:start + workers * 2]}
                    for fut in as_completed(futures):
                        board = futures.pop(fut)
                        try:
                            rows = fut.result()
                        except Exception as exc:  # network/shape errors on one board never stop the sweep
                            if not last_pass:
                                retry.append(board)
                                continue
                            _save_board_result(board, None, exc)
                            failed += 1
                            continue
                        try:
                            _save_board_result(board, rows)
                            ok += 1
                        except Exception:
                            logger.exception("saving board %s failed", board)
                            failed += 1
                        finally:
                            del rows, fut
            pending, workers = retry, min(workers, 4)
            if not pending:
                break
        wd_ok, wd_failed = _refresh_workday(workday, client)
    return ok + wd_ok, failed + wd_failed


def refresh_jobs() -> tuple[int, list[str]]:
    """Pull every aggregator feed (one failing feed doesn't block the others). Returns jobs upserted."""
    count, errors = 0, []
    for fetch in FETCHERS:
        try:
            rows = fetch()
        except Exception as exc:  # network/shape errors must never break the request
            logger.warning("job feed %s failed: %s", fetch.__name__, exc)
            errors.append(f"{fetch.__name__}: {exc}"[:100])
            continue
        count += len(_upsert(rows))
    return count, errors


def _release_memory() -> None:
    """Hand a finished sweep's freed memory back to the OS. CPython/glibc keep
    it resident otherwise, so RAM (what the host bills) ratchets up per sweep."""
    gc.collect()
    try:
        ctypes.CDLL("libc.so.6").malloc_trim(0)
    except (OSError, AttributeError):  # not glibc (macOS/Windows dev)
        pass


def run_sweep() -> None:
    """One full refresh: aggregator feeds + every company board, then stats."""
    try:
        _run_sweep()
    finally:
        _release_memory()


def _run_sweep() -> None:
    _, errors = refresh_jobs()
    ok, failed = refresh_boards()
    # Postings organizations make on EvaluLabs (source "evalulabs") follow their
    # own lifecycle in apps/enterprise/openings.py, not the feed's JOB_MAX_AGE_DAYS.
    Job.objects.filter(posted_at__lt=_max_age_cutoff()).exclude(source="evalulabs").delete()
    try:
        backfill_descriptions()
    except Exception:
        logger.exception("description backfill failed")
    india = Q(in_india=True)
    stats = Job.objects.aggregate(
        jobs_count=Count("pk"),
        companies_count=Count("company", distinct=True),
        india_jobs_count=Count("pk", filter=india),
        india_companies_count=Count("company", distinct=True, filter=india),
    )
    JobFeedState.objects.update_or_create(pk=1, defaults={
        "last_finished_at": timezone.now(),
        "last_error": "; ".join(errors)[:300],
        "boards_ok": ok,
        "boards_failed": failed,
        **stats,
    })


def _run_sweep_in_thread() -> None:
    try:
        run_sweep()
    except Exception:
        logger.exception("job sweep failed")
    finally:
        close_old_connections()


# A sweep takes minutes (paced Workday requests included); one still "running"
# after this died with its process.
STUCK_SWEEP = timedelta(hours=2)


def _sweep_due(state, interval):
    if not state or not state.last_refreshed_at:
        return True
    since = timezone.now() - state.last_refreshed_at
    return since >= interval or (is_sweeping(state) and since >= STUCK_SWEEP)


def claim_sweep(interval: timedelta) -> bool:
    """Skip a transaction and row lock on normal page visits. Recheck under
    lock before claiming, since another process may have started meanwhile."""
    if not _sweep_due(JobFeedState.objects.filter(pk=1).first(), interval):
        return False
    with transaction.atomic():
        state, _ = JobFeedState.objects.select_for_update().get_or_create(pk=1)
        if not _sweep_due(state, interval):
            return False
        # Stamp before fetching: a failing feed is retried next interval, not on every request.
        state.last_refreshed_at = timezone.now()
        state.save(update_fields=["last_refreshed_at"])
    return True


def refresh_if_stale() -> bool:
    """Request-path fallback. With the job_sweeper service running
    (JOB_SWEEPER_EXTERNAL) it owns the schedule and requests only step in once
    the feed is twice as stale, i.e. the sweeper is down. The sweep runs
    off-request (inline when JOB_REFRESH_SYNC, e.g. tests)."""
    hours = settings.JOB_REFRESH_HOURS * (2 if settings.JOB_SWEEPER_EXTERNAL else 1)
    if not claim_sweep(timedelta(hours=hours)):
        return False
    if settings.JOB_REFRESH_SYNC:
        run_sweep()
    else:
        threading.Thread(target=_run_sweep_in_thread, name="job-sweep", daemon=True).start()
    return True


def is_sweeping(state: JobFeedState | None) -> bool:
    if not state or not state.last_refreshed_at:
        return False
    return not state.last_finished_at or state.last_finished_at < state.last_refreshed_at


def _fetch_description_html(job: Job, client=httpx) -> str:
    token, _, post_id = job.external_id.partition(":")
    if job.source == "workday":
        # https://<tenant>.<wdN>.myworkdayjobs.com/<site>/job/... -> .../wday/cxs/<tenant>/<site>/job/...
        host, _, path = job.url.partition(".myworkdayjobs.com/")
        api = f"{host}.myworkdayjobs.com/wday/cxs/{token}/{path}"
        # A candidate opening one job (plain httpx) shouldn't wait behind the sweep's pacing.
        data = (client.get(api, timeout=TIMEOUT).raise_for_status() if client is httpx
                else _workday_send(client.get, api, timeout=TIMEOUT)).json()
        return (data.get("jobPostingInfo") or {}).get("jobDescription") or ""
    if job.source == "greenhouse":
        data = client.get(GREENHOUSE_JOB.format(token=token, id=post_id), timeout=TIMEOUT).raise_for_status().json()
        return html.unescape(data.get("content") or "")
    if job.source == "oracle":
        host, _, path = job.url.partition("://")[2].partition("/")
        site = path.partition("/sites/")[2].partition("/")[0]
        url = ORACLE_JOB.format(host=host, site=site, id=job.external_id.rpartition(":")[2])
        items = client.get(url, timeout=TIMEOUT).raise_for_status().json().get("items") or [{}]
        return "".join(items[0].get(k) or "" for k in (
            "ExternalDescriptionStr", "ExternalResponsibilitiesStr", "ExternalQualificationsStr"))
    if job.source == "eightfold":
        data = _eightfold_get(client, job.url.partition("://")[2].partition("/")[0],
                              f"/api/apply/v2/jobs/{post_id}?domain={token}",
                              f"/api/pcsx/position_details?position_id={post_id}&domain={token}&hl=en")
        return data.get("job_description") or data.get("jobDescription") or ""
    if job.source in ("successfactors", "talentbrew", "phenom", "avature"):
        page = client.get(job.url, timeout=TIMEOUT, follow_redirects=True).raise_for_status().text
        if job.source == "successfactors":
            return _successfactors_description(page)
        if job.source == "talentbrew":
            return html.unescape(_job_posting(page).get("description") or "")
        if job.source == "phenom":
            detail, _ = json.JSONDecoder(strict=False).raw_decode("{" + page.partition('"jobDetail":{')[2])
            return ((detail.get("data") or {}).get("job") or {}).get("description") or ""
        return "<br>".join(_AVATURE_FIELD_RE.findall(page))
    data = client.get(SMARTRECRUITERS_JOB.format(token=token, id=post_id), timeout=TIMEOUT).raise_for_status().json()
    sections = ((data.get("jobAd") or {}).get("sections") or {}).values()
    return "".join(f"<h3>{s.get('title') or ''}</h3>{s.get('text') or ''}" for s in sections if s.get("text"))


DESCRIPTION_FIELDS = ["description", "skills", "level", "exp_min", "exp_max", "work_mode"]


def _populate_description(job: Job, client, raise_refused: bool = False) -> bool:
    """Network and parsing only. The sweep thread owns all database writes."""
    try:
        content = _fetch_description_html(job, client)
    except Exception as exc:
        if raise_refused and _refused(exc):
            raise
        logger.info("%s description fetch failed for %s: %s", job.source, job.pk, exc)
        return False
    job.description = _clean_description(content)[:MAX_DESCRIPTION]
    if not job.description:
        return False
    job.skills = job_skills(job.title, job.tags, job.description)
    job.level = infer_level(job.title, job.description) or job.level
    job.exp_min, job.exp_max = infer_years(job.title, job.description, job.level)
    if not job.work_mode:
        job.work_mode = infer_work_mode("", job.location, job.title, job.description)
    return True


def ensure_description(job: Job) -> Job:
    """Also fill a missing description immediately when a candidate opens a job."""
    if not job.description and job.source in LAZY_DESCRIPTION_SOURCES and job.board_id:
        if _populate_description(job, httpx):
            job.save(update_fields=DESCRIPTION_FIELDS)
    return job


def backfill_descriptions(limit: int | None = None) -> int:
    """Fetch missing descriptions for lazy-source jobs, newest (and India) first, so
    their experience and work mode come from the posting before anyone filters on
    them. Bounded per sweep; the rest are picked up by later sweeps. Returns the
    number of jobs that now have a description."""
    limit = settings.JOB_DESCRIPTION_BACKFILL if limit is None else limit
    if limit <= 0:
        return 0
    # A switched-off board's postings can't be fetched either.
    missing = Job.objects.filter(source__in=LAZY_DESCRIPTION_SOURCES, description="", board__is_active=True)
    newest = missing.order_by("-in_india", "-posted_at", "pk").values_list("pk", flat=True)
    workday_ids = list(newest.filter(source="workday")[:min(limit, WORKDAY_DESCRIPTIONS)])
    ids = list(newest.exclude(source="workday")[:limit - len(workday_ids)])
    if not ids and not workday_ids:
        return 0

    # Bound both the fetched payload and Django's bulk-update expressions.
    # Keep only IDs across batches, not 1,500 models with full descriptions.
    batch_size = 50
    workers = max(1, settings.JOB_FETCH_CONCURRENCY)
    updated = 0

    def fill(pks, fetch_all) -> None:
        nonlocal updated
        for start in range(0, len(pks), batch_size):
            jobs = list(missing.filter(pk__in=pks[start:start + batch_size]).order_by())
            ready = [job for job, filled in zip(jobs, fetch_all(jobs)) if filled]
            # A candidate may have already opened the job while we fetched it.
            if ready:
                updated += missing.bulk_update(ready, DESCRIPTION_FIELDS)

    refused = set()  # sites that turned us away; skipped for the rest of this sweep

    def populate(job) -> bool:
        # Greenhouse and SmartRecruiters each serve every company from one API.
        host = job.source if job.source in ("greenhouse", "smartrecruiters") else urlsplit(job.url).netloc
        # Workday rate limits per data centre, but shows a bot check per company.
        centre = host.split(".")[1] if job.source == "workday" else host
        if refused & {host, centre}:
            return False
        try:
            return _populate_description(job, client, raise_refused=True)
        except Exception as exc:
            logger.warning("%s refused a description, skipping its others: %s", host, exc)
            refused.add(host if isinstance(exc, BotCheckBlocked) else centre)
            return False

    with httpx.Client(timeout=TIMEOUT) as client:
        with ThreadPoolExecutor(max_workers=workers) as pool:
            fill(ids, lambda jobs: pool.map(populate, jobs))
        fill(workday_ids, lambda jobs: map(populate, jobs))
    return updated
