"""The one-time authors-and-year lookup for papers imported before those
were stored (specs/011-author-year-citations, FR-007; plan.md decision 3).

It runs when an article switches to author-year, for the project's papers
that have an arXiv id or DOI and no authors yet (`authors IS NULL`). An
answered lookup always leaves a list, possibly empty, so it never repeats;
an unreachable service leaves NULL, so it's tried again: on the next
switch, or when an author-year article loads (`retry_in_background`, a
spec 011 follow-up), at most once per RETRY_COOLDOWN_SECONDS per paper.
Uploaded files have no id and are never looked up (FR-011).
"""

from __future__ import annotations

import asyncio
import logging
import uuid
from collections.abc import Callable
from contextlib import AbstractAsyncContextManager

from sqlalchemy.ext.asyncio import AsyncSession

from app.api.lookups import documents_for_project
from app.ingestion.arxiv import lookup_arxiv_details, unversioned
from app.ingestion.doi import lookup_crossref_details
from app.models.document import Document

logger = logging.getLogger("ic_research.details_lookup")

# The switch waits for the lookup so the names are right at once; past this,
# it returns with whatever was found and title fallbacks for the rest.
LOOKUP_SECONDS = 15.0
# CrossRef answers one DOI per request; a few at a time is polite.
CROSSREF_AT_ONCE = 4
# A paper whose lookup found the service unreachable (arXiv throttling,
# say) is tried again on a later load, but not more often than this, so a
# service that's down isn't asked on every load.
RETRY_COOLDOWN_SECONDS = 60.0

SessionFactory = Callable[[], AbstractAsyncContextManager[AsyncSession]]

# When each paper was last looked up, and which projects have a background
# lookup running: in-process, so a restart simply allows a fresh try.
_last_tried: dict[str, float] = {}
_running: set[str] = set()


def needs_lookup(document: Document) -> bool:
    """Never looked up: authors, or (since specs/014-paper-library) the
    abstract, still unknown. "" means looked up and there was none."""
    unknown = document.authors is None or document.abstract is None
    return unknown and bool(document.arxiv_id or document.doi)


def _now() -> float:
    return asyncio.get_running_loop().time()


def due_for_retry(documents: list[Document]) -> list[Document]:
    """The papers an article load should look up: eligible, and not tried
    within the cooldown."""
    now = _now()
    return [
        d
        for d in documents
        if needs_lookup(d)
        and now - _last_tried.get(str(d.id), -RETRY_COOLDOWN_SECONDS) >= RETRY_COOLDOWN_SECONDS
    ]


def lookup_running(project_id: uuid.UUID) -> bool:
    return str(project_id) in _running


def mark_tried(documents: list[Document]) -> None:
    now = _now()
    for document in documents:
        _last_tried[str(document.id)] = now


async def fill_missing_details(documents: list[Document]) -> None:
    """Set `authors` and `year` on each eligible document in place. The
    caller commits."""
    eligible = [d for d in documents if needs_lookup(d)]
    if not eligible:
        return
    mark_tried(eligible)
    try:
        async with asyncio.timeout(LOOKUP_SECONDS):
            await _fill(eligible)
    except TimeoutError:
        left = sum(1 for d in eligible if d.authors is None)
        logger.warning("Details lookup stopped after %ss; %d paper(s) left", LOOKUP_SECONDS, left)


def _apply(
    document: Document,
    authors: list[dict[str, str]],
    year: int | None,
    venue: str | None = "",
    abstract: str | None = "",
) -> None:
    """Fill what's unknown; never overwrite what's known or was entered."""
    if document.authors is None:
        document.authors = authors
    if document.year is None:
        document.year = year
    if document.venue is None:
        document.venue = venue or ""
    if document.abstract is None:
        document.abstract = abstract or ""


async def _fill(eligible: list[Document]) -> None:
    # A paper with an arXiv id is the arXiv version (an arXiv import, or a
    # DOI import that fell back on its preprint), so arXiv's details come
    # first, as they do at import.
    from_arxiv = [d for d in eligible if d.arxiv_id]
    from_crossref = [d for d in eligible if not d.arxiv_id]
    if from_arxiv:
        found = await lookup_arxiv_details([d.arxiv_id for d in from_arxiv])
        if found is not None:
            for document in from_arxiv:
                details = found.get(unversioned(document.arxiv_id))
                if details is not None:
                    _apply(
                        document,
                        details.authors or [],
                        details.year,
                        details.venue,
                        details.abstract,
                    )
                elif document.doi:
                    from_crossref.append(document)  # arXiv doesn't know it
                else:
                    _apply(document, [], None)

    limit = asyncio.Semaphore(CROSSREF_AT_ONCE)

    async def one(document: Document) -> None:
        async with limit:
            result = await lookup_crossref_details(document.doi)
        if result is not None:
            _apply(document, *result)

    await asyncio.gather(*(one(d) for d in from_crossref))


def paper_lookup_running(document_id: uuid.UUID) -> bool:
    return f"paper:{document_id}" in _running


async def retry_paper_in_background(
    document_id: uuid.UUID, session_factory: SessionFactory
) -> None:
    """One paper's missing details, looked up after the response that
    scheduled it (a library paper opened, specs/014-paper-library)."""
    key = f"paper:{document_id}"
    _running.add(key)
    try:
        async with session_factory() as session:
            document = await session.get(Document, document_id)
            if document is not None:
                await fill_missing_details([document])
                await session.commit()
    except Exception:
        logger.exception("Background details lookup failed for paper %s", document_id)
    finally:
        _running.discard(key)


async def retry_in_background(
    project_id: uuid.UUID, document_ids: list[str], session_factory: SessionFactory
) -> None:
    """Look up `document_ids` after the response that scheduled it has gone
    out, in a session of its own, so loading the article never waits on
    arXiv or CrossRef (FR-007). The page fetches the article again to show
    the result (`lookup_pending`)."""
    key = str(project_id)
    _running.add(key)
    try:
        async with session_factory() as session:
            documents = [
                d
                for d in await documents_for_project(session, project_id)
                if str(d.id) in document_ids
            ]
            await fill_missing_details(documents)
            await session.commit()
    except Exception:
        # A background task has no one to report to; the paper stays
        # unknown and is tried again after the cooldown.
        logger.exception("Background details lookup failed for project %s", project_id)
    finally:
        _running.discard(key)
