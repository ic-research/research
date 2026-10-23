import logging
import shutil
import uuid
from datetime import UTC, datetime, timezone
from hashlib import sha256
from pathlib import Path

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, UploadFile
from fastapi.responses import FileResponse, JSONResponse, Response
from pydantic import ValidationError
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.lookups import (
    add_to_project,
    get_document_or_404,
    project_ids_for,
    rows_for,
)
from app.articles.details_lookup import (
    due_for_retry,
    mark_tried,
    paper_lookup_running,
    retry_paper_in_background,
)
from app.config import get_settings
from app.db.qdrant import delete_document_points
from app.db.redis import get_arq_pool
from app.db.session import get_session, get_session_factory
from app.ingestion.arxiv import parse_arxiv_id, unversioned
from app.ingestion.doi import split_doi
from app.ingestion.importer import (
    ImportFailed,
    download_import,
    import_deadline,
    parse_import_reference,
    resolve_import,
    within,
)
from app.models.category import PaperCategory
from app.models.chat_turn import ChatTurn
from app.models.chunk_ref import ChunkRef
from app.models.document import Document, IngestionStatus
from app.models.paper_note import PaperNote
from app.models.pdf_highlight import PdfHighlight
from app.models.project import Project
from app.models.project_paper import ProjectPaper
from app.models.schemas import (
    Author,
    DocumentDetail,
    DocumentDetailsPatch,
    DocumentStatus,
    DocumentSummary,
    HighlightMark,
    HighlightsPut,
    HighlightsRead,
)

router = APIRouter()
logger = logging.getLogger("ic_research.documents")

_SUPPORTED_EXTENSIONS = (".pdf", ".docx")
_ORIGINALS_DIR = Path("data/documents")


def original_file_path(document_id: uuid.UUID, source_filename: str) -> Path:
    """Deterministic storage path for the originally uploaded bytes, so the
    viewer can be served the real PDF/Docx without a DB column for it."""
    ext = Path(source_filename).suffix
    return _ORIGINALS_DIR / str(document_id) / f"original{ext}"


async def enqueue_ingestion_job(document_id: uuid.UUID, file_bytes: bytes, filename: str) -> None:
    pool = await get_arq_pool()
    await pool.enqueue_job("run_ingestion", str(document_id), file_bytes, filename)


def to_summary(document: Document, project_ids: list[uuid.UUID]) -> DocumentSummary:
    return DocumentSummary(
        id=document.id,
        project_ids=project_ids,
        title=document.title,
        ingestion_status=document.ingestion_status,
        last_opened_at=document.last_opened_at,
        authors=document.authors,
        year=document.year,
    )


def to_detail(
    document: Document, project_ids: list[uuid.UUID], category_ids: list[uuid.UUID] | None = None
) -> DocumentDetail:
    return DocumentDetail(
        id=document.id,
        project_ids=project_ids,
        authors=document.authors,
        year=document.year,
        venue=document.venue,
        abstract=document.abstract,
        doi=document.doi,
        arxiv_id=document.arxiv_id,
        created_at=document.created_at,
        category_ids=category_ids or [],
        title=document.title,
        ingestion_status=document.ingestion_status,
        page_count=document.page_count,
        normalized_content_url=f"/api/documents/{document.id}/file",
        ingestion_error=document.ingestion_error,
    )


async def store_and_enqueue(
    session: AsyncSession,
    file_bytes: bytes,
    filename: str,
    title: str,
    project_id: uuid.UUID | None,
    *,
    arxiv_id: str | None = None,
    doi: str | None = None,
    authors: list[dict[str, str]] | None = None,
    year: int | None = None,
    venue: str | None = None,
    abstract: str | None = None,
    content_sha256: str | None = None,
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
        arxiv_id=unversioned(arxiv_id) if arxiv_id else None,
        doi=doi,
        authors=authors,
        year=year,
        venue=venue,
        abstract=abstract,
        content_sha256=content_sha256 or sha256(file_bytes).hexdigest(),
    )
    session.add(document)
    if project_id is not None:
        # Added in a project: in the library and in that project (spec 014).
        await session.flush()
        session.add(ProjectPaper(project_id=project_id, document_id=document.id))
    await session.commit()
    await session.refresh(document)

    file_path = original_file_path(document.id, filename)
    file_path.parent.mkdir(parents=True, exist_ok=True)
    file_path.write_bytes(file_bytes)

    await enqueue_ingestion_job(document.id, file_bytes, filename)
    return to_summary(document, [project_id] if project_id else [])


