"""Service configuration and the version stamps the traceability file needs.

Spec §8 requires every released result to record which rubric, mapping table,
model and prompt produced it. Those versions live here so a result can always
be traced back to the exact logic that scored it — bump them whenever the
corresponding artefact changes.
"""

from __future__ import annotations

import os
from pathlib import Path

from dotenv import load_dotenv

BASE_DIR = Path(__file__).resolve().parent.parent
load_dotenv(BASE_DIR / ".env", override=True)

GOOGLE_API_KEY = os.getenv("GOOGLE_API_KEY", "")

# Gemini handles transcription, grading and (for now) pronunciation. Grading
# runs at temperature 0 per spec §5.3.
TRANSCRIBE_MODEL = os.getenv("TRANSCRIBE_MODEL", "gemini-2.5-flash")
GRADER_MODEL = os.getenv("GRADER_MODEL", "gemini-2.5-pro")
GRADER_TEMPERATURE = 0.0

# Per-call ceiling, and a ceiling for the whole scoring run. A request with no
# timeout can hang indefinitely, which for a candidate means staring at a
# "Marking…" screen that will never resolve — better to fail and say so, since
# the audio is already stored and the test can simply be rescored.
GEMINI_TIMEOUT_MS = int(os.getenv("GEMINI_TIMEOUT_MS", "120000"))
SCORING_TIMEOUT_SECONDS = float(os.getenv("SCORING_TIMEOUT_SECONDS", "300"))

# The Part 2 live examiner (speech-to-speech). A different model family from the
# graders: this one has to hold a conversation in real time, not reason over an
# evidence pack.
LIVE_MODEL = os.getenv("LIVE_MODEL", "gemini-2.5-flash-native-audio-preview-12-2025")
LIVE_VOICE = os.getenv("LIVE_VOICE", "Kore")

# Version stamps (spec §8 traceability).
RUBRIC_VERSION = "placeholder-0.1"  # bump when real rubric texts land
MAPPING_TABLE_VERSION = "natgeo-correlation-1.0"
PROMPT_VERSION = "2026-07-12.1"
# Writing grades against the IELTS Writing public descriptors (ielts_writing_descriptors.md).
# 'public-0.1' = the reproduced public version pending a word-for-word check.
WRITING_RUBRIC_VERSION = "public-0.1"

# Durable storage (Phase 1). Both come from the environment; without them the app
# has nowhere to put a recording or a score. DATABASE_URL must be Neon's *pooled*
# endpoint — the un-pooled one runs out of connections under a serverless or
# multi-worker load.
DATABASE_URL = os.getenv("DATABASE_URL", "")
BLOB_READ_WRITE_TOKEN = os.getenv("BLOB_READ_WRITE_TOKEN", "")

# The web app's origin(s), comma-separated. The deployed front end lives on a
# different host from the API, so its origin has to be allowed explicitly —
# forget it and every call fails, and the browser reports it as a CORS error
# rather than as the configuration mistake it is.
ALLOWED_ORIGINS = [
    origin.strip()
    for origin in os.getenv(
        "ALLOWED_ORIGINS", "http://localhost:3000,http://localhost:3010"
    ).split(",")
    if origin.strip()
]

# Clerk authentication. The API verifies the session JWT statelessly against
# Clerk's PUBLIC JWKS, so it needs NO Clerk secret — only the web side holds that
# (IDENTITY doc §3). CLERK_ISSUER is the Frontend API URL: both the pinned `iss`
# we trust AND where the JWKS lives (CLERK_ISSUER + /.well-known/jwks.json). It
# differs between Clerk's dev and prod instances, so never hardcode it.
# CLERK_AUTHORIZED_PARTIES is the allow-list checked against the token's `azp`
# (the calling origin) — our web origin(s). Left empty, JWT verification is off
# and everyone is a guest, which is the correct pre-config behaviour.
CLERK_ISSUER = os.getenv("CLERK_ISSUER", "")
CLERK_AUTHORIZED_PARTIES = [
    party.strip()
    for party in os.getenv("CLERK_AUTHORIZED_PARTIES", "").split(",")
    if party.strip()
]

# The platform tier (MULTI-CENTRE doc §4): who operates the SaaS itself —
# onboards centres, sees every tenant. An allowlist of Clerk user ids (the JWT's
# `sub`, e.g. "user_2ab…"), comma-separated. Anchored on clerk_user_id, NOT
# email: emails change and alias, and a privilege check must sit on the durable
# key. Empty = no platform admin, and the /platform routes 403 for everyone.
PLATFORM_ADMIN_CLERK_IDS = [
    admin.strip()
    for admin in os.getenv("PLATFORM_ADMIN_CLERK_IDS", "").split(",")
    if admin.strip()
]

# Audio-quality floors (spec §6 hold triggers). Deliberately lenient for v1 —
# tune against real recordings before these gate anything for real.
MIN_SNR_DB = 10.0
MAX_CLIPPING_RATIO = 0.01
MIN_PART_SPEECH_SECONDS = 3.0

# Spec §3: only pauses at or above this length are inventoried.
PAUSE_THRESHOLD_SECONDS = 0.5

# Spec §6: any grader self-reporting below this on any criterion holds the result.
MIN_GRADER_CONFIDENCE = 0.6
