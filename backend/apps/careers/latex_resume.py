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
  * add a one-line summary naming the target role and the skills it matched,
    plus the years the resume's own dates add up to.
It never edits job titles, employers, dates, degrees, numbers or bullet
points. The candidate's saved LaTeX is never modified: every run returns a
new copy (careers.TailoredResume).
"""

import os
import re
import shutil
import subprocess
import tempfile
import threading
from pathlib import Path

from . import skillgraph
from .ats import _resume_heading, _short_title, ats_check, resume_years

MAX_LATEX_BYTES = 200_000
MIN_TEXT_CHARS = 100
COMPILE_TIMEOUT = 20          # seconds per pdflatex run
MAX_SUMMARY_SKILLS = 8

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


# Hyphenating a keyword ("Learn-ing") breaks it for ATS text extraction.
_NO_HYPHENS = "\\hyphenpenalty=10000\\exhyphenpenalty=10000 "


def _join(items):
    return items[0] if len(items) == 1 else ", ".join(items[:-1]) + " and " + items[-1]


# ---------------------------------------------------------------------------
# Tailoring
# ---------------------------------------------------------------------------

def tailor(latex: str, job, evidence_text: str = "", confirmed=()) -> dict:
    """Tailored copy of `latex` for `job` plus a report of every change.

    evidence_text — other things the candidate has told us about themselves
    (profile skills, projects, ...); a missing posting skill found there is
    added. confirmed — skill ids from the missing list the candidate ticked.
    """
    original_text = latex_to_text(latex)
    before = ats_check(original_text, job.title, job.description, job.tags, company=job.company)
    if before["ats_score"] is None:
        return {"before": before, "after": before, "latex": latex, "changes": [], "added_skills": [],
                "respelled": [], "confirmable": [], "unchanged_reasons": []}

    jd_forms = _surfaces(f"{job.title}\n{job.description}\n" + "\n".join(map(str, job.tags or [])))
    def display(skill):
        forms = jd_forms.get(skill)
        if forms:
            best = max(forms.items(), key=lambda kv: (kv[1], any(ch.isupper() for ch in kv[0])))[0]
            if best.islower():
                return skillgraph.label(skill)
            return best
        return skillgraph.label(skill)

    resume_explicit = skillgraph.extract_skills(original_text)
    evidence = skillgraph.extract_skills(evidence_text or "")
    evidence_all = skillgraph.expand(evidence | resume_explicit)
    confirmed = {str(c).strip().lower() for c in confirmed or () if str(c).strip()}

    changes, added, add_reasons = [], [], {}
    confirmable = []
    for kw in before["keywords"]:
        options = kw["skill"].split(" or ")
        if kw["status"] == "implied":
            skill = kw["skill"]
            add_reasons[skill] = "implied by skills already on your resume"
        elif kw["status"] == "missing":
            have = [s for s in options if s in evidence_all]
            if have:
                skill = have[0]
                add_reasons[skill] = "listed on your candidate profile"
            elif kw["skill"] in confirmed or any(s in confirmed for s in options):
                skill = next((s for s in options if s in confirmed), options[0])
                add_reasons[skill] = "you confirmed you have used it"
            else:
                confirmable.append({"skill": kw["skill"], "label": kw["label"], "importance": kw["importance"]})
                continue
        else:
            continue
        if skill not in added:
            added.append(skill)

    m = re.search(r"\\begin\s*\{document\}", latex)
    body_start = m.end() if m else 0
    end_doc = latex.find("\\end{document}", body_start)
    body_end = end_doc if end_doc != -1 else len(latex)
    out = latex

    # 1. Respell skills the resume already has into the posting's words.
    respelled = []
    resume_forms = _surfaces(original_text)
    for skill, forms in resume_forms.items():
        if skill not in jd_forms or skill not in before["matched_keywords"]:
            continue
        want = display(skill)
        for have in sorted(forms, key=len, reverse=True):
            mode = _respelling(have, want)
            if not mode:
                continue
            pattern = re.compile(rf"(?<![A-Za-z0-9+#.]){re.escape(have)}(?![A-Za-z0-9+#])")
            if mode == "all":
                new_out, n = _replace_in_text(out, body_start, body_end, pattern, tex_escape(want))
            else:
                new_out, n = _replace_in_text(out, body_start, body_end, pattern,
                                              tex_escape(f"{want} ({have})"), count=1)
            if n:
                body_end += len(new_out) - len(out)
                out = new_out
                respelled.append({"from": have, "to": want if mode == "all" else f"{want} ({have})", "count": n})
    if respelled:
        changes.append("Matched the posting's wording for skills you already list: " +
                       ", ".join(f"{r['from']} → {r['to']}" for r in respelled[:8]) + ".")

    sections = _sections(out, body_start, body_end)
    kinds = [s for s in sections if s[0]]
    cmd = max({s[1] for s in kinds} or {"section"}, key=lambda c: sum(1 for s in kinds if s[1] == c))
    # The section command a template uses may take extra arguments; only plain ones are safe to reuse.
    if not re.fullmatch(r"section\*?|[A-Za-z]*section\*?", cmd):
        cmd = "section"

    # 2. Skills section: add the skills the candidate demonstrably has.
    if added:
        labels = [display(s) for s in added]
        block = "\n\\par\\noindent{\\small" + _NO_HYPHENS + "\\textbf{Additional skills:} " + tex_escape(", ".join(labels)) + "\\par}\n"
        skills_sec = next((s for s in sections if s[0] == "skills"), None)
        if skills_sec:
            following = [s for s in sections if s[2] > skills_sec[2]]
            insert_at = following[0][2] if following else body_end
        else:
            block = f"\n\\{cmd}{{Skills}}" + block
            insert_at = body_end
        insert_at = _before_trailing_space(out, insert_at)
        out = out[:insert_at] + block + out[insert_at:]
        body_end += len(block)
        by_reason = {}
        for s in added:
            by_reason.setdefault(add_reasons[s], []).append(display(s))
        for reason, names in by_reason.items():
            changes.append(f"Added {_join(names)} to Skills — {reason}.")

    # 3. A one-line targeted summary, so the role title and top skills sit at the top.
    after_text = latex_to_text(out)
    mid = ats_check(after_text, job.title, job.description, job.tags, company=job.company)
    title_part = next((b for b in mid["breakdown"] if b["key"] == "title"), None)
    if title_part and title_part["score"] < 100:
        role = _short_title(job.title).strip()
        top = [display(k["skill"]) for k in mid["keywords"] if k["status"] == "matched"
               and " or " not in k["skill"] and k["importance"] != "preferred"][:MAX_SUMMARY_SKILLS]
        years = resume_years(original_text)
        yrs = f" with {int(years)}+ years of experience" if years and years >= 1 else ""
        sentence = f"{role} candidate{yrs}" + (f", hands-on with {_join(top)}." if top else ".")
        para = "\n\\noindent{\\small" + _NO_HYPHENS + tex_escape(sentence) + "\\par}\n"
        summary = next((s for s in _sections(out, body_start, body_end) if s[0] == "summary"), None)
        if summary:
            insert_at, block = summary[3], para
        else:
            first = _sections(out, body_start, body_end)
            insert_at = first[0][2] if first else body_end
            block = f"\n\\{cmd}{{Summary}}" + para
        out = out[:insert_at] + block + out[insert_at:]
        changes.append(f"Added a summary line naming the role (\"{role}\") and the posting skills you have.")

    after = ats_check(latex_to_text(out), job.title, job.description, job.tags, company=job.company)

    unchanged = []
    parts = {b["key"]: b["score"] for b in after["breakdown"]}
    if parts.get("experience", 100) < 100:
        unchanged.append("Experience: the role asks for more years than your resume's dates show. We never change dates.")
    if parts.get("education", 100) < 100:
        unchanged.append("Education: the posting's degree requirement isn't on your resume. We never add degrees.")
    if parts.get("structure", 100) < 100:
        unchanged.append("Structure: add numbers to your bullets (e.g. \"cut load time 40%\") and keep email, phone "
                         "and standard headings in plain text — only you know the real figures.")
    if confirmable:
        unchanged.append("Some posting skills aren't anywhere on your resume or profile. Tick the ones you have "
                         "genuinely used and run Match this JD again to add them.")
    return {"before": before, "after": after, "latex": out, "changes": changes,
            "added_skills": [{"skill": s, "label": display(s), "reason": add_reasons[s]} for s in added],
            "respelled": respelled, "confirmable": confirmable, "unchanged_reasons": unchanged}


def _before_trailing_space(s, i):
    """Step back over whitespace and comment lines so an insert lands right after the content."""
    j = i
    while j > 0:
        line_start = s.rfind("\n", 0, j - 1) + 1
        line = s[line_start:j].strip()
        if line == "" or line.startswith("%"):
            if line_start == 0 or line_start >= j:
                break
            j = line_start
            continue
        break
    return j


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
            }
            cmd = [exe, "-no-shell-escape", "-interaction=nonstopmode", "-halt-on-error", "-file-line-error",
                   "resume.tex"]
            log = ""
            for _ in range(2):  # second pass settles hyperref/lastpage references
                try:
                    proc = subprocess.run(cmd, cwd=tmp, env=env, stdin=subprocess.DEVNULL, capture_output=True,
                                          timeout=COMPILE_TIMEOUT)
                except subprocess.TimeoutExpired:
                    raise LatexCompileError("Your LaTeX took too long to compile.")
                log = proc.stdout.decode("utf-8", "replace")
                if proc.returncode != 0:
                    break
                if "Rerun to get" not in log and "rerunfilecheck" not in log:
                    break
            pdf = Path(tmp, "resume.pdf")
            if not pdf.exists() or proc.returncode != 0:
                raise LatexCompileError(_compile_error(log), log[-4000:])
            return pdf.read_bytes()
    finally:
        _COMPILE_SLOTS.release()


def _compile_error(log):
    err = next((ln for ln in log.splitlines() if ln.startswith("!") or re.match(r"^\./resume\.tex:\d+:", ln)), "")
    missing = re.search(r"File `([^']+\.(?:sty|cls))' not found", log)
    if missing:
        return (f"Your resume uses the LaTeX package {missing.group(1)}, which our PDF builder doesn't have. "
                f"Download the .tex file and compile it on Overleaf, or switch to a standard template.")
    return "Your LaTeX didn't compile" + (f": {err.lstrip('!./ ').strip()[:200]}" if err else ".")
