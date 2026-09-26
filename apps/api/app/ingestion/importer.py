"""Turn what the researcher pasted into a paper to import
(specs/009-arxiv-doi-import). T005: recognizing the reference. Fetching
(import_paper) arrives with T009.
"""

from __future__ import annotations

from dataclasses import dataclass

from app.ingestion.arxiv import parse_arxiv_id
from app.ingestion.doi import split_doi

ARXIV_DOI_PREFIX = "10.48550/arxiv."


@dataclass(frozen=True)
class ImportReference:
    """At least one of the two is set. `arxiv_id` set means the paper is
    fetched from arXiv — including when it was pasted as arXiv's own DOI,
    in which case `doi` is kept too."""

    arxiv_id: str | None = None
    doi: str | None = None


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
        # Take the id from the original text: old-style ids keep their case
        # ("math.GT/0309136"), which lower-casing the DOI would lose.
        arxiv_id = parse_arxiv_id(doi[len(ARXIV_DOI_PREFIX) :])
        if arxiv_id is not None:
            return ImportReference(arxiv_id=arxiv_id, doi=canonical)
        # Still a well-formed DOI; let the lookup say whether it exists.
    return ImportReference(doi=canonical)
