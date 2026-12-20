"""Find company-owned hiring inboxes for human review."""

import json
import re
from collections import defaultdict
from urllib.parse import urljoin, urlsplit, urlunsplit
from urllib.robotparser import RobotFileParser

import httpx
from django.db.models.functions import Lower

from .contacts import EXCLUDED_CONTEXT, HIRING_INBOXES, is_vendor_domain, is_within_domain, normalize_address, published_addresses
from .discovery import COMPANIES_FILE
from .models import JobBoard, SuppressedHiringEmail
from .role_practice import company_key

HIRING_EMAILS_FILE = COMPANIES_FILE.with_name("hiring_emails.json")
USER_AGENT = "EvaluLabsHiringInbox"
SITE_PREFIXES = {"www", "careers", "career", "jobs", "hiring", "recruitment"}
MAX_REDIRECTS = 4


def company_domain(url: str) -> str:
    host = urlsplit(url).hostname or ""
    prefix, _, root = host.partition(".")
    return root if prefix in SITE_PREFIXES else host


def _company_url(url: str, domain: str) -> bool:
    parts = urlsplit(url)
    return (parts.scheme == "https" and bool(parts.hostname) and not parts.username and not parts.password
            and is_within_domain(parts.hostname, domain) and not is_vendor_domain(parts.hostname))


def _get(client, url):
    try:
        return client.get(url)
    except httpx.HTTPError:
        return None


def _robots(client, origin, domain):
    url = urljoin(origin, "/robots.txt")
    for _ in range(MAX_REDIRECTS + 1):
        response = _get(client, url)
        if response is None:
            break
        if response.is_redirect:
            url = str(response.next_request.url) if response.next_request else ""
            if not _company_url(url, domain):
                break
            continue
        parser = RobotFileParser()
        if response.status_code in (404, 410):
            parser.parse([])
        elif response.is_success:
            parser.parse(response.text.splitlines())
        else:
            break
        return parser
    return None


def _robots_allows(parser, url):
    if parser is None or not parser.can_fetch(USER_AGENT, url):
        return False
    # RobotFileParser handles prefix rules. Also respect wildcard rules.
    entry = next((entry for entry in parser.entries if entry.applies_to(USER_AGENT)), parser.default_entry)
    if entry is None:
        return True
    parts = urlsplit(url)
    path = parts.path + ("?" + parts.query if parts.query else "")
    for rule in entry.rulelines:
        if rule.allowance or ("%2A" not in rule.path and not rule.path.endswith("%24")):
            continue
        pattern = re.escape(rule.path).replace("%2A", ".*")
        if pattern.endswith("%24"):
            pattern = pattern[:-3] + "$"
        if re.match(pattern, path):
            return False
    return True


def _read_page(client, url, domain, robots):
    for _ in range(MAX_REDIRECTS + 1):
        if not _company_url(url, domain):
            return None
        parts = urlsplit(url)
        origin = urlunsplit((parts.scheme, parts.netloc, "", "", ""))
        if origin not in robots:
            robots[origin] = _robots(client, origin, domain)
        if not _robots_allows(robots[origin], url):
            return None
        response = _get(client, url)
        if response is None or (not response.is_success and not response.is_redirect):
            return None
        if response.is_redirect and response.next_request:
            url = str(response.next_request.url)
        elif response.is_success and "text/html" in response.headers.get("content-type", ""):
            return response
        else:
            return None
    return None


def find_company_inbox(company: dict) -> dict | None:
    careers = company.get("careers_url", "")
    domain = company_domain(careers)
    if not domain or not _company_url(careers, domain):
        return None
    home = f"https://{domain}/"
    pages = dict.fromkeys([careers, home, urljoin(home, "contact"), urljoin(home, "contact-us")])
    found = {}
    excluded = set()
    robots = {}
    with httpx.Client(timeout=8, headers={"User-Agent": USER_AGENT}) as client:
        for page in pages:
            response = _read_page(client, page, domain, robots)
            if response is None:
                continue
            for address, context in published_addresses(response.text):
                local, host = address.rsplit("@", 1)
                if local not in HIRING_INBOXES or not is_within_domain(host, domain):
                    continue
                if EXCLUDED_CONTEXT.search(context):
                    excluded.add(address)
                else:
                    found.setdefault(address, str(response.url))

    for address, page in found.items():
        if address not in excluded:
            return {"company": company["company"], "address": address, "page": page}
    return None


def load_reviewed_inboxes(path, companies, *, dry_run=False) -> int:
    domains = {company_key(c["company"]): company_domain(c.get("careers_url", "")) for c in companies}
    selected = defaultdict(set)
    for row in json.loads(path.read_text(encoding="utf-8")):
        key = company_key(row["company"])
        domain = domains.get(key)
        address = normalize_address(row["address"])
        if domain and address and _company_url(row["page"], domain):
            local, host = address.rsplit("@", 1)
            if local in HIRING_INBOXES and is_within_domain(host, domain):
                selected[key].add(address)
    blocked = set(SuppressedHiringEmail.objects.values_list(Lower("email"), flat=True))
    count = 0
    for pk, company in JobBoard.objects.filter(hiring_email="").values_list("pk", "company"):
        addresses = selected.get(company_key(company), set())
        if len(addresses) != 1:
            continue
        address = next(iter(addresses))
        if address not in blocked:
            if dry_run:
                count += 1
            else:
                count += JobBoard.objects.filter(pk=pk, hiring_email="").update(hiring_email=address)
    return count
