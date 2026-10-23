import enum
import uuid
from datetime import datetime

from sqlalchemy import BigInteger, DateTime, Enum, ForeignKey, Integer, String, Text, func
from sqlalchemy.dialects.postgresql import JSONB, UUID
from sqlalchemy.orm import Mapped, mapped_column

from app.models.base import Base


class IngestionStatus(str, enum.Enum):
    PROCESSING = "processing"
    READY = "ready"
    FAILED = "failed"


class Document(Base):
    """A single uploaded paper in the researcher's persistent library.

    See specs/002-document-ingestion-explainer/data-model.md for the field-level
    spec this mirrors, and specs/001-agentic-research-platform/data-model.md for
    the platform-wide entity this narrows.
    """

    __tablename__ = "document"

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    project_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("project.id"), nullable=False, index=True
    )
    title: Mapped[str] = mapped_column(String, nullable=False)
    source_filename: Mapped[str] = mapped_column(String, nullable=False)
    file_size_bytes: Mapped[int] = mapped_column(BigInteger, nullable=False)
    page_count: Mapped[int] = mapped_column(Integer, nullable=False)
    ingestion_status: Mapped[IngestionStatus] = mapped_column(
        Enum(
            IngestionStatus,
            name="ingestion_status",
            values_callable=lambda enum_cls: [member.value for member in enum_cls],
        ),
        nullable=False,
        default=IngestionStatus.PROCESSING,
    )
    ingestion_error: Mapped[str | None] = mapped_column(Text, nullable=True)
    normalized_markdown_path: Mapped[str | None] = mapped_column(String, nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
    last_opened_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    # Where an imported paper came from, for the duplicate check
    # (specs/009-arxiv-doi-import, FR-011): the arXiv id without its version,
    # and the DOI lower-cased. Either, both (a DOI whose arXiv preprint is
    # known) or neither (an uploaded file) may be set.
    arxiv_id: Mapped[str | None] = mapped_column(String, nullable=True)
    doi: Mapped[str | None] = mapped_column(String, nullable=True)
    # For author-year citations (specs/011-author-year-citations, FR-005):
    # [{"family", "given"} | {"name"}, ...] in the paper's order. NULL until
    # known (never looked up or entered); [] when looked up with none listed.
    authors: Mapped[list | None] = mapped_column(JSONB, nullable=True)
    year: Mapped[int | None] = mapped_column(Integer, nullable=True)
    # Paper details for the library (specs/014-paper-library, FR-012), from
    # arXiv or Crossref on import, or entered.
    venue: Mapped[str | None] = mapped_column(String, nullable=True)
    abstract: Mapped[str | None] = mapped_column(Text, nullable=True)
    # SHA-256 of the original file, for the library-wide duplicate check
    # (FR-003). NULL for a paper whose file wasn't found when backfilling.
    content_sha256: Mapped[str | None] = mapped_column(String, nullable=True, index=True)