async def find_duplicate(
    session: AsyncSession,
    arxiv_id: str | None,
    doi: str | None,
    content_sha256: str | None = None,
) -> Document | None:
    """A paper already in the library that is the same paper: by arXiv id
    (any version), by DOI (specs/009-arxiv-doi-import, FR-011), or by
    identical file content (specs/014-paper-library, FR-003)."""
    wanted_arxiv_id = unversioned(arxiv_id) if arxiv_id else None
    for document in (await session.execute(select(Document))).scalars().all():
        if wanted_arxiv_id and document.arxiv_id == wanted_arxiv_id:
            return document
        if doi and document.doi == doi:
            return document
        if content_sha256 and document.content_sha256 == content_sha256:
            return document
    return None


async def answer_duplicate(
    session: AsyncSession, project: Project | None, duplicate: Document
) -> JSONResponse:
    """No copy is ever made (FR-003). From the library: say it's there. From
    a project: add the library's paper to it, unless it's already in it."""
    if project is None:
        return JSONResponse(
            status_code=409,
            content={
                "error": "already_in_library",
                "message": f"\u201c{duplicate.title}\u201d is already in your library.",
                "document_id": str(duplicate.id),
                "title": duplicate.title,
            },
        )
    if not await add_to_project(session, project.id, duplicate.id):
        return already_in_project(duplicate)
    await session.commit()
    summary = to_summary(duplicate, await project_ids_for(session, duplicate.id))
    note = (
        f"\u201c{duplicate.title}\u201d was already in your library, "
        "so it was added to this project."
    )
    return JSONResponse(
        status_code=200,
        content=summary.model_copy(update={"import_note": note}).model_dump(mode="json"),
    )


def already_in_project(document: Document) -> JSONResponse:
    return JSONResponse(
        status_code=409,
        content={
            "error": "already_in_project",
            "message": f"\u201c{document.title}\u201d is already in this project.",
            "document_id": str(document.id),
            "title": document.title,
        },
    )


async def ingest_upload(
    session: AsyncSession,
    project: Project | None,
    file: UploadFile | None,
    url: str | None,
) -> DocumentSummary | JSONResponse:
    """Add a paper from a file or a link, to a project or (without one)
    straight into the library (specs/014-paper-library, FR-002)."""
    has_file = file is not None and bool(file.filename)
    has_url = bool((url or "").strip())
    if has_file and has_url:
        return JSONResponse(
            status_code=422,
            content={
                "error": "invalid_upload",
                "message": "Send a PDF file or a link, not both.",
            },
        )
    if not has_file and not has_url:
        return JSONResponse(
            status_code=422,
            content={
                "error": "invalid_upload",
                "message": "Choose a PDF file, or paste an arXiv link or a DOI.",
            },
        )

    if has_url:
        return await _import_from_reference(session, project, url or "")

    assert file is not None
    filename = file.filename or "upload"
    file_bytes = await file.read()
    digest = sha256(file_bytes).hexdigest()
    duplicate = await find_duplicate(session, None, None, digest)
    if duplicate is not None:
        return await answer_duplicate(session, project, duplicate)
    title = filename.rsplit(".", 1)[0]
    return await store_and_enqueue(
        session,
        file_bytes,
        filename,
        title,
        project.id if project else None,
        content_sha256=digest,
    )


