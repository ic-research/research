"""The categories an import made (specs/015-reference-manager-import): kept,
so those left empty at the end can be removed.

Revision ID: 0021
Revises: 0020
Create Date: 2026-11-30

"""

from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

revision: str = "0021"
down_revision: Union[str, None] = "0020"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column(
        "library_import",
        sa.Column(
            "made_category_ids",
            postgresql.JSONB(),
            server_default=sa.text("'[]'::jsonb"),
            nullable=False,
        ),
    )


def downgrade() -> None:
    op.drop_column("library_import", "made_category_ids")
