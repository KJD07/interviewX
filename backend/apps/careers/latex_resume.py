"""
"Match this JD": tailor a candidate's LaTeX resume to one job posting, then
compile it to PDF. Deterministic rules + a local pdflatex — no LLM, no paid
API, so it costs nothing per use.

What the tailoring is allowed to do (it never invents experience):
  * spell out skills the resume already *implies* (React -> JavaScript),
    because ATS keyword filters match literal words;
  * add a missing posting skill only when the candidate already shows it
    elsewhere — their candidate profile (skills, certifications, projects,
    experience notes, uploaded resume) — or ticks it themselves as one they
    have really used;
  * respell skills the resume already has into the posting's wording
    (ReactJS -> React, Postgres -> PostgreSQL, ML -> Machine Learning (ML));
  * name the target role in an existing summary.
It never edits job titles, employers, dates, degrees, numbers or bullet
points. The candidate's saved LaTeX is never modified: every run returns a
new copy (careers.TailoredResume).

Layout is preserved: no section is added (unless the candidate opts into a
Summary section), added skills go into a copy of the template's own last
skills row so fonts and spacing match, and the result is compiled and read
back like an ATS would — it never has more pages than the original (changes
are scaled back until it fits, down to returning the original) and every word
must come out of the PDF's text layer intact.
"""

import os
import re
import shutil
import signal
import subprocess
import tempfile
import threading
import time
from pathlib import Path

from . import skillgraph
from .ats import _resume_heading, _short_title, ats_check, resume_years

MAX_LATEX_BYTES = 200_000
MIN_TEXT_CHARS = 100
COMPILE_TIMEOUT = 20          # seconds per pdflatex run
TAILOR_BUDGET = 75            # seconds one tailor() may spend trying layouts
MAX_COMPILE_FILE_BYTES = 20 * 1024 * 1024   # any single file pdflatex writes (pdf, log, stdout)
MAX_PDF_BYTES = 10 * 1024 * 1024
MAX_SUMMARY_SKILLS = 6

# ---------------------------------------------------------------------------
# LaTeX -> plain text (what an ATS would read from the compiled PDF)
# ---------------------------------------------------------------------------

_CMD = re.compile(r"\\([A-Za-z@]+\*?|.)", re.S)
# Commands whose arguments are layout/metadata, not visible text: name -> args to drop.
_DROP_ARGS = {
    "vspace": 1, "hspace": 1, "vskip": 0, "hskip": 0, "setlength": 2, "addtolength": 2, "label": 1, "ref": 1,
    "pageref": 1, "includegraphics": 1, "usepackage": 1, "documentclass": 1, "pagestyle": 1, "thispagestyle": 1,
    "fontsize": 2, "color": 1, "definecolor": 3, "pagecolor": 1, "input": 1, "include": 1, "geometry": 1,
    "hypersetup": 1, "setlist": 1, "titleformat": 5, "titlespacing": 5, "newcommand": 2, "renewcommand": 2,
    "providecommand": 2, "newenvironment": 3, "renewenvironment": 3, "linespread": 1, "rule": 2, "raisebox": 1,
    "fancyhead": 1, "fancyfoot": 1, "pdfgentounicode": 0, "addcontentsline": 3, "phantom": 1, "hphantom": 1,
    "vphantom": 1, "multicolumn": 2, "textcolor": 1, "colorbox": 1, "fcolorbox": 2, "faicon": 1,
}
# Extra arguments an environment's \begin takes ({tabular*}{\textwidth}{l@{}r}).
_ENV_ARGS = {"tabular": 1, "tabular*": 2, "tabularx": 2, "longtable": 1, "minipage": 1, "multicols": 1,
             "multicols*": 1, "wrapfigure": 2, "array": 1}
_BREAK = {"\\", "newline", "linebreak", "par", "break", "smallskip", "medskip", "bigskip", "cr"}
_SYMBOLS = {
    "&": "&", "%": "%", "$": "$", "#": "#", "_": "_", "{": "{", "}": "}", ",": " ", ";": " ", ":": " ", " ": " ",
    "textbar": "|", "textbullet": "•", "cdot": "·", "bullet": "•", "vert": "|", "mid": "|", "textendash": "–",
    "textemdash": "—", "ldots": "...", "dots": "...", "textasciitilde": "~", "textbackslash": "\\", "LaTeX": "LaTeX",
    "TeX": "TeX", "quad": " ", "qquad": " ", "enspace": " ", "times": "x", "textperiodcentered": "·",
    "ensuremath": "", "faEnvelope": "", "faPhone": "", "faLinkedin": "", "faGithub": "",
}


def _skip_space(s, i):
    """Skip spaces and at most one line break (TeX reads a single newline as a space)."""
    newline = False
    while i < len(s) and (s[i] in " \t" or (s[i] == "\n" and not newline)):
        newline |= s[i] == "\n"
        i += 1
    return i


def _group(s, i, open_="{", close="}"):
    """s[i] == open_: (content, index after the matching close)."""
    depth, j = 0, i
    while j < len(s):
        c = s[j]
        if c == "\\":
            j += 2
            continue
        if c == open_:
            depth += 1
        elif c == close:
            depth -= 1
            if depth == 0:
                return s[i + 1:j], j + 1
        j += 1
    return s[i + 1:], len(s)