async def _import_from_reference(
    session: AsyncSession, project: Project | None, pasted: str
) -> DocumentSummary | JSONResponse:
    """arXiv or DOI import (specs/009-arxiv-doi-import). The duplicate check
    runs twice, both times before any PDF is downloaded: on what was pasted,
    and again once a DOI lookup has named the paper's arXiv preprint."""
    reference = parse_import_reference(pasted)
    if reference is None:
        return JSONResponse(
            status_code=422,
            content={
                "error": "unsupported_url",
                "message": "Paste an arXiv link or ID, a DOI such as "
                "10.1038/s41586-021-03819-2, a publisher's link that contains its DOI, "
                "or an https link to a PDF.",
            },
        )

    duplicate = await find_duplicate(session, reference.arxiv_id, reference.doi)
    if duplicate is not None:
        return await answer_duplicate(session, project, duplicate)

    deadline = import_deadline()
    try:
        plan = await within(deadline, resolve_import(reference))
        duplicate = await find_duplicate(session, plan.arxiv_id, plan.doi)
        if duplicate is not None:
            return await answer_duplicate(session, project, duplicate)
        paper = await within(deadline, download_import(plan))
    except ImportFailed as exc:
        return JSONResponse(
            status_code=exc.status_code,
            content={"error": exc.error, "message": exc.message, **exc.extra},
        )

    # The same file can come from another link (a PDF link to an arXiv paper).
    digest = sha256(paper.data).hexdigest()
    duplicate = await find_duplicate(session, None, None, digest)
    if duplicate is not None:
        return await answer_duplicate(session, project, duplicate)

    stored = await store_and_enqueue(
        session,
        paper.data,
        paper.filename,
        paper.title,
        project.id if project else None,
        arxiv_id=paper.arxiv_id,
        doi=paper.doi,
        authors=paper.authors,
        year=paper.year,
        venue=paper.venue,
        abstract=paper.abstract,
        content_sha256=digest,
    )
    if isinstance(stored, DocumentSummary) and paper.note:
        return stored.model_copy(update={"import_note": paper.note})
    return stored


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
    return 0


@router.get("/{document_id}")
async def get_document_detail(
    document_id: uuid.UUID,
    background_tasks: BackgroundTasks,
    session: AsyncSession = Depends(get_session),
    session_factory=Depends(get_session_factory),
):
    document = await get_document_or_404(session, document_id)
    document.last_opened_at = datetime.now(timezone.utc)
    await session.commit()
    await session.refresh(document)
    links = await rows_for(session, PaperCategory, "document_id", document.id)
    categories = [row.category_id for row in links]
    detail = to_detail(document, await project_ids_for(session, document.id), categories)
    # Details never looked up (an import from before spec 014, or arXiv
    # throttled at import) are looked up after this response.
    due = due_for_retry([document])
    if due:
        mark_tried(due)
        background_tasks.add_task(retry_paper_in_background, document.id, session_factory)
    if due or paper_lookup_running(document.id):
        detail.lookup_pending = True
    return detail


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


def _to_highlight_mark(row: PdfHighlight) -> HighlightMark:
    return HighlightMark(
        id=row.id,
        page_number=row.page_number,
        boxes=row.boxes,
        color=row.color,
        thickness=row.thickness,
        text=row.text,
    )


# A highlight's text is for listing it, not for reading: whitespace runs
# collapse and a long one is cut (specs/014-paper-library, T013).
MAX_HIGHLIGHT_TEXT = 2000


def _highlight_text(raw: str | None) -> str | None:
    text = " ".join((raw or "").split())
    if len(text) > MAX_HIGHLIGHT_TEXT:
        text = text[: MAX_HIGHLIGHT_TEXT - 1].rstrip() + "\u2026"
    return text or None


@router.get("/{document_id}/highlights", response_model=HighlightsRead)
async def get_highlights(document_id: uuid.UUID, session: AsyncSession = Depends(get_session)):
    await get_document_or_404(session, document_id)
    rows = await rows_for(session, PdfHighlight, "document_id", document_id)
    return HighlightsRead(highlights=[_to_highlight_mark(row) for row in rows])


