import uuid
from datetime import datetime

from sqlalchemy import DateTime, ForeignKey, Integer, String, Text, func
from sqlalchemy.dialects.postgresql import JSONB, UUID
from sqlalchemy.orm import Mapped, mapped_column

from app.models.base import Base


class PdfHighlight(Base):
    """One highlighter mark on a document page (percent boxes, color, thickness)."""

    __tablename__ = "pdf_highlight"

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    document_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("document.id"), nullable=False, index=True
    )
    page_number: Mapped[int] = mapped_column(Integer, nullable=False)
    boxes: Mapped[list] = mapped_column(JSONB, nullable=False)
    color: Mapped[str] = mapped_column(String, nullable=False)
    thickness: Mapped[int] = mapped_column(Integer, nullable=False)
    # The text it marks, for the paper's Highlights tab (specs/014-paper-library,
    # T013). None for highlights made before it was kept.
    text: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
