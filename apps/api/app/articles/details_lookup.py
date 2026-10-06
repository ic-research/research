"""The one-time authors-and-year lookup for papers imported before those
were stored (specs/011-author-year-citations, FR-007; plan.md decision 3).

It runs when an article switches to author-year, for the project's papers
that have an arXiv id or DOI and no authors yet (`authors IS NULL`). An
answered lookup always leaves a list, possibly empty, so it never repeats;
an unreachable service leaves NULL, so the next switch tries again.
Uploaded files have no id and are never looked up (FR-011).
"""

from __future__ import annotations

import asyncio
import logging

from app.ingestion.arxiv import lookup_arxiv_details, unversioned
from app.ingestion.doi import lookup_crossref_details
from app.models.document import Document

logger = logging.getLogger("ic_research.details_lookup")

# The switch waits for the lookup so the names are right at once; past this,
# it returns with whatever was found and title fallbacks for the rest.
LOOKUP_SECONDS = 15.0
# CrossRef answers one DOI per request; a few at a time is polite.
CROSSREF_AT_ONCE = 4


def needs_lookup(document: Document) -> bool:
    return document.authors is None and bool(document.arxiv_id or document.doi)


async def fill_missing_details(documents: list[Document]) -> None:
    """Set `authors` and `year` on each eligible document in place. The
    caller commits."""
    eligible = [d for d in documents if needs_lookup(d)]
    if not eligible:
        return
    try:
        async with asyncio.timeout(LOOKUP_SECONDS):
            await _fill(eligible)
    except TimeoutError:
        left = sum(1 for d in eligible if d.authors is None)
        logger.warning("Details lookup stopped after %ss; %d paper(s) left", LOOKUP_SECONDS, left)


def _apply(document: Document, authors: list[dict[str, str]], year: int | None) -> None:
    document.authors = authors
    if document.year is None:
        document.year = year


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
                    _apply(document, details.authors or [], details.year)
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
