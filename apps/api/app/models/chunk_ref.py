import uuid

from sqlalchemy import ForeignKey, Integer, String, Text
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.orm import Mapped, mapped_column


from app.models.base import Base


class ChunkRef(Base):
    """Postgres mirror of a chunk embedded in Qdrant (id == the Qdrant point id),
    kept so citations/debugging don't require a Qdrant round-trip for text.
    See specs/001-agentic-research-platform/research.md §3 for the retrieval design
    this supports.
    """

    __tablename__ = "chunk_ref"

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    document_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("document.id"), nullable=False, index=True
    )
    chunk_index: Mapped[int] = mapped_column(Integer, nullable=False)
    text: Mapped[str] = mapped_column(Text, nullable=False)
    source_locator: Mapped[str] = mapped_column(String, nullable=False)