def _args(s, i, limit=None):
    """Consume [options] and up to `limit` {groups} after a command: (groups, next index)."""
    groups = []
    while limit is None or len(groups) < limit:
        k = _skip_space(s, i)
        if k < len(s) and s[k] == "[" and not groups:
            _, i = _group(s, k, "[", "]")
        elif k < len(s) and s[k] == "{":
            content, i = _group(s, k)
            groups.append(content)
        else:
            break
    return groups, i


def _strip_comments(s):
    return re.sub(r"(?<!\\)%[^\n]*", "", s)


def document_body(latex):
    m = re.search(r"\\begin\s*\{document\}", latex)
    start = m.end() if m else 0
    end = latex.find("\\end{document}", start)
    return latex[start:end if end != -1 else len(latex)]


def _to_text(s):
    out, i = [], 0
    while i < len(s):
        c = s[i]
        if c == "\\":
            m = _CMD.match(s, i)
            name, i = m.group(1), m.end()
            base = name.rstrip("*") if len(name) > 1 else name
            if base in _BREAK:
                out.append("\n")
                k = _skip_space(s, i)
                if k < len(s) and s[k] == "[":  # \\[4pt]
                    _, i = _group(s, k, "[", "]")
            elif base in _SYMBOLS:
                out.append(_SYMBOLS[base])
            elif not name[0].isalpha() and name not in ("@",):
                pass  # accents and spacing (\' \` \- \/)
            elif base == "item":
                out.append("\n- ")
                k = _skip_space(s, i)
                if k < len(s) and s[k] == "[":
                    _, i = _group(s, k, "[", "]")
            elif base in ("begin", "end"):
                env, i = _args(s, i, 1)
                if base == "begin" and env:
                    _, i = _args(s, i, _ENV_ARGS.get(env[0].strip(), 0))
                    k = _skip_space(s, i)
                    if k < len(s) and s[k] == "[":  # \begin{itemize}[leftmargin=0pt]
                        _, i = _group(s, k, "[", "]")
                out.append("\n")
            elif base in ("href",):
                groups, i = _args(s, i, 2)
                out.append(_to_text(groups[-1]) if groups else "")
            elif base in _DROP_ARGS:
                _, i = _args(s, i, _DROP_ARGS[base])
            elif _is_heading_cmd(name):
                groups, i = _args(s, i, 1)
                out.append("\n" + (_to_text(groups[0]) if groups else "") + "\n")
            else:
                groups, i = _args(s, i)
                if groups:
                    out.append("\n".join(_to_text(g) for g in groups))
        elif c == "{":
            content, i = _group(s, i)
            out.append(_to_text(content))
        elif c == "$":
            end = s.find("$", i + 1)
            end = len(s) if end == -1 else end
            out.append(" " + _to_text(s[i + 1:end]) + " ")
            i = end + 1
        elif c == "~":
            out.append(" ")
            i += 1
        elif c == "&":
            out.append(" | ")
            i += 1
        elif c == "}":
            i += 1
        else:
            out.append(c)
            i += 1
    return "".join(out)


def _is_heading_cmd(name):
    low = name.lower().rstrip("*")
    return "sub" not in low and (low.endswith("section") or low.endswith("heading"))


def latex_to_text(latex: str) -> str:
    """Readable text of the resume, one line per line/item/heading."""
    text = _to_text(_strip_comments(document_body(latex or "")))
    text = text.replace("---", "—").replace("--", "–").replace("``", '"').replace("''", '"')
    lines = [re.sub(r"[ \t]+", " ", ln).strip(" |") for ln in text.splitlines()]
    return "\n".join(ln.strip() for ln in lines if ln.strip())


class LatexError(ValueError):
    pass


def validate_latex(latex: str) -> str:
    """Normalised LaTeX source, or LatexError with a message for the candidate."""
    latex = (latex or "").replace("\r\n", "\n").replace("\x00", "")
    if len(latex.encode("utf-8")) > MAX_LATEX_BYTES:
        raise LatexError("That LaTeX file is too large (max 200 KB).")
    if not re.search(r"\\begin\s*\{document\}", latex) or "\\documentclass" not in latex:
        raise LatexError("This doesn't look like a complete LaTeX resume — it needs \\documentclass and "
                         "\\begin{document} … \\end{document}. Paste the whole main .tex file.")
    if len(latex_to_text(latex)) < MIN_TEXT_CHARS:
        raise LatexError("We couldn't find enough resume text in that LaTeX (at least 100 characters).")
    return latex


# ---------------------------------------------------------------------------
# Editing the source
# ---------------------------------------------------------------------------

_TEX_SPECIAL = {"\\": r"\textbackslash{}", "&": r"\&", "%": r"\%", "$": r"\$", "#": r"\#", "_": r"\_",
                "{": r"\{", "}": r"\}", "~": r"\textasciitilde{}", "^": r"\textasciicircum{}"}


def tex_escape(text: str) -> str:
    return "".join(_TEX_SPECIAL.get(c, c) for c in text)


