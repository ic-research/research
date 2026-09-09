import uuid
from datetime import datetime, timezone
from pathlib import Path

from fastapi import APIRouter, Depends, HTTPException, UploadFile
from fastapi.responses import FileResponse, JSONResponse
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import get_settings
from app.db.redis import get_arq_pool
from app.db.session import get_session
from app.models.document import Document, IngestionStatus
from app.models.schemas import DocumentDetail, DocumentStatus, DocumentSummary, NotReadyError

router = APIRouter()

_SUPPORTED_EXTENSIONS = (".pdf", ".docx")
_ORIGINALS_DIR = Path("data/documents")


def original_file_path(document_id: uuid.UUID, source_filename: str) -> Path:
    """Deterministic storage path for the originally uploaded bytes, so the
    viewer (Story 2) can be served the real PDF/Docx without a DB column for it."""
    ext = Path(source_filename).suffix
    return _ORIGINALS_DIR / str(document_id) / f"original{ext}"


async def enqueue_ingestion_job(document_id: uuid.UUID, file_bytes: bytes, filename: str) -> None:
    pool = await get_arq_pool()
    await pool.enqueue_job("run_ingestion", str(document_id), file_bytes, filename)


@router.post("", status_code=201, response_model=DocumentSummary)
async def upload_document(
    file: UploadFile,
    session: AsyncSession = Depends(get_session),
):
    settings = get_settings()
    filename = file.filename or "upload"

    if not filename.lower().endswith(_SUPPORTED_EXTENSIONS):
        return JSONResponse(
            status_code=422,
            content={
                "error": "unsupported_file_type",
                "message": "Only PDF and Docx files are supported.",
            },
        )

    file_bytes = await file.read()

    if len(file_bytes) > settings.max_document_size_bytes:
        return JSONResponse(
            status_code=422,
            content={
                "error": "file_too_large",
                "message": "Document exceeds the 20MB limit.",
                "limit": "20MB",
            },
        )

    page_count = _estimate_page_count(file_bytes, filename)
    if page_count > settings.max_document_pages:
        return JSONResponse(
            status_code=422,
            content={
                "error": "too_many_pages",
                "message": "Document exceeds the 100-page limit.",
                "limit": settings.max_document_pages,
            },
        )

    document = Document(
        title=filename.rsplit(".", 1)[0],
        source_filename=filename,
        file_size_bytes=len(file_bytes),
        page_count=page_count,
        ingestion_status=IngestionStatus.PROCESSING,
    )
    session.add(document)
    await session.commit()
    await session.refresh(document)

    file_path = original_file_path(document.id, filename)
    file_path.parent.mkdir(parents=True, exist_ok=True)
    file_path.write_bytes(file_bytes)

    await enqueue_ingestion_job(document.id, file_bytes, filename)

    return DocumentSummary(
        id=document.id,
        title=document.title,
        ingestion_status=document.ingestion_status,
        last_opened_at=document.last_opened_at,
    )


def _estimate_page_count(file_bytes: bytes, filename: str) -> int:
    """Cheap page-count check performed before the async parse (FR-001) — full
    parsing (and its own error handling) happens in the ingestion job."""
    if filename.lower().endswith(".pdf"):
        try:
            import fitz

            doc = fitz.open(stream=file_bytes, filetype="pdf")
            count = doc.page_count
            doc.close()
            return count
        except Exception:  # noqa: BLE001 - let the ingestion job report the real parse error
            return 0
    # Docx has no fixed pagination; the ingestion job estimates it after parsing.
    return 0


@router.get("", response_model=list[DocumentSummary])
async def list_documents(session: AsyncSession = Depends(get_session)):
    result = await session.execute(select(Document).order_by(Document.created_at.desc()))
    documents = result.scalars().all()
    return [
        DocumentSummary(
            id=d.id,
            title=d.title,
            ingestion_status=d.ingestion_status,
            last_opened_at=d.last_opened_at,
        )
        for d in documents
    ]


@router.get("/{document_id}")
async def get_document_detail(document_id: uuid.UUID, session: AsyncSession = Depends(get_session)):
    document = await get_document_or_404(session, document_id)

    if document.ingestion_status != IngestionStatus.READY:
        return JSONResponse(
            status_code=409,
            content=NotReadyError(ingestion_status=document.ingestion_status).model_dump(mode="json"),
        )

    document.last_opened_at = datetime.now(timezone.utc)
    await session.commit()
    await session.refresh(document)

    return DocumentDetail(
        id=document.id,
        title=document.title,
        ingestion_status=document.ingestion_status,
        page_count=document.page_count,
        normalized_content_url=f"/api/documents/{document.id}/file",
    )


@router.get("/{document_id}/file")
async def get_document_file(document_id: uuid.UUID, session: AsyncSession = Depends(get_session)):
    """Serves the original uploaded bytes so the PdfViewer (Story 2) can render
    the real document, not just its normalized text."""
    document = await get_document_or_404(session, document_id)

    if document.ingestion_status != IngestionStatus.READY:
        return JSONResponse(
            status_code=409,
            content=NotReadyError(ingestion_status=document.ingestion_status).model_dump(mode="json"),
        )

    file_path = original_file_path(document.id, document.source_filename)
    if not file_path.exists():
        raise HTTPException(status_code=404, detail="Original file not found")

    media_type = "application/pdf" if file_path.suffix == ".pdf" else (
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
    )
    return FileResponse(file_path, media_type=media_type, filename=document.source_filename)


@router.get("/{document_id}/status", response_model=DocumentStatus)
async def get_document_status(document_id: uuid.UUID, session: AsyncSession = Depends(get_session)):
    document = await get_document_or_404(session, document_id)
    return DocumentStatus(
        ingestion_status=document.ingestion_status,
        ingestion_error=document.ingestion_error,
    )


async def get_document_or_404(session: AsyncSession, document_id: uuid.UUID) -> Document:
    document = await session.get(Document, document_id)
    if document is None:
        raise HTTPException(status_code=404, detail="Document not found")
    return document
