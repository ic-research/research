"""Papers no longer have an owning project (specs/014-paper-library, FR-004):
project_paper says which projects a paper is in, since 0017.

Downgrade restores the column from each paper's oldest membership. A paper
in no project can't be given one, so the column comes back nullable.

Revision ID: 0018
Revises: 0017
Create Date: 2026-10-23

"""

from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

revision: str = "0018"
down_revision: Union[str, None] = "0017"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.drop_index("ix_document_project_id", table_name="document")
    op.drop_constraint("document_project_id_fkey", "document", type_="foreignkey")
    op.drop_column("document", "project_id")


def downgrade() -> None:
    op.add_column("document", sa.Column("project_id", postgresql.UUID(as_uuid=True), nullable=True))
    op.execute(
        """
        UPDATE document SET project_id = first.project_id
        FROM (
            SELECT DISTINCT ON (document_id) document_id, project_id
            FROM project_paper ORDER BY document_id, added_at
        ) AS first
        WHERE document.id = first.document_id
        """
    )
    op.create_foreign_key("document_project_id_fkey", "document", "project", ["project_id"], ["id"])
    op.create_index("ix_document_project_id", "document", ["project_id"])
