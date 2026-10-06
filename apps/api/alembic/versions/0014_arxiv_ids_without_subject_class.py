"""Drop the subject class from stored old-style arXiv ids
(specs/009-arxiv-doi-import, follow-up).

An old-style id's subject class isn't part of the id: math.GT/0309136 is
math/0309136, and new imports now store that form. Papers imported before
(by 0013's backfill or since) may have kept it, which would stop a new
import of the same paper being recognized as a duplicate. arXiv's DOIs
for these papers have no subject class either.

Revision ID: 0014
Revises: 0013
Create Date: 2026-10-06

"""
import re
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa

revision: str = "0014"
down_revision: Union[str, None] = "0013"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

# Kept here rather than imported from app code, so a later change to the
# app can't change what this migration does.
_OLD_STYLE = re.compile(r"^([a-z\-]+)\.[a-z\-]+/(\d{7})$", re.IGNORECASE)
_ARXIV_DOI = "10.48550/arxiv."


def without_subject_class(arxiv_id: str | None) -> str | None:
    """math.GT/0309136 -> math/0309136; anything else is returned as is.
    Stored ids are unversioned (0013)."""
    match = _OLD_STYLE.fullmatch(arxiv_id or "")
    if match is None:
        return arxiv_id
    return f"{match.group(1)}/{match.group(2)}".lower()


def doi_without_subject_class(doi: str | None) -> str | None:
    if doi is None or not doi.startswith(_ARXIV_DOI):
        return doi
    return _ARXIV_DOI + without_subject_class(doi[len(_ARXIV_DOI) :])


def upgrade() -> None:
    bind = op.get_bind()
    rows = bind.execute(
        sa.text(
            "SELECT id, arxiv_id, doi FROM document "
            "WHERE arxiv_id IS NOT NULL OR doi LIKE '10.48550/arxiv.%'"
        )
    ).fetchall()
    for document_id, arxiv_id, doi in rows:
        fixed_id, fixed_doi = without_subject_class(arxiv_id), doi_without_subject_class(doi)
        if (fixed_id, fixed_doi) != (arxiv_id, doi):
            bind.execute(
                sa.text("UPDATE document SET arxiv_id = :arxiv_id, doi = :doi WHERE id = :id"),
                {"arxiv_id": fixed_id, "doi": fixed_doi, "id": document_id},
            )


def downgrade() -> None:
    # The subject class can't be recovered, and isn't needed: both forms
    # name the same paper.
    pass