_HEADING_RE = re.compile(r"\\([A-Za-z@]*(?:section|heading)\*?)\s*(?:\[[^\]]*\])?\s*\{", re.I)


def _sections(latex, body_start, body_end):
    """[(kind or None, cmd, heading_start, heading_end)] for section headings in the body."""
    out = []
    for m in _HEADING_RE.finditer(latex, body_start, body_end):
        cmd = m.group(1)
        if not _is_heading_cmd(cmd) or (m.start() > 0 and latex[m.start() - 1] == "\\"):
            continue
        if latex.rfind("%", latex.rfind("\n", 0, m.start()) + 1, m.start()) != -1:
            continue  # commented out
        title, end = _group(latex, m.end() - 1)
        out.append((_resume_heading(latex_to_text("\\begin{document}" + title)), cmd, m.start(), end))
    return out


# Spans of the source that are not visible text: command names, comments,
# math, URL/label arguments and [options].
_PROTECTED = re.compile(
    r"(?<!\\)%[^\n]*"
    r"|\\(?:href|url|includegraphics|input|include|label|ref|begin|end|[hv]space|setlength|color|textcolor|"
    r"definecolor|usepackage|documentclass)\*?\s*(?:\[[^\]]*\])?\s*\{[^{}]*\}"
    r"|\\[A-Za-z@]+\*?(?:\s*\[[^\]]*\])?"
    r"|\\."
    r"|(?<!\\)\$[^$]*\$"
)


def _replace_in_text(latex, start, end, pattern, replacement, count=0):
    """Replace `pattern` with the literal `replacement` in the visible-text parts
    of latex[start:end] only (at most `count` times if count). Returns (latex, n)."""
    pieces, pos, made = [], start, 0

    def sub(text):
        nonlocal made
        if count and made >= count:
            return text
        new, n = pattern.subn(lambda _: replacement, text, count=(count - made) if count else 0)
        made += n
        return new

    for m in _PROTECTED.finditer(latex, start, end):
        pieces += [sub(latex[pos:m.start()]), m.group(0)]
        pos = m.end()
    pieces.append(sub(latex[pos:end]))
    return latex[:start] + "".join(pieces) + latex[end:], made


def _surfaces(text):
    """canonical skill -> {surface spelling: count} as written in `text`."""
    norm, found = skillgraph.locate(text)
    out: dict[str, dict[str, int]] = {}
    for a, b, skill in found:
        form = norm[a:b].strip()
        out.setdefault(skill, {})
        out[skill][form] = out[skill].get(form, 0) + 1
    return out


def _key(form):
    k = re.sub(r"[^a-z0-9+#]", "", form.lower())
    return k[:-2] if k.endswith("js") and len(k) > 3 else k


def _respelling(have, want):
    """How to rewrite resume spelling `have` as the posting's `want`: "all", "abbr" or None."""
    if have.lower() == want.lower() or not re.fullmatch(r"[A-Za-z0-9+.\-/ ]+", have):
        return None
    if have.islower() and " " not in have and "." not in have:
        return None  # "node" may be plain English ("each node"); only touch written-as-tech forms
    kh, kw = _key(have), _key(want)
    if kh == kw or (len(kw) > len(kh) and kw.startswith(kh)):
        return "all"     # ReactJS -> React, Postgres -> PostgreSQL, Node -> Node.js
    if len(have) <= 5 and " " not in have and len(want) > len(have) + 2:
        return "abbr"    # ML -> Machine Learning (ML), k8s -> Kubernetes (k8s)
    return None


def _join(items):
    return items[0] if len(items) == 1 else ", ".join(items[:-1]) + " and " + items[-1]


# ---------------------------------------------------------------------------
# Layout-preserving edits
# ---------------------------------------------------------------------------

_VISIBLE_END = re.compile(r"[A-Za-z0-9.,;:!?)\"']")


def _text_spans(latex, start, end):
    """(a, b) ranges of visible text in latex[start:end] (outside commands, comments, math, URLs)."""
    pos = start
    for m in _PROTECTED.finditer(latex, start, end):
        if m.start() > pos:
            yield pos, m.start()
        pos = m.end()
    if end > pos:
        yield pos, end


def _last_text_pos(latex, start, end):
    """Index just after the last visible character in latex[start:end], or None."""
    best = None
    for a, b in _text_spans(latex, start, end):
        for m in _VISIBLE_END.finditer(latex, a, b):
            best = m.end()
    return best


_LIST_RUN = re.compile(r"[^\\{}\n%&]*,[^\\{}\n%&]*")
_ROW_LABEL = re.compile(r"\\(?:textbf|textit|emph|textsc|underline|bf|it)\s*\{([^{}]*)\}")


