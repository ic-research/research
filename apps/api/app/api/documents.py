import logging
import shutil
import uuid
from datetime import datetime, timezone
from pathlib import Path

from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile
from fastapi.responses import FileResponse, JSONResponse, Response
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import get_settings
from app.db.qdrant import delete_document_points
from app.db.redis import get_arq_pool
from app.db.session import get_session
from app.ingestion.arxiv import ArxivError, fetch_arxiv_pdf, parse_arxiv_id
from app.models.article import Article
from app.models.chat_turn import ChatTurn
from app.models.chunk_ref import ChunkRef
from app.models.document import Document, IngestionStatus
from app.models.evaluation_report import EvaluationReport
from app.models.note import Note
from app.models.note_proposal import NoteProposal
from app.models.schemas import DocumentDetail, DocumentRename, DocumentStatus, DocumentSummary

router = APIRouter()
logger = logging.getLogger("efficio_research.documents")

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
    file: UploadFile | None = File(default=None),
    url: str | None = Form(default=None),
    session: AsyncSession = Depends(get_session),
):
    has_file = file is not None and bool(file.filename)
    has_url = bool((url or "").strip())
    if has_file and has_url:
        return JSONResponse(
            status_code=422,
            content={
                "error": "invalid_upload",
                "message": "Send a PDF file or an arXiv link, not both.",
            },
        )
    if not has_file and not has_url:
        return JSONResponse(
            status_code=422,
            content={
                "error": "invalid_upload",
                "message": "Choose a PDF file or paste an arXiv link.",
            },
        )

    if has_url:
        arxiv_id = parse_arxiv_id(url or "")
        if arxiv_id is None:
            return JSONResponse(
                status_code=422,
                content={
                    "error": "unsupported_url",
                    "message": "Paste an arXiv abs or pdf link.",
                },
            )
        try:
            file_bytes, title = await fetch_arxiv_pdf(arxiv_id)
        except ArxivError as exc:
            status_code = 422 if exc.error == "file_too_large" else 502
            content: dict = {"error": exc.error, "message": exc.message}
            if exc.error == "file_too_large":
                content["limit"] = "20MB"
            return JSONResponse(status_code=status_code, content=content)
        filename = f"{arxiv_id.replace('/', '_')}.pdf"
        return await _store_and_enqueue(session, file_bytes, filename, title)

    assert file is not None
    filename = file.filename or "upload"
    file_bytes = await file.read()
    title = filename.rsplit(".", 1)[0]
    return await _store_and_enqueue(session, file_bytes, filename, title)


async def _store_and_enqueue(
    session: AsyncSession,
    file_bytes: bytes,
    filename: str,
    title: str,
) -> DocumentSummary | JSONResponse:
    settings = get_settings()
    if not filename.lower().endswith(_SUPPORTED_EXTENSIONS):
        return JSONResponse(
            status_code=422,
            content={
                "error": "unsupported_file_type",
                "message": "Only PDF and Docx files are supported.",
            },
        )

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
        title=title,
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
    document.last_opened_at = datetime.now(timezone.utc)
    await session.commit()
    await session.refresh(document)
    return _to_detail(document)


@router.get("/{document_id}/file")
async def get_document_file(document_id: uuid.UUID, session: AsyncSession = Depends(get_session)):
    """Serves the original uploaded bytes so the PdfViewer can render the paper
    as soon as it is saved — including while the search index is still building."""
    document = await get_document_or_404(session, document_id)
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


def _to_summary(document: Document) -> DocumentSummary:
    return DocumentSummary(
        id=document.id,
        title=document.title,
        ingestion_status=document.ingestion_status,
        last_opened_at=document.last_opened_at,
    )


def _to_detail(document: Document) -> DocumentDetail:
    return DocumentDetail(
        id=document.id,
        title=document.title,
        ingestion_status=document.ingestion_status,
        page_count=document.page_count,
        normalized_content_url=f"/api/documents/{document.id}/file",
        ingestion_error=document.ingestion_error,
    )


@router.patch("/{document_id}", response_model=DocumentSummary)
async def rename_document(
    document_id: uuid.UUID,
    body: DocumentRename,
    session: AsyncSession = Depends(get_session),
):
    document = await get_document_or_404(session, document_id)
    title = body.title.strip()
    if not title:
        return JSONResponse(
            status_code=422,
            content={"error": "invalid_title", "message": "Name cannot be empty."},
        )
    if len(title) > 200:
        return JSONResponse(
            status_code=422,
            content={"error": "invalid_title", "message": "Name must be 200 characters or fewer."},
        )
    document.title = title
    await session.commit()
    await session.refresh(document)
    return _to_summary(document)


@router.delete("/{document_id}", status_code=204)
async def delete_document(document_id: uuid.UUID, session: AsyncSession = Depends(get_session)):
    document = await get_document_or_404(session, document_id)
    await _delete_document_tree(session, document)
    await session.commit()
    logger.info("Deleted document %s", document_id)
    return Response(status_code=204)


async def _rows_for_document(session: AsyncSession, model, document_id: uuid.UUID):
    items = (await session.execute(select(model))).scalars().all()
    return [item for item in items if getattr(item, "document_id", None) == document_id]


def _purge_document_files(document: Document, chat_turns: list[ChatTurn]) -> None:
    folder = Path("data/documents") / str(document.id)
    shutil.rmtree(folder, ignore_errors=True)
    if document.normalized_markdown_path:
        Path(document.normalized_markdown_path).unlink(missing_ok=True)
    (Path("data/documents") / f"{document.id}.md").unlink(missing_ok=True)
    for turn in chat_turns:
        for image in turn.images or []:
            if isinstance(image, dict) and image.get("path"):
                Path(image["path"]).unlink(missing_ok=True)


async def _delete_document_tree(session: AsyncSession, document: Document) -> None:
    """Drop vectors, files, and every row scoped to this paper."""
    delete_document_points(document.id)

    notes = await _rows_for_document(session, Note, document.id)
    for note in notes:
        proposal = await session.get(NoteProposal, note.id)
        if proposal is not None:
            await session.delete(proposal)
        await session.delete(note)

    articles = await _rows_for_document(session, Article, document.id)
    for article in articles:
        report = await session.get(EvaluationReport, article.id)
        if report is not None:
            await session.delete(report)
        await session.delete(article)

    chat_turns = await _rows_for_document(session, ChatTurn, document.id)
    _purge_document_files(document, chat_turns)
    for turn in chat_turns:
        await session.delete(turn)

    for chunk in await _rows_for_document(session, ChunkRef, document.id):
        await session.delete(chunk)

    await session.delete(document)


async def get_document_or_404(session: AsyncSession, document_id: uuid.UUID) -> Document:
    document = await session.get(Document, document_id)
    if document is None:
        raise HTTPException(status_code=404, detail="Document not found")
    return document
