# A container, not a native Python runtime, for one reason: ffmpeg.
#
# The browser records webm/opus, which neither Gemini nor the feature extractor
# can read — every recording passes through ffmpeg. Managed Python runtimes
# (Render's included) don't ship it and won't let you apt-install it, so the app
# would deploy happily and then 500 on the first upload.

FROM python:3.12-slim

RUN apt-get update \
    && apt-get install -y --no-install-recommends ffmpeg \
    && rm -rf /var/lib/apt/lists/*

COPY --from=ghcr.io/astral-sh/uv:latest /uv /usr/local/bin/uv

WORKDIR /app

# Dependencies first, so a code change doesn't re-resolve the whole tree.
COPY pyproject.toml uv.lock ./
RUN uv sync --frozen --no-dev --no-install-project

COPY app ./app

ENV PATH="/app/.venv/bin:$PATH" \
    PYTHONUNBUFFERED=1 \
    # Must point at a mounted disk. On ephemeral storage every deploy silently
    # destroys every recording and score — and a lost test means a student has
    # to come back and sit it again.
    STORAGE_DIR=/var/data

EXPOSE 8000

# $PORT is injected by most platforms; 8000 is the local default.
CMD ["sh", "-c", "uvicorn app.main:app --host 0.0.0.0 --port ${PORT:-8000}"]