def _skills_row_clone(latex, start, end, labels):
    """Insert a copy of the skills section's last list row ("Languages: Python, SQL"),
    relabelled "Additional" and listing `labels`, so the new row uses the template's
    exact fonts, spacing and indentation. Returns new latex, or None if no row is found."""
    escaped = tex_escape(", ".join(labels))
    rows = []  # (row_start, row_end) pieces separated by newlines or \\ line breaks
    pos = start
    for m in re.finditer(r"\n|\\\\", latex[start:end]):
        rows.append((pos, start + m.start()))
        pos = start + m.end()
    rows.append((pos, end))
    for a, b in reversed(rows):
        row = latex[a:b]
        if row.lstrip().startswith("%"):
            continue
        runs = [m for m in _LIST_RUN.finditer(row) if "," in m.group(0)]
        if not runs:
            continue
        m = runs[-1]
        items = m.group(0)
        lead = re.match(r"\s*:?\s*", items).group(0)
        trail = re.search(r"\s*$", items).group(0)
        head = ""
        if re.match(r"\s*[^\s:,][^:,]*:", items):  # plain "Languages: Python, SQL" — the label is inside the run
            label, _, _rest = items.partition(":")
            head = re.sub(r"[^\s].*[^\s]|[^\s]", "Additional", label, count=1) + ":"
            lead = re.match(r"\s*", _rest).group(0)
        clone = row[:m.start()] + head + lead + escaped + trail + row[m.end():]
        label_m = _ROW_LABEL.search(clone[:m.start()])
        if label_m and not head:
            clone = clone[:label_m.start(1)] + "Additional" + clone[label_m.end(1):]
        uses_item = "\\item" in row or "\\resumeItem" in row
        sep = "\n" if uses_item else " \\\\\n"
        return latex[:b] + sep + clone.strip("\n") + latex[b:]
    return None


def _insert_inline(latex, start, end, text):
    """Append `text` to the last visible sentence of latex[start:end], inside the same
    group so it inherits the font. Returns new latex, or None."""
    at = _last_text_pos(latex, start, end)
    if at is None:
        return None
    return latex[:at] + text + latex[at:]


def _ensure_text_layer(latex):
    """\\pdfgentounicode makes ligatures (fi, fl) and symbols copy out of the PDF as
    real text, so ATS parsers read every word. Invisible in the layout."""
    if "pdfgentounicode" in latex:
        return latex, False
    m = re.search(r"\\begin\s*\{document\}", latex)
    if not m:
        return latex, False
    block = "\\input{glyphtounicode}\\pdfgentounicode=1\n"
    return latex[:m.start()] + block + latex[m.start():], True


def _no_hyphenation(latex):
    """Stop TeX splitting words across lines ("Kuber-netes"), which breaks ATS keyword
    matching. emergencystretch keeps every line inside the margins."""
    m = re.search(r"\\begin\s*\{document\}", latex)
    block = "\\hyphenpenalty=10000\\exhyphenpenalty=10000\\emergencystretch=3em\n"
    return latex[:m.end()] + "\n" + block + latex[m.end():]


# ---------------------------------------------------------------------------
# Tailoring
# ---------------------------------------------------------------------------

def _plan(latex, job, evidence_text, confirmed):
    """Score the original and decide which skills may honestly be added."""
    original_text = latex_to_text(latex)
    before = ats_check(original_text, job.title, job.description, job.tags, company=job.company)
    jd_forms = _surfaces(f"{job.title}\n{job.description}\n" + "\n".join(map(str, job.tags or [])))

    def display(skill):
        forms = jd_forms.get(skill)
        if forms:
            best = max(forms.items(), key=lambda kv: (kv[1], any(ch.isupper() for ch in kv[0])))[0]
            if not best.islower():
                return best
        return skillgraph.label(skill)

    plan = {"original_text": original_text, "before": before, "jd_forms": jd_forms, "display": display,
            "added": [], "reasons": {}, "confirmable": []}
    if before["ats_score"] is None:
        return plan
    evidence_all = skillgraph.expand(skillgraph.extract_skills(evidence_text or "")
                                     | skillgraph.extract_skills(original_text))
    confirmed = {str(c).strip().lower() for c in confirmed or () if str(c).strip()}
    for kw in before["keywords"]:
        options = kw["skill"].split(" or ")
        if kw["status"] == "implied":
            skill, reason = kw["skill"], "implied by skills already on your resume"
        elif kw["status"] == "missing":
            have = [s for s in options if s in evidence_all]
            if have:
                skill, reason = have[0], "listed on your candidate profile"
            elif kw["skill"] in confirmed or any(s in confirmed for s in options):
                skill, reason = next((s for s in options if s in confirmed), options[0]), "you confirmed you have used it"
            else:
                plan["confirmable"].append({"skill": kw["skill"], "label": kw["label"], "importance": kw["importance"]})
                continue
        else:
            continue
        if skill not in plan["added"]:
            plan["added"].append(skill)
            plan["reasons"][skill] = reason
    return plan


def _squeeze(latex, level):
    """Win back a line or two without touching content: level 1 lets page 1 hold one more
    line; level 2 also tightens line spacing by 3%. Used only when the tailored copy would
    otherwise run onto an extra page."""
    m = re.search(r"\\begin\s*\{document\}", latex)
    if not level or not m:
        return latex
    block = SQUEEZES[level]
    return latex[:m.end()] + "\n" + block + "\n" + latex[m.end():]


SQUEEZES = {1: "\\enlargethispage{\\baselineskip}",
            2: "\\linespread{0.97}\\selectfont\\enlargethispage{2\\baselineskip}"}


