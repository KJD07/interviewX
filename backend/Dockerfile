FROM python:3.11-slim

ENV PYTHONDONTWRITEBYTECODE=1
ENV PYTHONUNBUFFERED=1
# glibc makes one malloc arena per thread; the sweep's thread pool otherwise
# leaves ~1 GB of fragmented, never-returned RAM (billed per GB-minute).
ENV MALLOC_ARENA_MAX=2

WORKDIR /app

# TeX Live: compiles candidates' tailored LaTeX resumes to PDF locally for
# "Match this JD" (apps/careers/latex_resume.py) — free, no external API.
# These cover common pdflatex resume templates (e.g. Jake's Resume); icon
# fonts like fontawesome5 live in texlive-fonts-extra (~1 GB) and are left
# out — templates needing them (or XeLaTeX) get the .tex download instead.
# cm-super (~58 MB) supplies Type1 EC/TC fonts (T1/TS1, e.g. tcrm1095): the
# sandboxed compile disables mktexpk, so without it any template using
# fontenc/textcomp symbols fails with "Font tcrm1000 at 600 not found".
RUN apt-get update && apt-get install -y --no-install-recommends \
    libpq-dev gcc \
    texlive-latex-base texlive-latex-recommended texlive-latex-extra texlive-fonts-recommended lmodern cm-super \
    && rm -rf /var/lib/apt/lists/*

COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

COPY . .

EXPOSE 8000

# The entrypoint applies migrations (and collectstatic) before ANY command —
# including one set by docker-compose — so every redeploy migrates. Invoked
# via `sh` so it works even when a bind mount drops the file's exec bit.
ENTRYPOINT ["sh", "./docker-entrypoint.sh"]
# daphne (ASGI), not gunicorn (WSGI) — see docker-compose.yml's backend
# command for why (apps.enterprise's live-camera WebSocket signaling needs
# to share this same port/process).
CMD ["daphne", "-b", "0.0.0.0", "-p", "8000", "config.asgi:application"]
