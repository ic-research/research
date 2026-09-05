import uuid
from datetime import datetime

from sqlalchemy import DateTime, ForeignKey, String, func
from sqlalchemy.dialects.postgresql import JSONB, UUID
from sqlalchemy.orm import Mapped, mapped_column

from app.models.base import Base


class Article(Base):
    """The document's single current draft article (FR-001-FR-005).

    `sections` is an ordered JSONB array of {heading, content} objects — a
    section's identity for revision purposes is its array index, not a
    separate id column (data-model.md, research.md §1).
    """

    __tablename__ = "article"

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    document_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("document.id"), nullable=False, unique=True
    )
    title: Mapped[str] = mapped_column(String, nullable=False)
    sections: Mapped[list[dict]] = mapped_column(JSONB, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now(), nullable=False
    )