def _apply(latex, job, plan, summary=True, expand_abbr=True, add_summary_section=False,
           added=None, inline_skills=False, respell=True):
    """One tailored variant: (latex, changes, respelled, placed skills, notes, suggested).

    `added` limits which planned skills are placed (default: all); `inline_skills` appends
    them to the last skills row instead of a new row (saves a line); `respell=False` leaves
    the resume's own wording alone."""
    added = plan["added"] if added is None else added
    display, before = plan["display"], plan["before"]
    m = re.search(r"\\begin\s*\{document\}", latex)
    body_start = m.end() if m else 0
    end_doc = latex.find("\\end{document}", body_start)
    body_end = end_doc if end_doc != -1 else len(latex)
    out, changes, notes = latex, [], []

    # 1. Respell skills the resume already has into the posting's words (same place, same font).
    respelled = []
    for skill, forms in (_surfaces(plan["original_text"]).items() if respell else ()):
        if skill not in plan["jd_forms"] or skill not in before["matched_keywords"]:
            continue
        want = display(skill)
        for have in sorted(forms, key=len, reverse=True):
            mode = _respelling(have, want)
            if not mode or (mode == "abbr" and not expand_abbr):
                continue
            pattern = re.compile(rf"(?<![A-Za-z0-9+#.]){re.escape(have)}(?![A-Za-z0-9+#])")
            new_text = want if mode == "all" else f"{want} ({have})"
            new_out, n = _replace_in_text(out, body_start, body_end, pattern, tex_escape(new_text),
                                          count=0 if mode == "all" else 1)
            if n:
                body_end += len(new_out) - len(out)
                out = new_out
                respelled.append({"from": have, "to": new_text, "count": n})
    if respelled:
        changes.append("Matched the posting's wording for skills you already list: " +
                       ", ".join(f"{r['from']} → {r['to']}" for r in respelled[:8]) + ".")

    sections = _sections(out, body_start, body_end)
    skills_sec = next((s for s in sections if s[0] == "skills"), None)
    summary_sec = next((s for s in sections if s[0] == "summary"), None)

    def section_end(sec):
        later = [s[2] for s in _sections(out, body_start, body_end) if s[2] > sec[2]]
        return later[0] if later else body_end

    # 2. Skills: a copy of the template's own last skills row, so fonts/spacing match exactly.
    placed, unplaced = [], []
    labels = [display(s) for s in added]
    if added:
        new_out = None
        if skills_sec:
            sec_start, sec_end = skills_sec[3], section_end(skills_sec)
            new_out = None if inline_skills else _skills_row_clone(out, sec_start, sec_end, labels)
            if new_out is None:  # free-text skills section: extend its last list instead
                new_out = _insert_inline(out, sec_start, sec_end, tex_escape(", " + ", ".join(labels)))
        if new_out is not None:
            body_end += len(new_out) - len(out)
            out, placed = new_out, list(added)
        else:
            unplaced = list(added)
    if placed:
        by_reason = {}
        for s in placed:
            by_reason.setdefault(plan["reasons"][s], []).append(display(s))
        for reason, names in by_reason.items():
            changes.append(f"Added {_join(names)} to your Skills section — {reason}.")

    # 3. Role title + top skills: appended to an existing summary, in its own font. A new
    #    Summary section is only added when the candidate opts in (it changes the layout).
    mid = ats_check(latex_to_text(out), job.title, job.description, job.tags, company=job.company)
    title_part = next((b for b in mid["breakdown"] if b["key"] == "title"), None)
    role = _short_title(job.title).strip()
    top = [display(k["skill"]) for k in mid["keywords"] if k["status"] == "matched"
           and " or " not in k["skill"] and k["importance"] != "preferred"][:MAX_SUMMARY_SKILLS]
    top += [display(s) for s in unplaced if display(s) not in top]
    years = resume_years(plan["original_text"])
    yrs = f" with {int(years)}+ years of experience" if years and years >= 1 else ""
    suggested = f"{role} candidate{yrs}" + (f", hands-on with {_join(top)}." if top else ".")
    needs_title = bool(title_part and title_part["score"] < 100)
    if summary and (needs_title or unplaced):
        if summary_sec:
            sentence = f"Targeting {role} roles" + (f"; hands-on with {_join(top)}." if top else ".")
            at = _last_text_pos(out, summary_sec[3], section_end(summary_sec))
            if at is not None:
                prev = out[at - 1]
                text = (" " if prev in ".!?" else ". ") + tex_escape(sentence)
                out = out[:at] + text + out[at:]
                changes.append(f"Added a sentence to your summary naming the role (\"{role}\") and your matching skills.")
                placed += unplaced
                unplaced = []
        elif add_summary_section:
            first = _sections(out, body_start, body_end)
            insert_at = first[0][2] if first else body_end
            cmd = max({s[1] for s in sections if s[0]} or {"section"},
                      key=lambda c: sum(1 for s in sections if s[1] == c))
            if not re.fullmatch(r"[A-Za-z]*section\*?", cmd):
                cmd = "section"
            block = f"\\{cmd}{{Summary}}\n\\noindent{{\\small " + tex_escape(suggested) + "\\par}\n"
            out = out[:insert_at] + block + out[insert_at:]
            changes.append(f"Added a Summary section naming the role (\"{role}\") and your matching skills.")
            placed += unplaced
            unplaced = []
    if unplaced:
        notes.append(f"Your resume has no Skills section, so {_join([display(s) for s in unplaced])} "
                     f"couldn't be added without changing its layout. Add them to your own resume, or turn on "
                     f"\"Add a summary section\".")
    return out, changes, respelled, placed, notes, (suggested if (needs_title and not summary_sec) else "")


