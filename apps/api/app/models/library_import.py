import enum
import uuid
from datetime import datetime

from sqlalchemy import DateTime, ForeignKey, Index, Integer, String, Text, func, text
from sqlalchemy.dialects.postgresql import JSONB, UUID
from sqlalchemy.orm import Mapped, mapped_column

from app.models.base import Base


class ImportFormat(enum.StrEnum):
    BIBTEX = "bibtex"
    RIS = "ris"
    ZOTERO_RDF = "zotero_rdf"


class ImportStatus(enum.StrEnum):
    # Read and planned; nothing added yet.
    SUMMARISED = "summarised"
    RUNNING = "running"
    FINISHED = "finished"
    CANCELLED = "cancelled"


class EntryPlan(enum.StrEnum):
    """What the summary expects to happen to an entry (plan.md, decision 3)."""

    EXPORT_PDF = "export_pdf"
    FIND_ONLINE = "find_online"
    MATCHES_LIBRARY = "matches_library"
    MATCHES_ENTRY = "matches_entry"
    CANNOT_IMPORT = "cannot_import"


class EntryOutcome(enum.StrEnum):
    PENDING = "pending"
    # A new library paper.
    IMPORTED = "imported"
    # An existing paper, already in the library or added by an earlier entry.
    MATCHED = "matched"
    NOT_IMPORTED = "not_imported"
    # The import was cancelled before this entry.
    NOT_STARTED = "not_started"


class LibraryImport(Base):
    """One import of a reference manager's export into the library
    (specs/015-reference-manager-import): summarised before anything is
    added, run in the background, and kept as a report."""

    __tablename__ = "library_import"

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    # The export file's name, as chosen: "My Library.bib".
    source_name: Mapped[str] = mapped_column(String, nullable=False)
    format: Mapped[str] = mapped_column(String, nullable=False)
    status: Mapped[str] = mapped_column(String, nullable=False)
    # Where entries in no collection go: {"category_id": ...},
    # {"new_category": name}, or null to leave them unfiled.
    unfiled_target: Mapped[dict | None] = mapped_column(JSONB, nullable=True)
    # The categories this import made (not those it reused), as id strings.
    # Kept so that, at the end, any still empty are removed, even after a
    # restart (a paper planned for one may never have come).
    made_category_ids: Mapped[list] = mapped_column(
        JSONB, nullable=False, default=list, server_default=text("'[]'::jsonb")
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
    started_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    finished_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class LibraryImportEntry(Base):
    """One record of an export: its details as read, its PDF, collections,
    notes and tags, what the summary planned, and what happened."""

    __tablename__ = "library_import_entry"
    __table_args__ = (
        Index("ix_library_import_entry_position", "import_id", "position"),
        Index("ix_library_import_entry_outcome", "import_id", "outcome"),
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    import_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("library_import.id", ondelete="CASCADE"), nullable=False
    )
    # Its order in the export file.
    position: Mapped[int] = mapped_column(Integer, nullable=False)
    # The BibTeX key, RIS ID or RDF resource, where there is one.
    key: Mapped[str | None] = mapped_column(String, nullable=True)
    title: Mapped[str | None] = mapped_column(Text, nullable=True)
    # authors, year, venue, abstract, doi, arxiv_id, url: as read.
    details: Mapped[dict] = mapped_column(JSONB, nullable=False, default=dict)
    # The PDF's path relative to the export, and its SHA-256 from the manifest.
    pdf_path: Mapped[str | None] = mapped_column(Text, nullable=True)
    pdf_sha256: Mapped[str | None] = mapped_column(String, nullable=True)
    # Each collection the entry was in, as its path of names.
    collections: Mapped[list] = mapped_column(JSONB, nullable=False, default=list)
    notes: Mapped[list] = mapped_column(JSONB, nullable=False, default=list)
    tags: Mapped[list] = mapped_column(JSONB, nullable=False, default=list)
    plan: Mapped[str] = mapped_column(String, nullable=False)
    plan_reason: Mapped[str | None] = mapped_column(Text, nullable=True)
    # For matches_entry: the earlier entry that's the same paper.
    matches_entry_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("library_import_entry.id", ondelete="SET NULL"),
        nullable=True,
    )
    outcome: Mapped[str] = mapped_column(String, nullable=False)
    outcome_reason: Mapped[str | None] = mapped_column(Text, nullable=True)
    # The paper it became or matched; cleared if that paper is deleted.
    document_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("document.id", ondelete="SET NULL"), nullable=True
    )
    finished_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
