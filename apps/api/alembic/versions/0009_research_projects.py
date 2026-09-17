"""research projects: project root, re-key note/chat/article, article content.

Revision ID: 0009
Revises: 0008
Create Date: 2026-09-17

"""
from __future__ import annotations

import json
import uuid
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0009"
down_revision: Union[str, None] = "0008"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def _sections_to_content(sections) -> str:
    if isinstance(sections, str):
        try:
            sections = json.loads(sections)
        except json.JSONDecodeError:
            return sections
    blocks: list[str] = []
    for section in sections or []:
        heading = (section.get("heading") or "").strip()
        body = (section.get("content") or "").strip()
        if heading and body:
            blocks.append(f"## {heading}\n\n{body}")
        elif heading:
            blocks.append(f"## {heading}")
        elif body:
            blocks.append(body)
    return "\n\n".join(blocks)


def upgrade() -> None:
    op.create_table(
        "project",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True),
        sa.Column("title", sa.String(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.Column("last_opened_at", sa.DateTime(timezone=True), nullable=True),
    )

    op.add_column("document", sa.Column("project_id", postgresql.UUID(as_uuid=True), nullable=True))
    op.add_column("note", sa.Column("project_id", postgresql.UUID(as_uuid=True), nullable=True))
    op.add_column("article", sa.Column("project_id", postgresql.UUID(as_uuid=True), nullable=True))
    op.add_column("article", sa.Column("content", sa.Text(), nullable=True))
    op.add_column("chat_turn", sa.Column("project_id", postgresql.UUID(as_uuid=True), nullable=True))
    op.add_column(
        "chat_turn",
        sa.Column("focused_document_id", postgresql.UUID(as_uuid=True), nullable=True),
    )

    conn = op.get_bind()
    documents = conn.execute(
        sa.text("SELECT id, title, created_at, last_opened_at FROM document")
    ).fetchall()
    for document in documents:
        project_id = uuid.uuid4()
        conn.execute(
            sa.text(
                """
                INSERT INTO project (id, title, created_at, updated_at, last_opened_at)
                VALUES (:id, :title, :created_at, :created_at, :last_opened_at)
                """
            ),
            {
                "id": project_id,
                "title": document.title,
                "created_at": document.created_at,
                "last_opened_at": document.last_opened_at,
            },
        )
        conn.execute(
            sa.text("UPDATE document SET project_id = :project_id WHERE id = :document_id"),
            {"project_id": project_id, "document_id": document.id},
        )

    conn.execute(
        sa.text(
            """
            UPDATE note
            SET project_id = document.project_id
            FROM document
            WHERE note.document_id = document.id
            """
        )
    )
    conn.execute(
        sa.text(
            """
            UPDATE article
            SET project_id = document.project_id
            FROM document
            WHERE article.document_id = document.id
            """
        )
    )
    conn.execute(
        sa.text(
            """
            UPDATE chat_turn
            SET project_id = document.project_id,
                focused_document_id = chat_turn.document_id
            FROM document
            WHERE chat_turn.document_id = document.id
            """
        )
    )

    articles = conn.execute(sa.text("SELECT id, sections FROM article")).fetchall()
    for article in articles:
        conn.execute(
            sa.text("UPDATE article SET content = :content WHERE id = :id"),
            {"id": article.id, "content": _sections_to_content(article.sections)},
        )

    op.create_table(
        "article_proposal",
        sa.Column("article_id", postgresql.UUID(as_uuid=True), primary_key=True),
        sa.Column("selected_passage", sa.Text(), nullable=False),
        sa.Column("selection_start", sa.Integer(), nullable=False),
        sa.Column("selection_end", sa.Integer(), nullable=False),
        sa.Column("suggestion", sa.Text(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.ForeignKeyConstraint(["article_id"], ["article.id"]),
    )

    op.drop_constraint("note_document_id_key", "note", type_="unique")
    op.drop_constraint("note_document_id_fkey", "note", type_="foreignkey")
    op.drop_column("note", "document_id")
    op.create_foreign_key("note_project_id_fkey", "note", "project", ["project_id"], ["id"])
    op.create_unique_constraint("note_project_id_key", "note", ["project_id"])
    op.alter_column("note", "project_id", nullable=False)

    op.drop_constraint("article_document_id_key", "article", type_="unique")
    op.drop_constraint("article_document_id_fkey", "article", type_="foreignkey")
    op.drop_column("article", "document_id")
    op.drop_column("article", "sections")
    op.create_foreign_key("article_project_id_fkey", "article", "project", ["project_id"], ["id"])
    op.create_unique_constraint("article_project_id_key", "article", ["project_id"])
    op.alter_column("article", "project_id", nullable=False)
    op.alter_column("article", "content", existing_type=sa.Text(), nullable=False, server_default="")

    op.drop_index("ix_chat_turn_document_id", table_name="chat_turn")
    op.drop_constraint("chat_turn_document_id_fkey", "chat_turn", type_="foreignkey")
    op.drop_column("chat_turn", "document_id")
    op.create_foreign_key("chat_turn_project_id_fkey", "chat_turn", "project", ["project_id"], ["id"])
    op.create_foreign_key(
        "chat_turn_focused_document_id_fkey",
        "chat_turn",
        "document",
        ["focused_document_id"],
        ["id"],
        ondelete="SET NULL",
    )
    op.create_index("ix_chat_turn_project_id", "chat_turn", ["project_id"])
    op.alter_column("chat_turn", "project_id", nullable=False)

    op.create_foreign_key("document_project_id_fkey", "document", "project", ["project_id"], ["id"])
    op.create_index("ix_document_project_id", "document", ["project_id"])
    op.alter_column("document", "project_id", nullable=False)


def downgrade() -> None:
    raise NotImplementedError("0009_research_projects cannot be reversed automatically")
