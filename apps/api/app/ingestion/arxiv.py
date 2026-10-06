"""Resolve an arXiv abs/pdf link or paper id into PDF bytes.

Only arXiv identifiers are accepted. The PDF is always fetched from
https://arxiv.org/pdf/{id} so a pasted URL is never requested directly.
"""

from __future__ import annotations

import logging
import re
import xml.etree.ElementTree as ET
from urllib.parse import urlparse

import httpx

from app.ingestion.latex import latex_title_to_text
from app.ingestion.pdf_fetch import PdfFetchError, Resolver, fetch_pdf

logger = logging.getLogger("ic_research.arxiv")

USER_AGENT = "ICResearch/0.1 (local research desk)"
PDF_URL = "https://arxiv.org/pdf/{arxiv_id}"
ATOM_URL = "https://export.arxiv.org/api/query"

_NEW_ID = re.compile(r"^\d{4}\.\d{4,5}(?:v\d+)?$")
# archive[.subject-class]/YYMMNNN[vN], e.g. hep-th/9901001, math.GT/0309136,
# cond-mat.mes-hall/0101001 (the identifiers arXiv used until March 2007).
_OLD_ID = re.compile(r"^([a-z\-]+)(?:\.[a-z\-]+)?/(\d{7}(?:v\d+)?)$", re.IGNORECASE)
_VERSION_SUFFIX = re.compile(r"v\d+$")
_ARXIV_HOSTS = {
    "arxiv.org",
    "www.arxiv.org",
    "export.arxiv.org",
    "ar5iv.org",
    "ar5iv.labs.arxiv.org",
}


class ArxivError(Exception):
    def __init__(self, error: str, message: str, answered: bool = True) -> None:
        super().__init__(message)
        self.error = error
        self.message = message
        # False when arXiv couldn't be reached at all (network / server
        # error), so a DOI import falling back on a preprint can tell
        # "couldn't reach" apart from "no copy" (specs/009, T009).
        self.answered = answered


def unversioned(arxiv_id: str) -> str:
    """The paper's id without its version: 1706.03762v5 -> 1706.03762. Every
    version is the same paper — this is the form stored on Document for the
    duplicate check (specs/009-arxiv-doi-import, FR-011)."""
    return _VERSION_SUFFIX.sub("", arxiv_id)


def parse_arxiv_id(raw: str) -> str | None:
    """Return a canonical arXiv id, or None if the input is not an arXiv paper."""
    text = (raw or "").strip()
    if not text:
        return None
    if text.lower().startswith("arxiv:"):
        text = text.split(":", 1)[1].strip()

    looks_like_url = "://" in text or text.lower().startswith(
        ("arxiv.org/", "www.arxiv.org/", "export.arxiv.org/")
    )
    if looks_like_url:
        parsed = urlparse(text if "://" in text else f"https://{text}")
        host = (parsed.netloc or "").lower()
        if host.startswith("www."):
            host = host[4:]
        if host not in _ARXIV_HOSTS:
            return None
        path = parsed.path.lstrip("/")
        for prefix in ("abs/", "pdf/", "html/", "e-print/", "src/", "format/"):
            if path.lower().startswith(prefix):
                path = path[len(prefix) :]
                break
        path = path.removesuffix(".pdf")
        text = path.strip().strip("/")

    if _NEW_ID.fullmatch(text):
        return text
    old = _OLD_ID.fullmatch(text)
    if old:
        # The subject class isn't part of an old-style id: math.GT/0309136 is
        # math/0309136, the only form arXiv's query API and DOIs know (the
        # PDF is the same either way). Dropping it gets the title, and makes
        # both forms one paper for the duplicate check.
        return f"{old.group(1)}/{old.group(2)}".lower()
    return None


async def fetch_arxiv_pdf(
    arxiv_id: str,
    *,
    client: httpx.AsyncClient | None = None,
    resolve: Resolver | None = None,
) -> tuple[bytes, str | None]:
    """Download the PDF for a validated arXiv id. Returns (bytes, title),
    the title being None when arXiv's query API didn't give one.

    The download goes through the same guarded fetcher as DOI imports
    (specs/009-arxiv-doi-import, T004); `client` and `resolve` are
    injectable for tests."""
    timeout = httpx.Timeout(30.0, connect=10.0)
    headers = {"User-Agent": USER_AGENT, "Accept": "application/pdf"}
    if client is None:
        async with httpx.AsyncClient(timeout=timeout, headers=headers, trust_env=False) as own:
            return await _fetch(own, arxiv_id, resolve)
    return await _fetch(client, arxiv_id, resolve)


async def _fetch(
    client: httpx.AsyncClient, arxiv_id: str, resolve: Resolver | None
) -> tuple[bytes, str | None]:
    # arXiv's query API answers 406 for a versioned id ("1706.03762v5"), so
    # ask for the paper's title without the version — same paper, same title.
    title = await _fetch_title(client, unversioned(arxiv_id))
    try:
        data = await fetch_pdf(PDF_URL.format(arxiv_id=arxiv_id), client=client, resolve=resolve)
    except PdfFetchError as exc:
        logger.warning("arXiv download failed for %s: %s", arxiv_id, exc.detail)
        if exc.kind == "too_large":
            raise ArxivError("file_too_large", "Document exceeds the 20MB limit.") from exc
        if exc.kind == "not_pdf" and exc.status is None:
            raise ArxivError("download_failed", "That arXiv link did not return a PDF.") from exc
        raise ArxivError(
            "download_failed", "Could not download that paper from arXiv.", answered=exc.answered
        ) from exc
    # None when arXiv wouldn't say (it answers 406 while throttling); the
    # caller picks the fallback name, since a DOI import knows a better one.
    return data, title


async def _fetch_title(client: httpx.AsyncClient, arxiv_id: str) -> str | None:
    try:
        response = await client.get(
            ATOM_URL,
            params={"id_list": arxiv_id},
            headers={"User-Agent": USER_AGENT, "Accept": "application/atom+xml"},
        )
        response.raise_for_status()
    except httpx.HTTPError:
        return None
    try:
        root = ET.fromstring(response.content)
    except ET.ParseError:
        return None
    ns = {"atom": "http://www.w3.org/2005/Atom"}
    entry = root.find("atom:entry", ns)
    if entry is None:
        return None
    raw = entry.findtext("atom:title", default="", namespaces=ns) or ""
    # arXiv returns titles with their TeX ("$τ^-\\to Λπ^-$"): make it readable.
    title = latex_title_to_text(" ".join(raw.split()).strip())
    return title or None