def _pdf_words(text):
    # Rejoin words the PDF split across lines ("Kuber-\nnetes") only to *count* them;
    # anything still missing after that genuinely can't be read back.
    return {w.lower() for w in re.findall(r"[A-Za-z][A-Za-z0-9+#]+", text or "")}


def check_pdf(latex, pdf):
    """Read the compiled PDF back the way an ATS does: (pages, extracted text, unreadable words)."""
    from io import BytesIO

    from pypdf import PdfReader

    from .resume_parser import ResumeParseError, extract_text
    pages = len(PdfReader(BytesIO(pdf)).pages)
    try:
        text = extract_text("resume.pdf", pdf)
    except ResumeParseError:
        text = ""
    unreadable = sorted(_pdf_words(latex_to_text(latex)) - _pdf_words(text))
    return pages, text, unreadable


def tailor(latex: str, job, evidence_text: str = "", confirmed=(), add_summary_section=False,
           verify_pdf=True) -> dict:
    """Tailored copy of `latex` for `job` plus a report of every change.

    Layout rules: no new sections unless `add_summary_section`; added skills go into a
    copy of the template's own skills row; when pdflatex is available the result is
    compiled and never has more pages than the original — versions with progressively
    fewer changes are tried (skills onto the last row, slightly tighter spacing, no
    summary sentence, no abbreviation expansions, fewer added skills) and if none fits
    the original comes back unchanged. Every word must read back from the PDF text
    layer (hyphenation is turned off if a word was split).
    """
    plan = _plan(latex, job, evidence_text, confirmed)
    before = plan["before"]
    if before["ats_score"] is None:
        return {"before": before, "after": before, "latex": latex, "changes": [], "added_skills": [],
                "respelled": [], "confirmable": [], "unchanged_reasons": [], "layout": None,
                "suggested_summary": "", "pdf": None}

    can_compile = verify_pdf and bool(pdflatex_path())
    orig_pages, orig_pdf_text = None, ""
    if can_compile:
        try:
            orig_pages, orig_pdf_text, _ = check_pdf(latex, compile_cached(latex))
        except Exception:  # original doesn't compile here (e.g. missing package) or unreadable PDF
            can_compile = False

    def build(opts):
        squeeze = opts.get("squeeze", 0)
        args = {k: v for k, v in opts.items() if k != "squeeze"}
        out, changes, respelled, placed, notes, suggested = _apply(
            latex, job, plan, add_summary_section=add_summary_section, **args)
        out, text_layer = _ensure_text_layer(_squeeze(out, squeeze))
        return {"opts": opts, "latex": out, "changes": changes, "respelled": respelled, "placed": placed,
                "notes": notes, "suggested": suggested, "text_layer": text_layer, "pdf": None, "layout": None}

    deadline = time.monotonic() + TAILOR_BUDGET

    def measure(v):
        """Compile + read back; None if it doesn't compile. Tries no-hyphenation if a word split."""
        try:
            pdf = compile_cached(v["latex"])
            pages, pdf_text, unreadable = check_pdf(v["latex"], pdf)
        except Exception:
            return None
        if unreadable:  # a word split across lines (or a ligature) — try without hyphenation
            alt = _no_hyphenation(v["latex"])
            try:
                alt_pdf = compile_cached(alt)
                alt_pages, alt_text, alt_unreadable = check_pdf(alt, alt_pdf)
                if alt_pages <= max(pages, orig_pages) and len(alt_unreadable) < len(unreadable):
                    v["latex"], pdf, pages, pdf_text, unreadable = alt, alt_pdf, alt_pages, alt_text, alt_unreadable
                    v["changes"].append("Stopped words from being split across lines, so an ATS reads each one whole.")
            except Exception:
                pass
        v["pdf"], v["pdf_text"] = pdf, pdf_text
        v["layout"] = {"verified": True, "pages_before": orig_pages, "pages_after": pages,
                       "words_checked": len(_pdf_words(latex_to_text(v["latex"]))), "unreadable": unreadable[:20]}
        return pages

    def fits(v):
        if time.monotonic() > deadline:  # out of time: stop trying further layouts
            return False
        pages = measure(v)
        return pages is not None and pages <= orig_pages

    def first_fit(ladder):
        return next((v for v in map(build, ladder) if fits(v)), None)

    full = dict(summary=True, expand_abbr=True)
    if not can_compile:
        chosen = build(full)
    else:
        # Most-tailored first; the first version within the original's page count wins.
        # Content is kept as long as possible: added skills move onto the last skills row
        # and spacing tightens a touch before the summary sentence or abbreviation
        # expansions are dropped, and the least important added skills go last.
        lean = dict(summary=False, expand_abbr=False, inline_skills=True, squeeze=2)
        chosen = first_fit([
            full, dict(full, inline_skills=True), dict(full, inline_skills=True, squeeze=1),
            dict(full, inline_skills=True, squeeze=2), dict(lean, expand_abbr=True), lean,
        ])
        if chosen is None:  # largest set of added skills (ordered by importance) that fits
            lo, hi = 1, len(plan["added"]) - 1
            while lo <= hi:
                mid = (lo + hi) // 2
                v = build(dict(lean, added=plan["added"][:mid]))
                if fits(v):
                    chosen, lo = v, mid + 1
                else:
                    hi = mid - 1
        if chosen is None:  # respellings only, then just the invisible text-layer fix
            chosen = first_fit([dict(summary=False, expand_abbr=False, added=[]),
                                dict(summary=False, expand_abbr=False, added=[], respell=False)])
        if chosen is None:  # nothing fits (or nothing compiles): hand back the original untouched
            chosen = {"opts": {}, "latex": latex, "changes": [], "respelled": [], "placed": [],
                      "notes": ["We couldn't make any change without adding a page, so this is your original resume."],
                      "suggested": "", "text_layer": False, "pdf": None, "layout": None}
            measure(chosen)

    out, changes, respelled, placed = chosen["latex"], chosen["changes"], chosen["respelled"], chosen["placed"]
    notes, suggested, text_layer, pdf, layout = (chosen["notes"], chosen["suggested"], chosen["text_layer"],
                                                 chosen["pdf"], chosen["layout"])
    pdf_text = chosen.get("pdf_text", "")
    opts = chosen["opts"]
    if layout and chosen["opts"] != full:
        wanted = build(full)  # what full tailoring would have changed, to say what was held back
        if opts.get("squeeze"):
            changes.append("Tightened spacing very slightly so everything fits on your original "
                           f"{orig_pages} page{'s' if orig_pages != 1 else ''}.")
        if any("summary" in c.lower() for c in wanted["changes"]) and \
                not any("summary" in c.lower() for c in changes):
            what = "Summary section" if add_summary_section and any("Summary section" in c for c in wanted["changes"]) \
                else "summary sentence"
            notes.append(f"The {what} was left out so your resume keeps its page count.")
        if len(respelled) < len(wanted["respelled"]) or \
                sum(r["to"].endswith(")") for r in respelled) < sum(r["to"].endswith(")") for r in wanted["respelled"]):
            notes.append("Some wording changes were left out so your resume keeps its page count.")
        dropped = [plan["display"](s) for s in wanted["placed"] if s not in placed]
        if dropped:
            notes.append(f"{_join(dropped)} didn't fit without adding a page, so they weren't added. "
                         "Trim a bullet in your .tex to make room, then run Match this JD again.")
    if text_layer:
        changes.append("Made the PDF's text layer exact (ligatures like \"fi\" read as text) — no visible change.")

    # Score both versions the way an ATS sees them: text read back from the compiled PDFs.
    if pdf and layout and pdf_text.strip() and orig_pdf_text.strip():
        before = ats_check(orig_pdf_text, job.title, job.description, job.tags, company=job.company)
        after_text = pdf_text
    else:
        after_text = latex_to_text(out)
    after = ats_check(after_text, job.title, job.description, job.tags, company=job.company)

    unchanged = list(notes)
    if layout and layout["pages_after"] > layout["pages_before"]:
        unchanged.append(f"The tailored copy runs to {layout['pages_after']} pages (your original is "
                         f"{layout['pages_before']}). Trim a bullet or two in the .tex if you need to keep it shorter.")
    if layout and layout["unreadable"]:
        unchanged.append("These words don't come out of the PDF as plain text (often icons or special fonts): "
                         + ", ".join(layout["unreadable"][:10]) + ".")
    parts = {b["key"]: b["score"] for b in after["breakdown"]}
    if parts.get("experience", 100) < 100:
        unchanged.append("Experience: the role asks for more years than your resume's dates show. We never change dates.")
    if parts.get("education", 100) < 100:
        unchanged.append("Education: the posting's degree requirement isn't on your resume. We never add degrees.")
    if parts.get("structure", 100) < 100:
        unchanged.append("Structure: add numbers to your bullets (e.g. \"cut load time 40%\") and keep email, phone "
                         "and standard headings in plain text — only you know the real figures.")
    if plan["confirmable"]:
        unchanged.append("Some posting skills aren't anywhere on your resume or profile. Tick the ones you have "
                         "genuinely used and run Match this JD again to add them.")
    display = plan["display"]
    return {"before": before, "after": after, "latex": out, "changes": changes,
            "added_skills": [{"skill": s, "label": display(s), "reason": plan["reasons"][s]} for s in placed],
            "respelled": respelled, "confirmable": plan["confirmable"], "unchanged_reasons": unchanged,
            "layout": layout, "suggested_summary": suggested, "pdf": pdf}


