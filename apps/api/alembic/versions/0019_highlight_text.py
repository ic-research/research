"""A highlight keeps the text it marks (specs/014-paper-library, T013), so a
paper's Highlights tab can list it. Highlights from before have none and are
listed by page.

Revision ID: 0019
Revises: 0018
Create Date: 2026-10-23

"""

from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa

revision: str = "0019"
down_revision: Union[str, None] = "0018"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column("pdf_highlight", sa.Column("text", sa.Text(), nullable=True))


def downgrade() -> None:
    op.drop_column("pdf_highlight", "text")
