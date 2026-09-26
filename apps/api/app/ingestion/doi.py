"""Recognize a DOI in the forms a researcher pastes, and (later, T007)
resolve it to open-access PDF locations (specs/009-arxiv-doi-import).

Parsing never touches the network, and a pasted doi.org link is only ever
read for the DOI in it, never fetched (FR-004).
"""

from __future__ import annotations

import re
from urllib.parse import unquote, urlsplit

# "10." + a registrant code of 4-9 digits (optionally with ".sub" parts) +
# "/" + a non-empty suffix with no whitespace. CrossRef's own guidance
# suggests the same prefix shape; the suffix is left permissive because
# older DOIs use characters like < > # ; ( ).
_DOI = re.compile(r"^10\.\d{4,9}(?:\.\d+)*/\S+$")
_DOI_HOSTS = {"doi.org", "dx.doi.org"}
_DOI_PREFIX = re.compile(r"^doi\s*:\s*", re.IGNORECASE)
_TRAILING_PUNCTUATION = ".,;:"


def _strip_copy_punctuation(text: str) -> str:
    """Drop punctuation that comes along when a DOI is copied out of running
    text ("… doi:10.1038/nature14539."), keeping brackets a DOI really has:
    a closing one is only dropped when it has no opening partner."""
    while text:
        if text[-1] in _TRAILING_PUNCTUATION:
            text = text[:-1]
        elif text[-1] in ")]}" and text.count(text[-1]) > text.count(
            {")": "(", "]": "[", "}": "{"}[text[-1]]
        ):
            text = text[:-1]
        else:
            break
    return text


def split_doi(raw: str) -> str | None:
    """The DOI in `raw`, with its original case, or None. Use parse_doi()
    for the canonical (lower-cased) form; the original case matters only
    when part of the DOI is itself a case-sensitive id (arXiv's
    10.48550/arXiv.math.GT/0309136)."""
    text = (raw or "").strip()
    if not text:
        return None
    text = _DOI_PREFIX.sub("", text)

    lowered = text.lower()
    looks_like_url = "://" in text or lowered.startswith(
        ("doi.org/", "dx.doi.org/", "www.doi.org/")
    )
    if looks_like_url:
        parts = urlsplit(text if "://" in text else f"https://{text}")
        if parts.scheme.lower() not in {"http", "https"}:
            return None
        host = (parts.hostname or "").lower().removeprefix("www.")
        if host not in _DOI_HOSTS:
            return None
        # Only the path is read; tracking parameters or a #fragment copied
        # along with the link are ignored.
        text = unquote(parts.path.lstrip("/"))

    text = _strip_copy_punctuation(text)
    return text if _DOI.fullmatch(text) else None


def parse_doi(raw: str) -> str | None:
    """Canonical DOI (lower-cased — DOIs are case-insensitive) or None."""
    doi = split_doi(raw)
    return doi.lower() if doi else None
