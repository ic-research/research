"""document.authors / document.year and article.citation_style, for
author-year citations (specs/011-author-year-citations, FR-001/FR-005).

`authors` stays NULL until known: NULL means never looked up or entered,
an empty list means looked up and none listed (plan.md, decision 1), so
no backfill is done here. Every existing article keeps numbered citations.

Revision ID: 0015
Revises: 0014
Create Date: 2026-10-06

"""

from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

revision: str = "0015"
down_revision: Union[str, None] = "0014"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column("document", sa.Column("authors", postgresql.JSONB(), nullable=True))
    op.add_column("document", sa.Column("year", sa.Integer(), nullable=True))
    op.add_column(
        "article",
        sa.Column("citation_style", sa.String(), nullable=False, server_default="numbered"),
    )


def downgrade() -> None:
    op.drop_column("article", "citation_style")
    op.drop_column("document", "year")
    op.drop_column("document", "authors")