# ---------------------------------------------------------------------------
# PDF
# ---------------------------------------------------------------------------

class LatexUnavailable(RuntimeError):
    pass


class LatexCompileError(RuntimeError):
    def __init__(self, message, log=""):
        super().__init__(message)
        self.log = log


# A few compiles at once at most: each pdflatex is a CPU-bound process.
_COMPILE_SLOTS = threading.BoundedSemaphore(int(os.environ.get("LATEX_MAX_PARALLEL", "2")))


def pdflatex_path():
    return shutil.which(os.environ.get("PDFLATEX", "pdflatex"))


def _limit_compile_resources():
    """Runs in the pdflatex child: cap CPU time and the size of any file it writes."""
    import resource
    resource.setrlimit(resource.RLIMIT_FSIZE, (MAX_COMPILE_FILE_BYTES, MAX_COMPILE_FILE_BYTES))
    resource.setrlimit(resource.RLIMIT_CPU, (COMPILE_TIMEOUT + 5, COMPILE_TIMEOUT + 5))


def _kill_group(proc):
    try:
        os.killpg(proc.pid, signal.SIGKILL)
    except OSError:
        proc.kill()
    proc.wait()


def _tail(path, limit=256 * 1024) -> bytes:
    with open(path, "rb") as f:
        f.seek(0, os.SEEK_END)
        f.seek(max(f.tell() - limit, 0))
        return f.read()


