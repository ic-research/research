"""document.arxiv_id / document.doi: where an imported paper came from, so
a second import into the same project can be stopped
(specs/009-arxiv-doi-import, FR-011).

Backfills arxiv_id for papers imported from arXiv before this change. They
were saved as "{arxiv_id}.pdf" (old-style ids with "/" written as "_"), so
the id is read back from source_filename. An uploaded file named like an
arXiv id is almost certainly that arXiv paper, so it's treated as one.

Revision ID: 0013
Revises: 0012
Create Date: 2026-09-27

"""
import re
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa

revision: str = "0013"
down_revision: Union[str, None] = "0012"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

# Kept here rather than imported from app code, so a later change to the
# app can't change what this migration does.
_NEW_STYLE = re.compile(r"^(\d{4}\.\d{4,5})(?:v\d+)?\.pdf$", re.IGNORECASE)
_OLD_STYLE = re.compile(r"^([a-z\-]+(?:\.[a-z]{2})?)_(\d{7})(?:v\d+)?\.pdf$", re.IGNORECASE)


def arxiv_id_from_filename(filename: str) -> str | None:
    """The unversioned arXiv id an arXiv import was saved under, or None."""
    name = (filename or "").strip()
    match = _NEW_STYLE.fullmatch(name)
    if match:
        return match.group(1)
    match = _OLD_STYLE.fullmatch(name)
    if match:
        return f"{match.group(1)}/{match.group(2)}"
    return None


def upgrade() -> None:
    op.add_column("document", sa.Column("arxiv_id", sa.String(), nullable=True))
    op.add_column("document", sa.Column("doi", sa.String(), nullable=True))

    bind = op.get_bind()
    rows = bind.execute(sa.text("SELECT id, source_filename FROM document")).fetchall()
    for document_id, filename in rows:
        arxiv_id = arxiv_id_from_filename(filename)
        if arxiv_id is not None:
            bind.execute(
                sa.text("UPDATE document SET arxiv_id = :arxiv_id WHERE id = :id"),
                {"arxiv_id": arxiv_id, "id": document_id},
            )


def downgrade() -> None:
    op.drop_column("document", "doi")
    op.drop_column("document", "arxiv_id")
