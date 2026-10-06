"""Turn what the researcher pasted into a paper to import
(specs/009-arxiv-doi-import).

Two steps, so the caller can check for a duplicate in between — after the
DOI lookup (which may reveal an arXiv preprint id) but before any PDF is
downloaded (FR-011):

    reference = parse_import_reference(text)   # no network
    plan = await resolve_import(reference)     # metadata lookups only
    paper = await download_import(plan)        # the PDF itself

`import_paper()` runs both network steps. Every failure is an ImportFailed
carrying the error contract in plan.md.

Both network steps together get IMPORT_SECONDS, which the upload dialog
promises ("gives up after about 2 minutes"): a DOI can list several
places to try, and each download may take up to its own limit.
"""

from __future__ import annotations

import asyncio
import re
from collections.abc import Awaitable
from dataclasses import dataclass, field
from typing import Literal

from app.config import get_settings
from app.ingestion.arxiv import ArxivError, fetch_arxiv_pdf, parse_arxiv_id
from app.ingestion.doi import (
    ARXIV_DOI_PREFIX,
    DoiLookupUnreachable,
    DoiNotFound,
    PdfCandidate,
    resolve_doi,
    split_doi,
)
from app.ingestion.pdf_fetch import PdfFetchError, fetch_pdf

SIZE_LIMIT_LABEL = "20MB"
IMPORT_SECONDS = 120.0
PREPRINT_NOTE = (
    "No downloadable copy of the published version was found, so a preprint was added instead."
)


@dataclass(frozen=True)
class ImportReference:
    """At least one of the two is set. `arxiv_id` set means the paper is
    fetched from arXiv — including when it was pasted as arXiv's own DOI,
    in which case `doi` is kept too."""

    arxiv_id: str | None = None
    doi: str | None = None


class ImportFailed(Exception):
    """An import that added nothing. `error`/`message`/`status_code` follow
    the error contract in specs/009-arxiv-doi-import/plan.md."""

    def __init__(self, error: str, message: str, status_code: int, **extra) -> None:
        super().__init__(message)
        self.error = error
        self.message = message
        self.status_code = status_code
        self.extra = extra


@dataclass(frozen=True)
class ImportPlan:
    """What's known before downloading. `arxiv_id` is the arXiv paper to
    fetch (pasted), or for a DOI the arXiv preprint to fall back on; both
    ids identify the paper for the duplicate check."""

    source: Literal["arxiv", "doi"]
    arxiv_id: str | None
    doi: str | None
    title: str | None = None
    candidates: list[PdfCandidate] = field(default_factory=list)
    # The published version's, from CrossRef (specs/011, FR-006).
    authors: list[dict[str, str]] | None = None
    year: int | None = None


@dataclass(frozen=True)
class ImportedPaper:
    data: bytes
    title: str
    filename: str
    arxiv_id: str | None
    doi: str | None
    # Shown to the researcher once, e.g. that a preprint was used (FR-009).
    note: str | None = None
    # For author-year citations (specs/011, FR-006): None when unknown.
    authors: list[dict[str, str]] | None = None
    year: int | None = None


def parse_import_reference(raw: str) -> ImportReference | None:
    """Recognize an arXiv link/id or a DOI in `raw`, or return None. arXiv is
    tried first; an arXiv-issued DOI (10.48550/arXiv.X) maps to arXiv id X."""
    arxiv_id = parse_arxiv_id(raw)
    if arxiv_id is not None:
        return ImportReference(arxiv_id=arxiv_id)

    doi = split_doi(raw)
    if doi is None:
        return None
    canonical = doi.lower()
    if canonical.startswith(ARXIV_DOI_PREFIX):
        arxiv_id = parse_arxiv_id(doi[len(ARXIV_DOI_PREFIX) :])
        if arxiv_id is not None:
            # From the canonical id, so 10.48550/arXiv.math.GT/0309136 is
            # stored as the DOI arXiv really issued (…arxiv.math/0309136).
            return ImportReference(arxiv_id=arxiv_id, doi=ARXIV_DOI_PREFIX + arxiv_id)
        # Still a well-formed DOI; let the lookup say whether it exists.
    return ImportReference(doi=canonical)


async def resolve_import(reference: ImportReference) -> ImportPlan:
    """Metadata only — no PDF is downloaded here. An arXiv reference needs
    no lookup; a DOI is resolved to its candidate PDF locations."""
    if reference.arxiv_id is not None:
        return ImportPlan("arxiv", arxiv_id=reference.arxiv_id, doi=reference.doi)
    assert reference.doi is not None
    try:
        resolution = await resolve_doi(reference.doi)
    except DoiNotFound as exc:
        raise ImportFailed(
            "doi_not_found", "That DOI doesn't exist. Check it for typos.", 422
        ) from exc
    except DoiLookupUnreachable as exc:
        raise _unreachable() from exc
    return ImportPlan(
        "doi",
        arxiv_id=resolution.preprint_arxiv_id,
        doi=reference.doi,
        title=resolution.title,
        candidates=resolution.candidates,
        authors=resolution.authors,
        year=resolution.year,
    )


