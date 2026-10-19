import enum
import uuid
from datetime import datetime

from sqlalchemy import (
    Boolean,
    DateTime,
    Float,
    ForeignKey,
    Index,
    Integer,
    String,
    Text,
    UniqueConstraint,
    func,
    text,
)
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.orm import Mapped, mapped_column

from app.models.base import Base


class IndexStatus(str, enum.Enum):
    READY = "ready"
    BUILDING = "building"
    FAILED = "failed"
    CANCELLED = "cancelled"


class EmbeddingIndex(Base):
    """The vectors for one embedding model, in their own Qdrant collection
    (specs/013-bedrock-models, FR-011). Exactly one index is active: the one
    ingestion, Chat retrieval and meaning search use. A new model's index is
    built in the background and becomes active only when it's complete."""

    __tablename__ = "embedding_index"
    __table_args__ = (
        UniqueConstraint("provider", "model_name"),
        Index("embedding_index_one_active", "active", unique=True, postgresql_where=text("active")),
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    provider: Mapped[str] = mapped_column(String, nullable=False)
    model_name: Mapped[str] = mapped_column(String, nullable=False)
    collection: Mapped[str] = mapped_column(String, nullable=False, unique=True)
    # Known once the first vector is written.
    dimension: Mapped[int | None] = mapped_column(Integer, nullable=True)
    status: Mapped[str] = mapped_column(String, nullable=False)
    active: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    documents_total: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    documents_done: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    # Why a build stopped, for Settings to show.
    error: Mapped[str | None] = mapped_column(Text, nullable=True)
    # Meaning search's score floor for this model (spec 010's cut-off, per model).
    similarity_cutoff: Mapped[float] = mapped_column(Float, nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now(), nullable=False
    )


class EmbeddingIndexDocument(Base):
    """A paper whose passages are in an index. What makes a build resumable,
    and an index current: it holds every ready paper."""

    __tablename__ = "embedding_index_document"

    index_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("embedding_index.id", ondelete="CASCADE"),
        primary_key=True,
    )
    document_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("document.id", ondelete="CASCADE"),
        primary_key=True,
    )
