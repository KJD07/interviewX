"""Conservative extraction of published hiring addresses from posting HTML."""

import re
from html.parser import HTMLParser
from urllib.parse import unquote

EMAIL_RE = re.compile(
    r"(?<![\w.+%@-])([a-z0-9][a-z0-9._%+-]*@[a-z0-9](?:[a-z0-9-]*[a-z0-9])?"
    r"(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)*\.[a-z]{2,63})(?![\w@-]|\.[\w.])",
    re.I | re.ASCII,
)
VENDOR_DOMAINS = (
    "ashbyhq.com", "greenhouse.io", "greenhouse.com", "lever.co", "smartrecruiters.com",
    "myworkdayjobs.com", "myworkdaysite.com", "workday.com", "keka.com", "freshteam.com",
    "icims.com", "workable.com", "bamboohr.com", "jobvite.com", "recruitee.com", "applytojob.com",
    "jazzhr.com", "breezy.hr", "teamtailor.com", "bamboohr.co.uk", "personio.com", "personio.de",
    "remotive.com", "arbeitnow.com", "indeed.com", "linkedin.com",
)
HIRING_INBOXES = {"careers", "jobs", "hr", "hiring", "talent", "recruitment", "ta"}
INVITATION = re.compile(
    r"\b(?:apply\s+(?:at|to|via|by\s+email(?:ing)?|here)"
    r"|(?:e-?mail|send|submit|forward)\s+(?:us\s+)?(?:your\s+|a\s+)?"
    r"(?:r[ée]sum[ée]|cv|application|cover letter)\b"
    r"|(?:r[ée]sum[ée]|cv|applications?)\s+(?:to|at|via)"
    r"|(?:e-?mail|write to|contact|reach out to)\s+(?:our\s+|the\s+)?(?:hiring|recruit(?:ment|ing)|talent acquisition)\s+team"
    r"|(?:questions|enquir(?:y|ies)|inquir(?:y|ies))\s+(?:about|regarding|on)\s+(?:this|the)\s+(?:role|job|position|opening))\b",
    re.I,
)
EXCLUDED_CONTEXT = re.compile(
    r"\b(?:accommodations?|disabilit\w*|accessibility|reasonable adjustments?|"
    r"privacy|data protection|data rights?|personal data|human review|automated decision\w*|"
    r"legal|security|press|media inquir\w*|(?:customer|technical|it|for) support|support (?:team|requests?)|"
    r"agenc(?:y|ies)|third.party recruit\w*|unsolicited|fraud\w*|scams?|phishing|"
    r"impersonat\w*|(?:claiming|purporting) to be|report (?:a|any|the) violation|"
    r"(?:verify|verifying|verification of) (?:any |a |the )?job (?:offers?|opportunit\w*)|"
    r"(?:ex[- ]employee|former employee|employment) verification|"
    r"(?:only|never)\s+(?:e-?mail|contact|communicate)|"
    r"(?:e-?mails?|messages?|communication)\s+(?:will\s+)?(?:only\s+)?(?:come|originate)\s+from)\b",
    re.I,
)
EXCLUDED_INBOX = re.compile(r"(?:^|[._+-])(?:privacy|dpo|legal|security|press|media|support|fraud|accommodations?|accessibility)(?:$|[._+-])")
BLOCK_TAGS = {
    "address", "article", "aside", "br", "div", "dl", "dt", "dd", "footer", "form",
    "h1", "h2", "h3", "h4", "h5", "h6", "header", "li", "ol", "p", "section", "td", "tr", "ul",
}
HIDDEN_TAGS = {"script", "style", "template", "noscript"}
CONTEXT_BREAK = re.compile(r"[;\r\n]+|(?<=[.!])\s+(?=[A-Z])")


def is_within_domain(host: str, domain: str) -> bool:
    return host == domain or host.endswith("." + domain)


def is_vendor_domain(host: str) -> bool:
    return any(is_within_domain(host, domain) for domain in VENDOR_DOMAINS)


def normalize_address(value: str) -> str:
    address = value.strip().lower()
    if len(address) > 254 or not EMAIL_RE.fullmatch(address):
        return ""
    local, host = address.rsplit("@", 1)
    if len(local) > 64 or ".." in local or local.endswith(".") or is_vendor_domain(host) or EXCLUDED_INBOX.search(local):
        return ""
    return address


class _ContactHTML(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.parts = []
        self.hidden = None
        self.href = ""

    def handle_starttag(self, tag, attrs):
        if self.hidden:
            return
        if tag in HIDDEN_TAGS:
            self.hidden = tag
        elif tag in BLOCK_TAGS:
            self.parts.append("\n")
        elif tag == "a":
            href = dict(attrs).get("href") or ""
            if href.lower().startswith("mailto:"):
                self.href = normalize_address(unquote(href[7:].split("?", 1)[0]))

    def handle_endtag(self, tag):
        if self.hidden:
            if tag == self.hidden:
                self.hidden = None
            return
        if tag in BLOCK_TAGS:
            self.parts.append("\n")
        elif tag == "a" and self.href:
            self.parts.append(f" {self.href} ")
            self.href = ""

    def handle_data(self, data):
        if not self.hidden:
            self.parts.append(data)


def published_addresses(raw_html: str):
    """Yield addresses with their nearest visible clause, including mailto targets."""
    # Skip parsing the great majority of postings without any email syntax.
    if not re.search(r"@|mailto:|&#0*64;|&#x0*40;|&commat;", raw_html, re.I):
        return
    parser = _ContactHTML()
    if re.search(r"<[a-z][^>]*>", raw_html, re.I):
        raw_html = re.sub(r"[\r\n]+", " ", raw_html)
    parser.feed(raw_html)
    parser.close()
    for clause in CONTEXT_BREAK.split("".join(parser.parts)):
        for match in EMAIL_RE.finditer(clause):
            address = normalize_address(match[0])
            if address:
                # Preserve the purpose of the whole clause when checking exclusions.
                yield address, clause[max(0, match.start() - 240):match.end() + 160]


def extract_contact_email(raw_html: str) -> str:
    """Return one unambiguous address backed by an explicit invitation to apply."""
    accepted = set()
    rejected = set()
    for address, context in published_addresses(raw_html):
        if EXCLUDED_CONTEXT.search(context):
            rejected.add(address)
        elif INVITATION.search(context):
            accepted.add(address)
    eligible = accepted - rejected
    return next(iter(eligible)) if len(eligible) == 1 else ""