@router.put("/{document_id}/highlights", response_model=HighlightsRead)
async def put_highlights(
    document_id: uuid.UUID,
    body: HighlightsPut,
    session: AsyncSession = Depends(get_session),
):
    await get_document_or_404(session, document_id)
    for row in await rows_for(session, PdfHighlight, "document_id", document_id):
        await session.delete(row)
    for mark in body.highlights:
        session.add(
            PdfHighlight(
                id=mark.id,
                document_id=document_id,
                page_number=mark.page_number,
                boxes=[box.model_dump() for box in mark.boxes],
                color=mark.color,
                thickness=mark.thickness,
                text=_highlight_text(mark.text),
            )
        )
    await session.commit()
    return HighlightsRead(
        highlights=[
            mark.model_copy(update={"text": _highlight_text(mark.text)}) for mark in body.highlights
        ]
    )


# Edit details limits (specs/011-author-year-citations, plan.md decision 7).
MAX_AUTHORS = 2000
MAX_AUTHOR_NAME = 300
EARLIEST_YEAR = 1000


def _invalid(error: str, message: str) -> JSONResponse:
    return JSONResponse(status_code=422, content={"error": error, "message": message})


def _clean_authors(raw: list) -> list[dict[str, str]] | JSONResponse:
    if len(raw) > MAX_AUTHORS:
        return _invalid("invalid_authors", f"A paper can have at most {MAX_AUTHORS} authors.")
    authors = []
    for entry in raw:
        if not isinstance(entry, dict):
            return _invalid("invalid_authors", "Each author must be a person or an organization.")
        fields = {
            key: " ".join(str(entry.get(key) or "").split()) for key in ("family", "given", "name")
        }
        if any(len(value) > MAX_AUTHOR_NAME for value in fields.values()):
            return _invalid(
                "invalid_authors", f"Author names must be {MAX_AUTHOR_NAME} characters or fewer."
            )
        try:
            author = Author(**{key: value for key, value in fields.items() if value})
        except ValidationError:
            return _invalid(
                "invalid_authors",
                "Each author needs a family name, or the name of an organization.",
            )
        authors.append(author.model_dump(exclude_none=True))
    return authors


@router.patch("/{document_id}", response_model=DocumentSummary)
async def update_document_details(
    document_id: uuid.UUID,
    body: DocumentDetailsPatch,
    session: AsyncSession = Depends(get_session),
):
    """Rename a paper, or set its authors and year by hand (FR-008), or
    its venue, abstract, DOI and arXiv ID (specs/014-paper-library, FR-012)."""
    document = await get_document_or_404(session, document_id)
    sent = body.model_fields_set

    texts: dict[str, str] = {}
    for field, limit in (("venue", 300), ("abstract", 10000)):
        if field in sent:
            value = " ".join((getattr(body, field) or "").split())
            if len(value) > limit:
                return _invalid(f"invalid_{field}", f"Keep the {field} under {limit} characters.")
            texts[field] = value

    identifiers: dict[str, str | None] = {}
    if "doi" in sent:
        raw = (body.doi or "").strip()
        doi = split_doi(raw) if raw else None
        if raw and doi is None:
            return _invalid(
                "invalid_doi", "That isn't a DOI. A DOI looks like 10.1038/nature14539."
            )
        identifiers["doi"] = doi.lower() if doi else None
    if "arxiv_id" in sent:
        raw = (body.arxiv_id or "").strip()
        parsed = parse_arxiv_id(raw) if raw else None
        if raw and parsed is None:
            return _invalid(
                "invalid_arxiv_id", "That isn't an arXiv ID. One looks like 1706.03762."
            )
        identifiers["arxiv_id"] = unversioned(parsed) if parsed else None
    clash = await find_duplicate(session, identifiers.get("arxiv_id"), identifiers.get("doi"))
    if clash is not None and clash.id != document.id:
        return JSONResponse(
            status_code=409,
            content={
                "error": "identifier_in_use",
                "message": (
                    f"\u201c{clash.title}\u201d in your library already has that identifier."
                ),
                "document_id": str(clash.id),
            },
        )

    title = None
    if "title" in sent:
        title = (body.title or "").strip()
        if not title:
            return _invalid("invalid_title", "Name cannot be empty.")
        if len(title) > 200:
            return _invalid("invalid_title", "Name must be 200 characters or fewer.")

    authors = None
    if "authors" in sent:
        # Cleared by hand is "none listed" ([]), never "unknown" (None): an
        # automatic lookup must not overwrite what the researcher set.
        authors = _clean_authors(body.authors or [])
        if isinstance(authors, JSONResponse):
            return authors

    latest_year = datetime.now(UTC).year + 1
    if "year" in sent and body.year is not None and not (
        EARLIEST_YEAR <= body.year <= latest_year
    ):
        return _invalid("invalid_year", f"Year must be between {EARLIEST_YEAR} and {latest_year}.")

    if title is not None:
        document.title = title
    if authors is not None:
        document.authors = authors
    if "year" in sent:
        document.year = body.year
    for field, value in {**texts, **identifiers}.items():
        setattr(document, field, value)
    await session.commit()
    await session.refresh(document)
    return to_summary(document, await project_ids_for(session, document.id))


