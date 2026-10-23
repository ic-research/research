"""Resolve an arXiv abs/pdf link or paper id into PDF bytes.

Only arXiv identifiers are accepted. The PDF is always fetched from
https://arxiv.org/pdf/{id} so a pasted URL is never requested directly.
"""

from __future__ import annotations

import logging
import re
import xml.etree.ElementTree as ET
from dataclasses import dataclass
from urllib.parse import urlparse

import httpx

from app.ingestion.latex import latex_title_to_text
from app.ingestion.names import split_name
from app.ingestion.pdf_fetch import PdfFetchError, Resolver, fetch_pdf

logger = logging.getLogger("ic_research.arxiv")

USER_AGENT = "ICResearch/0.1 (local research desk)"
PDF_URL = "https://arxiv.org/pdf/{arxiv_id}"
ATOM_URL = "https://export.arxiv.org/api/query"
# arXiv's query API takes a comma-separated id_list; keep each request small.
LOOKUP_BATCH = 100
_ATOM = {"atom": "http://www.w3.org/2005/Atom", "arxiv": "http://arxiv.org/schemas/atom"}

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


@dataclass(frozen=True)
class ArxivDetails:
    """What arXiv's query API says about a paper (specs/011-author-year-
    citations, T004). `authors` is None when arXiv didn't answer, and a
    list (possibly empty) when it did; `year` is the first version's."""

    title: str | None = None
    authors: list[dict[str, str]] | None = None
    year: int | None = None
    # For the library's details (specs/014-paper-library, FR-012): the
    # abstract, and the journal reference as the venue. "" when arXiv
    # answered without one; None when it didn't answer.
    abstract: str | None = None
    venue: str | None = None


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
) -> tuple[bytes, ArxivDetails]:
    """Download the PDF for a validated arXiv id. Returns (bytes, details);
    the details are empty when arXiv's query API didn't answer.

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
) -> tuple[bytes, ArxivDetails]:
    found = await _query(client, [arxiv_id])
    details = (found or {}).get(unversioned(arxiv_id), ArxivDetails())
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
    # Empty when arXiv wouldn't say (it answers 406 while throttling); the
    # caller picks the fallback name, since a DOI import knows a better one.
    return data, details


async def lookup_arxiv_details(
    arxiv_ids: list[str], *, client: httpx.AsyncClient | None = None
) -> dict[str, ArxivDetails] | None:
    """Details for several papers at once, keyed by unversioned id, for
    papers imported before their authors were stored (specs/011, FR-007).
    None when arXiv couldn't be reached or is throttling: worth retrying
    later. Otherwise every id arXiv knows is in the result; one it doesn't
    know (withdrawn, mistyped) is left out."""
    if client is None:
        async with httpx.AsyncClient(
            timeout=httpx.Timeout(30.0, connect=10.0), trust_env=False
        ) as own:
            return await lookup_arxiv_details(arxiv_ids, client=own)
    found: dict[str, ArxivDetails] = {}
    for start in range(0, len(arxiv_ids), LOOKUP_BATCH):
        batch = await _query(client, arxiv_ids[start : start + LOOKUP_BATCH])
        if batch is None:
            return None
        found.update(batch)
    return found


async def _query(client: httpx.AsyncClient, arxiv_ids: list[str]) -> dict[str, ArxivDetails] | None:
    """One request to arXiv's query API. None when it didn't answer."""
    # arXiv's query API answers 406 for a versioned id ("1706.03762v5"), so
    # ask without the version — same paper, same details. One malformed id
    # makes arXiv answer the whole batch with a single error entry, so ids
    # that don't parse are never sent (a stored id could be anything).
    ids = list(
        dict.fromkeys(
            unversioned(parsed) for arxiv_id in arxiv_ids if (parsed := parse_arxiv_id(arxiv_id))
        )
    )
    if not ids:
        return {}
    try:
        response = await client.get(
            ATOM_URL,
            # max_results defaults to 10, which would cut a batch short.
            params={"id_list": ",".join(ids), "max_results": len(ids)},
            headers={"User-Agent": USER_AGENT, "Accept": "application/atom+xml"},
        )
        response.raise_for_status()
        root = ET.fromstring(response.content)
    except (httpx.HTTPError, ET.ParseError) as exc:
        logger.warning("arXiv details lookup failed for %s: %s", ids, exc)
        return None
    found = {}
    for entry in root.findall("atom:entry", _ATOM):
        entry_id = entry.findtext("atom:id", default="", namespaces=_ATOM)
        if "/api/errors" in entry_id:
            # The batch was rejected (an id arXiv won't take), which says
            # nothing about the other papers: not an answer.
            logger.warning("arXiv rejected the details lookup for %s: %s", ids, entry_id)
            return None
        # Each entry names its paper by abs URL, which tells the batch's
        # papers apart. A paper arXiv doesn't know is simply left out.
        arxiv_id = parse_arxiv_id(entry_id)
        if arxiv_id is not None:
            found[unversioned(arxiv_id)] = _details(entry)
    return found


def _details(entry: ET.Element) -> ArxivDetails:
    raw_title = entry.findtext("atom:title", default="", namespaces=_ATOM) or ""
    # arXiv returns titles with their TeX ("$τ^-\\to Λπ^-$"): make it readable.
    title = latex_title_to_text(" ".join(raw_title.split()).strip()) or None
    authors = [
        author
        for name in entry.findall("atom:author/atom:name", _ATOM)
        if (author := split_name(name.text or "")) is not None
    ]
    # <published> is the first version's date; <updated> is the latest's.
    published = (entry.findtext("atom:published", default="", namespaces=_ATOM) or "").strip()
    year = int(published[:4]) if re.match(r"\d{4}-", published) else None
    summary = entry.findtext("atom:summary", default="", namespaces=_ATOM) or ""
    journal = entry.findtext("arxiv:journal_ref", default="", namespaces=_ATOM) or ""
    return ArxivDetails(
        title=title,
        authors=authors,
        year=year,
        abstract=" ".join(summary.split()),
        venue=" ".join(journal.split()),
    )
