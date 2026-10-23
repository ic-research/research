"""Paper library: project memberships, categories, paper notes and new paper
details (specs/014-paper-library, FR-001 to FR-013).

Every existing paper becomes a member of the project it was uploaded to,
dated when it was added, so nothing a project shows changes.
document.project_id stays for now; 0018 drops it once nothing reads it
(tasks.md, T002/T003). content_sha256 is filled from the original files
found under data/documents/ (relative to where alembic runs, as the app
stores them); a paper whose file isn't there keeps NULL.

Revision ID: 0017
Revises: 0016
Create Date: 2026-10-23

"""

import hashlib
from pathlib import Path
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

revision: str = "0017"
down_revision: Union[str, None] = "0016"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

ORIGINALS_DIR = Path("data/documents")


def _sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for block in iter(lambda: handle.read(1 << 20), b""):
            digest.update(block)
    return digest.hexdigest()


def upgrade() -> None:
    op.add_column("document", sa.Column("venue", sa.String(), nullable=True))
    op.add_column("document", sa.Column("abstract", sa.Text(), nullable=True))
    op.add_column("document", sa.Column("content_sha256", sa.String(), nullable=True))
    op.create_index("ix_document_content_sha256", "document", ["content_sha256"])

    op.create_table(
        "project_paper",
        sa.Column("project_id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("document_id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column(
            "added_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.ForeignKeyConstraint(["project_id"], ["project.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["document_id"], ["document.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("project_id", "document_id"),
    )
    op.execute(
        "INSERT INTO project_paper (project_id, document_id, added_at) "
        "SELECT project_id, id, created_at FROM document"
    )

    op.create_table(
        "category",
        sa.Column("id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("name", sa.String(), nullable=False),
        sa.Column("parent_id", postgresql.UUID(as_uuid=True), nullable=True),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.ForeignKeyConstraint(["parent_id"], ["category.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
    )
    # Unique among siblings, ignoring case: NULL parents need their own index,
    # since NULLs never collide in a plain unique index.
    op.create_index(
        "category_top_level_name",
        "category",
        [sa.text("lower(name)")],
        unique=True,
        postgresql_where=sa.text("parent_id IS NULL"),
    )
    op.create_index(
        "category_sibling_name",
        "category",
        ["parent_id", sa.text("lower(name)")],
        unique=True,
        postgresql_where=sa.text("parent_id IS NOT NULL"),
    )

    op.create_table(
        "paper_category",
        sa.Column("document_id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("category_id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.ForeignKeyConstraint(["document_id"], ["document.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["category_id"], ["category.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("document_id", "category_id"),
    )

    op.create_table(
        "paper_note",
        sa.Column("document_id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("content", sa.Text(), nullable=False, server_default=""),
        sa.Column(
            "updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.ForeignKeyConstraint(["document_id"], ["document.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("document_id"),
    )

    connection = op.get_bind()
    rows = connection.execute(sa.text("SELECT id, source_filename FROM document")).all()
    for document_id, source_filename in rows:
        path = ORIGINALS_DIR / str(document_id) / f"original{Path(source_filename).suffix}"
        if path.is_file():
            connection.execute(
                sa.text("UPDATE document SET content_sha256 = :hash WHERE id = :id"),
                {"hash": _sha256(path), "id": document_id},
            )


def downgrade() -> None:
    op.drop_table("paper_note")
    op.drop_table("paper_category")
    op.drop_index("category_sibling_name", table_name="category")
    op.drop_index("category_top_level_name", table_name="category")
    op.drop_table("category")
    op.drop_table("project_paper")
    op.drop_index("ix_document_content_sha256", table_name="document")
    op.drop_column("document", "content_sha256")
    op.drop_column("document", "abstract")
    op.drop_column("document", "venue")