async def download_import(plan: ImportPlan) -> ImportedPaper:
    if plan.source == "arxiv":
        assert plan.arxiv_id is not None
        return await _download_arxiv(plan.arxiv_id, plan.doi)
    return await _download_doi(plan)


async def import_paper(reference: ImportReference) -> ImportedPaper:
    deadline = import_deadline()
    plan = await within(deadline, resolve_import(reference))
    return await within(deadline, download_import(plan))


def import_deadline() -> float:
    """When an import that starts now must have finished (event-loop time)."""
    return asyncio.get_running_loop().time() + IMPORT_SECONDS


async def within[T](deadline: float, step: Awaitable[T]) -> T:
    """Run one network step of an import, failing with ImportFailed if the
    import's deadline passes. Steps are bounded one at a time so the
    caller's own work in between (the duplicate check's query) is never
    cut off part-way."""
    try:
        async with asyncio.timeout_at(deadline):
            return await step
    except TimeoutError as exc:
        raise ImportFailed(
            "source_unreachable",
            "The paper's source took too long to respond. Try again later, "
            "or download the PDF and add it as a file.",
            504,
        ) from exc


async def _download_arxiv(arxiv_id: str, doi: str | None) -> ImportedPaper:
    try:
        data, details = await fetch_arxiv_pdf(arxiv_id)
    except ArxivError as exc:
        raise _from_arxiv_error(exc) from exc
    name = details.title or arxiv_id.replace("/", "_")
    return ImportedPaper(
        data,
        name,
        _arxiv_filename(arxiv_id),
        arxiv_id,
        doi,
        authors=details.authors,
        year=details.year,
    )


async def _download_doi(plan: ImportPlan) -> ImportedPaper:
    """Try each candidate, then the arXiv preprint. Outcome when none gives
    a PDF: too large if any was, "no copy" if any source answered, and
    "couldn't reach" only when none did."""
    assert plan.doi is not None
    answered = too_large = False
    for candidate in plan.candidates:
        try:
            data = await fetch_pdf(candidate.url)
        except PdfFetchError as exc:
            answered = answered or exc.answered
            too_large = too_large or exc.kind == "too_large"
            continue
        return ImportedPaper(
            data,
            plan.title or plan.doi,
            _doi_filename(plan.doi),
            plan.arxiv_id,
            plan.doi,
            note=PREPRINT_NOTE if candidate.preprint else None,
            authors=plan.authors,
            year=plan.year,
        )

    if plan.arxiv_id is not None:
        try:
            data, details = await fetch_arxiv_pdf(plan.arxiv_id)
        except ArxivError as exc:
            answered = answered or exc.answered
            too_large = too_large or exc.error == "file_too_large"
        else:
            # The preprint's own title (FR-007): it may differ from the
            # published one. When arXiv won't say (throttling), the published
            # title beats a bare arXiv id.
            name = details.title or plan.title or plan.doi
            # Likewise the preprint's own authors and year (spec 011, User
            # Story 2.3), falling back on the published version's when arXiv
            # didn't answer.
            preprint = details.authors is not None
            return ImportedPaper(
                data,
                name,
                _doi_filename(plan.doi),
                plan.arxiv_id,
                plan.doi,
                note=PREPRINT_NOTE,
                authors=details.authors if preprint else plan.authors,
                year=details.year if preprint else plan.year,
            )

    nothing_tried = not plan.candidates and plan.arxiv_id is None
    if too_large:
        raise _too_large()
    if answered or nothing_tried:
        raise _no_copy()
    raise _unreachable()


def _from_arxiv_error(exc: ArxivError) -> ImportFailed:
    if exc.error == "file_too_large":
        return _too_large()
    return ImportFailed(exc.error, exc.message, 502)


def _too_large() -> ImportFailed:
    return ImportFailed(
        "file_too_large", "Document exceeds the 20MB limit.", 422, limit=SIZE_LIMIT_LABEL
    )


def _no_copy() -> ImportFailed:
    message = (
        "Couldn't find a copy of this paper that can be downloaded automatically. "
        "Download the PDF from the publisher and add it as a file."
    )
    if not get_settings().unpaywall_email:
        # Single-user, local-first: the researcher is also whoever runs the
        # app, and without Unpaywall many open papers end up here (plan.md,
        # "Findings During Implementation").
        message += " Setting UNPAYWALL_EMAIL in .env lets the app find more free copies."
    return ImportFailed("no_open_access", message, 422)


def _unreachable() -> ImportFailed:
    return ImportFailed(
        "source_unreachable",
        "Couldn't reach the paper's source. Check your connection and try again.",
        502,
    )


def _arxiv_filename(arxiv_id: str) -> str:
    return f"{arxiv_id.replace('/', '_')}.pdf"


def _doi_filename(doi: str) -> str:
    return f"{re.sub(r'[^A-Za-z0-9._-]+', '_', doi)[:120]}.pdf"
