"""Extract plain text from an uploaded resume (PDF, DOCX, or text-like files). Runs locally."""

import io
import multiprocessing
import os
import re
import threading
import zipfile

MAX_BYTES = 5 * 1024 * 1024
MAX_DOCX_UNZIPPED_BYTES = 60 * 1024 * 1024
MAX_PDF_PAGES = 15
TEXT_EXTS = {"txt", "md", "rtf", "text", "csv", "html", "htm"}

# PDF parsing runs in a child process: a crafted PDF can make pypdf loop or
# allocate without bound, and in-process that would stall the single daphne
# web process for every user. The child gets a wall-clock timeout plus CPU
# and memory caps, and only a few run at once.
#
# Children are forked from a "forkserver" that has already imported pypdf, so
# each parse starts in milliseconds instead of paying ~1s to import pypdf in a
# fresh interpreter (Match this JD reads back several PDFs per request).
PDF_PARSE_TIMEOUT = int(os.environ.get("PDF_PARSE_TIMEOUT", "15"))      # seconds
PDF_PARSE_MEMORY_BYTES = int(os.environ.get("PDF_PARSE_MEMORY_MB", "768")) * 1024 * 1024
PDF_MAX_TEXT_CHARS = 300_000
_PDF_SLOTS = threading.BoundedSemaphore(int(os.environ.get("PDF_MAX_PARALLEL", "3")))
_CTX_LOCK = threading.Lock()
_CTX = None


class ResumeParseError(ValueError):
    pass


def _mp_context():
    global _CTX
    with _CTX_LOCK:
        if _CTX is None:
            ctx = multiprocessing.get_context("forkserver")
            ctx.set_forkserver_preload(["pypdf"])
            _CTX = ctx
        return _CTX


def _limit_pdf_child():
    """Runs in the child: cap CPU seconds and address space."""
    try:
        import resource

        resource.setrlimit(resource.RLIMIT_CPU, (PDF_PARSE_TIMEOUT, PDF_PARSE_TIMEOUT))
        resource.setrlimit(resource.RLIMIT_AS, (PDF_PARSE_MEMORY_BYTES, PDF_PARSE_MEMORY_BYTES))
    except (ImportError, ValueError, OSError):
        pass  # e.g. macOS refuses RLIMIT_AS; the wall-clock timeout still applies


def _pdf_child(conn, data: bytes, max_pages: int, max_chars: int) -> None:
    """Child-process entry point: parse, send one dict back, exit."""
    _limit_pdf_child()
    try:
        from pypdf import PdfReader

        reader = PdfReader(io.BytesIO(data))
        if reader.is_encrypted:
            conn.send({"encrypted": True})
            return
        text = "\n".join((p.extract_text() or "") for p in reader.pages[:max_pages])
        conn.send({"text": text[:max_chars], "pages": len(reader.pages)})
    except BaseException:  # MemoryError included; the parent only needs "failed"
        conn.send({"error": True})
    finally:
        conn.close()


def read_pdf(data: bytes) -> tuple[str, int]:
    """(text of the first MAX_PDF_PAGES pages, total page count), parsed in a
    sandboxed child process. Raises ResumeParseError on any failure."""
    unreadable = ResumeParseError("Couldn't read this PDF. Try re-exporting it, or upload a DOCX.")
    if not _PDF_SLOTS.acquire(timeout=PDF_PARSE_TIMEOUT):
        raise ResumeParseError("We're reading a lot of resumes right now. Try again in a moment.")
    try:
        ctx = _mp_context()
        parent, child = ctx.Pipe(duplex=False)
        proc = ctx.Process(target=_pdf_child, args=(child, data, MAX_PDF_PAGES, PDF_MAX_TEXT_CHARS), daemon=True)
        proc.start()
        child.close()
        try:
            if not parent.poll(PDF_PARSE_TIMEOUT):
                raise ResumeParseError("This PDF took too long to read. Try re-exporting it, or upload a DOCX.")
            try:
                result = parent.recv()
            except (EOFError, OSError):  # child died (killed by a resource limit) without answering
                raise unreadable
        finally:
            parent.close()
            if proc.is_alive():
                proc.kill()
            proc.join(5)
    finally:
        _PDF_SLOTS.release()
    if not isinstance(result, dict) or result.get("error"):
        raise unreadable
    if result.get("encrypted"):
        raise ResumeParseError("This PDF is password-protected.")
    return result.get("text") or "", int(result.get("pages") or 0)


def _pdf(data: bytes) -> str:
    return read_pdf(data)[0]


def _docx(data: bytes) -> str:
    import docx

    # A .docx is a zip: refuse one that would inflate to far more than a resume.
    with zipfile.ZipFile(io.BytesIO(data)) as z:
        if sum(i.file_size for i in z.infolist()) > MAX_DOCX_UNZIPPED_BYTES:
            raise ResumeParseError("This file is too large to read.")
    d = docx.Document(io.BytesIO(data))
    parts = [p.text for p in d.paragraphs]
    for t in d.tables:
        parts += [c.text for row in t.rows for c in row.cells]
    return "\n".join(parts)


def _plain(data: bytes) -> str:
    text = data.decode("utf-8", errors="ignore")
    text = re.sub(r"<[^>]+>", " ", text)  # html tags
    text = re.sub(r"\\[a-z]+-?\d* ?|[{}]", " ", text) if text.lstrip().startswith("{\\rtf") else text
    return text


def extract_text(filename: str, data: bytes) -> str:
    if len(data) > MAX_BYTES:
        raise ResumeParseError("File is too large (max 5 MB).")
    ext = (filename.rsplit(".", 1)[-1] if "." in filename else "").lower()
    try:
        if data[:5] == b"%PDF-" or ext == "pdf":
            text = _pdf(data)
        elif ext == "docx" or (data[:2] == b"PK" and zipfile.is_zipfile(io.BytesIO(data))):
            text = _docx(data)
        elif ext in ("doc", "odt", "pages"):
            raise ResumeParseError("Legacy .doc/.odt files aren't supported — save as PDF or DOCX.")
        elif ext in TEXT_EXTS or ext == "":
            text = _plain(data)
        else:
            raise ResumeParseError("Unsupported file type. Upload a PDF, DOCX or text file.")
    except ResumeParseError:
        raise
    except Exception as exc:
        raise ResumeParseError("Couldn't read this file. Try another format or paste the text.") from exc
    text = re.sub(r"[ \t]+", " ", text).strip()
    if len(text) < 100:
        raise ResumeParseError("No readable text found (scanned image PDFs aren't supported). Paste the text instead.")
    return text