def compile_pdf(latex: str) -> bytes:
    """PDF bytes. Runs pdflatex sandboxed: no shell escape, file access limited
    to a throwaway directory, a timeout, and no network."""
    exe = pdflatex_path()
    if not exe:
        raise LatexUnavailable("PDF export isn't available on this server right now. Download the .tex file and "
                               "compile it on Overleaf instead.")
    if not _COMPILE_SLOTS.acquire(timeout=COMPILE_TIMEOUT):
        raise LatexCompileError("The PDF builder is busy. Try again in a moment.")
    try:
        with tempfile.TemporaryDirectory(prefix="resume-") as tmp:
            Path(tmp, "resume.tex").write_text(latex, encoding="utf-8")
            env = {
                "PATH": os.environ.get("PATH", "/usr/bin:/bin"), "HOME": tmp, "TEXMFVAR": tmp,
                "openin_any": "p", "openout_any": "p", "shell_escape": "f",  # kpathsea paranoid mode
                "max_print_line": "1000",
                # Never build missing fonts on the fly (spawns Metafont).
                "MKTEXTFM": "0", "MKTEXPK": "0", "MKTEXMF": "0",
            }
            cmd = [exe, "-no-shell-escape", "-interaction=nonstopmode", "-halt-on-error", "-file-line-error",
                   "resume.tex"]
            log = ""
            out_path = Path(tmp, "stdout.txt")
            for _ in range(2):  # second pass settles hyperref/lastpage references
                try:
                    with open(out_path, "wb") as out:
                        # Own process group so a timeout also kills helpers
                        # pdflatex spawned; output goes to a size-limited file
                        # rather than this process's memory.
                        proc = subprocess.Popen(cmd, cwd=tmp, env=env, stdin=subprocess.DEVNULL, stdout=out,
                                                stderr=subprocess.STDOUT, start_new_session=True,
                                                preexec_fn=_limit_compile_resources)
                        try:
                            proc.wait(timeout=COMPILE_TIMEOUT)
                        except subprocess.TimeoutExpired:
                            _kill_group(proc)
                            raise LatexCompileError("Your LaTeX took too long to compile.")
                except OSError:  # binary vanished or isn't executable
                    raise LatexUnavailable("PDF export isn't available on this server right now. Download the .tex "
                                           "file and compile it on Overleaf instead.")
                log = _tail(out_path).decode("utf-8", "replace")
                if proc.returncode != 0:
                    break
                if "Rerun to get" not in log and "rerunfilecheck" not in log:
                    break
            pdf = Path(tmp, "resume.pdf")
            if not pdf.exists() or proc.returncode != 0:
                raise LatexCompileError(_compile_error(log), log[-4000:])
            if pdf.stat().st_size > MAX_PDF_BYTES:
                raise LatexCompileError("The compiled PDF is too large.")
            return pdf.read_bytes()
    finally:
        _COMPILE_SLOTS.release()


def compile_cached(latex: str) -> bytes:
    """compile_pdf, memoised for an hour by source hash (tailoring compiles a copy
    to check its layout; the download then reuses that PDF)."""
    import hashlib

    from django.core.cache import cache
    key = "careers:latex-pdf:" + hashlib.sha256(latex.encode("utf-8")).hexdigest()
    pdf = cache.get(key)
    if pdf is None:
        pdf = compile_pdf(latex)
        cache.set(key, pdf, 60 * 60)
    return pdf


def _compile_error(log):
    err = next((ln for ln in log.splitlines() if ln.startswith("!") or re.match(r"^\./resume\.tex:\d+:", ln)), "")
    missing = re.search(r"File `([^']+\.(?:sty|cls))' not found", log)
    if missing:
        return (f"Your resume uses the LaTeX package {missing.group(1)}, which our PDF builder doesn't have. "
                f"Download the .tex file and compile it on Overleaf, or switch to a standard template.")
    return "Your LaTeX didn't compile" + (f": {err.lstrip('!./ ').strip()[:200]}" if err else ".")
