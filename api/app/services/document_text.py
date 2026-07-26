"""Pull text out of an uploaded writing submission.

Pure-Python readers, no system binaries: a .docx is a zip of XML (python-docx),
PDF text comes from pypdf, .txt is decoded directly. A scanned or image-only PDF
has no text layer, so extraction comes back empty — that raises NoExtractableText
so the caller can tell the student to paste the text instead of failing opaquely.
"""

from __future__ import annotations

import io

from docx import Document
from pypdf import PdfReader

# A real essay is hundreds of characters; anything under this means we recovered
# nothing usable (an image-only PDF, a stray file), not a very short essay.
_MIN_CHARS = 20


class UnsupportedDocument(Exception):
    """The file type isn't one we can read."""


class NoExtractableText(Exception):
    """The file was read but held no usable text (e.g. a scanned PDF)."""


def extract_text(filename: str, data: bytes) -> str:
    name = (filename or "").lower()
    if name.endswith(".docx"):
        text = _from_docx(data)
    elif name.endswith(".pdf"):
        text = _from_pdf(data)
    elif name.endswith(".txt"):
        text = data.decode("utf-8", errors="replace")
    else:
        raise UnsupportedDocument("Upload a .docx, .pdf or .txt file, or paste the text instead.")

    text = text.strip()
    if len(text) < _MIN_CHARS:
        raise NoExtractableText(
            "We couldn't read any text from that file. If it's a photo or a scan, "
            "paste the text instead."
        )
    return text


def _from_docx(data: bytes) -> str:
    doc = Document(io.BytesIO(data))
    return "\n".join(p.text for p in doc.paragraphs)


def _from_pdf(data: bytes) -> str:
    reader = PdfReader(io.BytesIO(data))
    return "\n".join(page.extract_text() or "" for page in reader.pages)
