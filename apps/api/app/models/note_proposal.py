import uuid
from datetime import datetime

from sqlalchemy import DateTime, ForeignKey, Integer, Text, func
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.orm import Mapped, mapped_column

from app.models.base import Base


class NoteProposal(Base):
    """The note's single pending AI suggestion, if any (FR-006-FR-010).

    note_id is both the PK and FK, enforcing the 1:0..1 relationship to Note
    structurally — at most one proposal can exist per note (data-model.md).
    """

    __tablename__ = "note_proposal"

    note_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("note.id"), primary_key=True
    )
    selected_passage: Mapped[str] = mapped_column(Text, nullable=False)
    selection_start: Mapped[int] = mapped_column(Integer, nullable=False)
    selection_end: Mapped[int] = mapped_column(Integer, nullable=False)
    suggestion: Mapped[str] = mapped_column(Text, nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
