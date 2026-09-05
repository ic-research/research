"""initial schema: document, chunk_ref, chat_turn

Revision ID: 0001
Revises:
Create Date: 2026-09-05

"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0001"
down_revision: Union[str, None] = None
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    ingestion_status = postgresql.ENUM(
        "processing", "ready", "failed", name="ingestion_status"
    )
    ingestion_status.create(op.get_bind())

    chat_turn_status = postgresql.ENUM(
        "pending", "complete", "failed", name="chat_turn_status"
    )
    chat_turn_status.create(op.get_bind())

    op.create_table(
        "document",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True),
        sa.Column("title", sa.String(), nullable=False),
        sa.Column("source_filename", sa.String(), nullable=False),
        sa.Column("file_size_bytes", sa.BigInteger(), nullable=False),
        sa.Column("page_count", sa.Integer(), nullable=False),
        sa.Column(
            "ingestion_status",
            postgresql.ENUM("processing", "ready", "failed", name="ingestion_status", create_type=False),
            nullable=False,
            server_default="processing",
        ),
        sa.Column("ingestion_error", sa.Text(), nullable=True),
        sa.Column("normalized_markdown_path", sa.String(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.Column("last_opened_at", sa.DateTime(timezone=True), nullable=True),
    )

    op.create_table(
        "chunk_ref",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True),
        sa.Column("document_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("document.id"), nullable=False),
        sa.Column("chunk_index", sa.Integer(), nullable=False),
        sa.Column("text", sa.Text(), nullable=False),
        sa.Column("source_locator", sa.String(), nullable=False),
    )
    op.create_index("ix_chunk_ref_document_id", "chunk_ref", ["document_id"])

    op.create_table(
        "chat_turn",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True),
        sa.Column("document_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("document.id"), nullable=False),
        sa.Column("selected_text", sa.Text(), nullable=True),
        sa.Column("question", sa.Text(), nullable=False),
        sa.Column("answer", sa.Text(), nullable=True),
        sa.Column(
            "status",
            postgresql.ENUM("pending", "complete", "failed", name="chat_turn_status", create_type=False),
            nullable=False,
            server_default="pending",
        ),
        sa.Column("error_message", sa.Text(), nullable=True),
        sa.Column(
            "cited_chunk_ids",
            postgresql.ARRAY(postgresql.UUID(as_uuid=True)),
            nullable=False,
            server_default="{}",
        ),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
    )
    op.create_index("ix_chat_turn_document_id", "chat_turn", ["document_id"])


def downgrade() -> None:
    op.drop_index("ix_chat_turn_document_id", table_name="chat_turn")
    op.drop_table("chat_turn")
    op.drop_index("ix_chunk_ref_document_id", table_name="chunk_ref")
    op.drop_table("chunk_ref")
    op.drop_table("document")
    postgresql.ENUM(name="chat_turn_status").drop(op.get_bind())
    postgresql.ENUM(name="ingestion_status").drop(op.get_bind())
