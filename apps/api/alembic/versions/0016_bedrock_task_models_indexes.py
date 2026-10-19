"""Bedrock connection, per-task models and embedding indexes
(specs/013-bedrock-models, FR-001/FR-004/FR-010/FR-011).

provider_settings gains the Bedrock key and region, the per-task model
overrides (NULL: every task follows the default, i.e. the existing
chat_provider/chat_model_name, so saved settings behave as before), and
whether the default model reads images. embedding_index records one vector
index per embedding model, at most one of them active; it starts empty and
the current index is adopted on first use (plan.md, decision 8).
embedding_index_document records which papers each index holds.

Revision ID: 0016
Revises: 0015
Create Date: 2026-10-19

"""

from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

revision: str = "0016"
down_revision: Union[str, None] = "0015"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column("provider_settings", sa.Column("bedrock_api_key", sa.Text(), nullable=True))
    op.add_column("provider_settings", sa.Column("bedrock_region", sa.String(), nullable=True))
    op.add_column("provider_settings", sa.Column("task_models", postgresql.JSONB(), nullable=True))
    op.add_column(
        "provider_settings",
        sa.Column("chat_model_accepts_images", sa.Boolean(), nullable=True),
    )

    op.create_table(
        "embedding_index",
        sa.Column("id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("provider", sa.String(), nullable=False),
        sa.Column("model_name", sa.String(), nullable=False),
        sa.Column("collection", sa.String(), nullable=False),
        sa.Column("dimension", sa.Integer(), nullable=True),
        sa.Column("status", sa.String(), nullable=False),
        sa.Column("active", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column("documents_total", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("documents_done", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("error", sa.Text(), nullable=True),
        sa.Column("similarity_cutoff", sa.Float(), nullable=False),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.Column(
            "updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("collection"),
        sa.UniqueConstraint("provider", "model_name"),
    )
    # At most one active index.
    op.create_index(
        "embedding_index_one_active",
        "embedding_index",
        ["active"],
        unique=True,
        postgresql_where=sa.text("active"),
    )

    op.create_table(
        "embedding_index_document",
        sa.Column("index_id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("document_id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.ForeignKeyConstraint(["index_id"], ["embedding_index.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["document_id"], ["document.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("index_id", "document_id"),
    )


def downgrade() -> None:
    op.drop_table("embedding_index_document")
    op.drop_index("embedding_index_one_active", table_name="embedding_index")
    op.drop_table("embedding_index")
    op.drop_column("provider_settings", "chat_model_accepts_images")
    op.drop_column("provider_settings", "task_models")
    op.drop_column("provider_settings", "bedrock_region")
    op.drop_column("provider_settings", "bedrock_api_key")
