import uuid
from datetime import datetime

from pydantic import BaseModel

from app.models.chat_turn import ChatTurnStatus
from app.models.document import IngestionStatus


class DocumentSummary(BaseModel):
    """GET /api/documents list item and the POST /api/documents response body."""

    id: uuid.UUID
    title: str
    ingestion_status: IngestionStatus
    last_opened_at: datetime | None = None


class DocumentDetail(BaseModel):
    """GET /api/documents/{id} response body."""

    id: uuid.UUID
    title: str
    ingestion_status: IngestionStatus
    page_count: int
    normalized_content_url: str | None = None


class DocumentStatus(BaseModel):
    """GET /api/documents/{id}/status response body."""

    ingestion_status: IngestionStatus
    ingestion_error: str | None = None


class UploadRejected(BaseModel):
    """422 response body for an oversized/too-long upload."""

    error: str
    message: str
    limit: str | int


class NotReadyError(BaseModel):
    """409 response body when an action targets a non-ready document."""

    error: str = "not_ready"
    ingestion_status: IngestionStatus | None = None


class ChatRequest(BaseModel):
    """POST /api/documents/{id}/chat request body."""

    question: str
    selected_text: str | None = None


class ChatTurnRead(BaseModel):
    """One row of GET /api/documents/{id}/chat history."""

    id: uuid.UUID
    question: str
    selected_text: str | None
    answer: str | None
    status: ChatTurnStatus
    cited_chunk_ids: list[uuid.UUID]
    created_at: datetime


class NoteProposalRead(BaseModel):
    """Embedded in GET .../note, and the response body of POST .../extend."""

    selected_passage: str
    suggestion: str


class NoteRead(BaseModel):
    """GET /api/documents/{id}/note response body."""

    note_id: uuid.UUID
    content: str
    updated_at: datetime
    pending_proposal: NoteProposalRead | None = None


class NotePatch(BaseModel):
    """PATCH /api/notes/{note_id} request body."""

    content: str


class ExtendRequest(BaseModel):
    """POST /api/notes/{note_id}/extend request body."""

    selected_passage: str
    selection_start: int
    selection_end: int


class EmptySelectionError(BaseModel):
    """422 response body when POST .../extend is missing a selection (FR-007)."""

    error: str = "empty_selection"
    message: str = "Select a passage in your note before asking for an extension."


class ExtendFailedError(BaseModel):
    """502 response body when the note-extender agent fails/times out (FR-011)."""

    error: str = "extend_failed"
    message: str
