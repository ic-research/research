import uuid
from datetime import datetime

from sqlalchemy import DateTime, ForeignKey, String, Text, func
from sqlalchemy.dialects.postgresql import JSONB, UUID
from sqlalchemy.orm import Mapped, mapped_column

from app.models.base import Base


class Article(Base):
    """The project's single current draft article (FR-010–FR-013).

    `content` is the freeform editor source of truth. Generate-from-notes
    flattens the writer graph's sections into this field.
    """

    __tablename__ = "article"

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    project_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("project.id"), nullable=False, unique=True
    )
    title: Mapped[str] = mapped_column(String, nullable=False, default="")
    content: Mapped[str] = mapped_column(Text, nullable=False, default="")
    # Citations attached by app.articles.citations.attach_citations() after
    # generate/revise (specs/007-citations-references) — [{number,
    # document_id, page, snippet, source_excerpt_id}, ...].
    references: Mapped[list] = mapped_column(JSONB, nullable=False, default=list)
    # How citations are displayed: "numbered" ([1]) or "author_year"
    # ((Vaswani et al., 2017, p. 3)). Presentation only: content and
    # references are the same either way (specs/011-author-year-citations).
    citation_style: Mapped[str] = mapped_column(
        String, nullable=False, default="numbered", server_default="numbered"
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now(), nullable=False
    )