@router.post("/{document_id}/retry", response_model=DocumentSummary)
async def retry_document(document_id: uuid.UUID, session: AsyncSession = Depends(get_session)):
    """Process a failed paper again from its stored file (specs/014, FR-010)."""
    document = await get_document_or_404(session, document_id)
    if document.ingestion_status != IngestionStatus.FAILED:
        return JSONResponse(
            status_code=409,
            content={"error": "not_failed", "message": "Only a paper that failed can be retried."},
        )
    path = original_file_path(document.id, document.source_filename)
    if not path.is_file():
        return JSONResponse(
            status_code=409,
            content={
                "error": "file_missing",
                "message": "This paper's file is gone, so it can't be processed again. "
                "Delete it and add it again.",
            },
        )
    document.ingestion_status = IngestionStatus.PROCESSING
    document.ingestion_error = None
    await session.commit()
    await session.refresh(document)
    await enqueue_ingestion_job(document.id, path.read_bytes(), document.source_filename)
    return to_summary(document, await project_ids_for(session, document.id))


@router.delete("/{document_id}", status_code=204)
async def delete_document(document_id: uuid.UUID, session: AsyncSession = Depends(get_session)):
    document = await get_document_or_404(session, document_id)
    await delete_document_tree(session, document)
    await session.commit()
    delete_document_points(document_id)  # after the commit: see delete_document_tree
    logger.info("Deleted document %s", document_id)
    return Response(status_code=204)


def _purge_document_files(document: Document) -> None:
    # _ORIGINALS_DIR rather than a literal path, so tests that point it at a
    # temporary folder can't delete from the real one. The ingestion job
    # writes the normalized markdown to the same folder.
    folder = _ORIGINALS_DIR / str(document.id)
    shutil.rmtree(folder, ignore_errors=True)
    if document.normalized_markdown_path:
        Path(document.normalized_markdown_path).unlink(missing_ok=True)
    (_ORIGINALS_DIR / f"{document.id}.md").unlink(missing_ok=True)


async def delete_document_tree(session: AsyncSession, document: Document) -> None:
    """Delete this paper everywhere: files, highlights, chunks, its project
    memberships, categories and notes (specs/014-paper-library, FR-005).

    Projects' notes, chat, and articles stay (FR-014). Chat turns that
    pointed at this paper keep their text; focused_document_id is cleared.

    Its vectors are NOT removed here: the caller removes them with
    delete_document_points() after committing. Removing them before the
    commit let an ingestion job still embedding this paper write its vectors
    in between, leaving orphans that search would find.
    """
    for mark in await rows_for(session, PdfHighlight, "document_id", document.id):
        await session.delete(mark)

    for turn in await rows_for(session, ChatTurn, "focused_document_id", document.id):
        turn.focused_document_id = None

    for chunk in await rows_for(session, ChunkRef, "document_id", document.id):
        await session.delete(chunk)

    # The database cascades these; listed so every session sees them go.
    for model in (ProjectPaper, PaperCategory, PaperNote):
        for row in await rows_for(session, model, "document_id", document.id):
            await session.delete(row)

    _purge_document_files(document)
    await session.delete(document)
