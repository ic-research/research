"""Imports from reference managers (specs/015-reference-manager-import,
plan.md decision 8). POST /imports reads an export and plans every entry
before anything is added to the library."""

import hashlib
import json
import uuid
from datetime import UTC, datetime

from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile
from fastapi.responses import JSONResponse
from pydantic import ValidationError
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.session import get_session
from app.imports.files import enqueue_import, entry_file, remove_import_files
from app.imports.parse import ParsedEntry, UnreadableExport, UnsupportedFormat, parse_export
from app.imports.plan import (
    MAX_CATEGORY_NAME,
    MAX_PDF_BYTES,
    ChosenFile,
    EntryPlanned,
    LibraryCategory,
    LibraryPaper,
    plan_categories,
    plan_import,
)
from app.ingestion.pdf_fetch import PDF_SIGNATURE
from app.models.category import Category
from app.models.document import Document
from app.models.library_import import (
    EntryOutcome,
    EntryPlan,
    ImportStatus,
    LibraryImport,
    LibraryImportEntry,
)
from app.models.schemas import (
    ImportCategoryRead,
    ImportCountsRead,
    ImportDetailRead,
    ImportEntryRead,
    ImportFileListed,
    ImportFoldedRead,
    ImportListItemRead,
    ImportProgressRead,
    ImportStart,
    ImportSummaryRead,
)

router = APIRouter()

MAX_EXPORT_BYTES = 25 * 1024 * 1024
MAX_ENTRIES = 10_000


def _refuse(error: str, message: str) -> JSONResponse:
    return JSONResponse(status_code=422, content={"error": error, "message": message})


async def _library(session: AsyncSession) -> tuple[list[LibraryPaper], list[LibraryCategory]]:
    papers = [
        LibraryPaper(d.id, d.title, d.doi, d.arxiv_id, d.content_sha256)
        for d in (await session.execute(select(Document))).scalars().all()
    ]
    categories = [
        LibraryCategory(c.id, c.name, c.parent_id)
        for c in (await session.execute(select(Category))).scalars().all()
    ]
    return papers, categories


@router.post("/imports", status_code=201, response_model=ImportSummaryRead)
async def summarise_import(
    export: UploadFile = File(...),
    manifest: str = Form("[]"),
    session: AsyncSession = Depends(get_session),
):
    """Reads the export and plans each entry (FR-002). Nothing is added to
    the library until the import is started."""
    data = await export.read(MAX_EXPORT_BYTES + 1)
    if len(data) > MAX_EXPORT_BYTES:
        return _refuse(
            "file_too_large", "The export is larger than 25 MB. Export fewer items at a time."
        )
    try:
        files = [ChosenFile(**ImportFileListed(**f).model_dump()) for f in json.loads(manifest)]
    except (json.JSONDecodeError, TypeError, ValidationError):
        return _refuse("invalid_manifest", "The list of chosen files couldn't be read.")

    name = (export.filename or "export").rsplit("/", 1)[-1][:255]
    try:
        parsed = parse_export(name, data)
    except UnreadableExport as exc:
        return _refuse("unreadable", str(exc))
    except UnsupportedFormat as exc:
        return _refuse("unsupported_format", str(exc))
    if not parsed.entries:
        return _refuse("no_entries", "This export has no entries.")
    if len(parsed.entries) > MAX_ENTRIES:
        return _refuse(
            "too_many_entries",
            f"This export has {len(parsed.entries):,} entries; an import takes at most "
            f"{MAX_ENTRIES:,}. Export a collection at a time.",
        )

    papers, categories = await _library(session)
    planned = plan_import(parsed.entries, files, papers, categories)

    library_import = LibraryImport(
        id=uuid.uuid4(),
        source_name=name,
        format=parsed.format.value,
        status=ImportStatus.SUMMARISED.value,
    )
    session.add(library_import)
    ids = [uuid.uuid4() for _ in planned.entries]
    rows = []
    for position, item in enumerate(planned.entries):
        entry = item.entry
        row = LibraryImportEntry(
            id=ids[position],
            import_id=library_import.id,
            position=position,
            key=entry.key,
            title=entry.title,
            details={
                "authors": entry.authors,
                "year": entry.year,
                "venue": entry.venue,
                "abstract": entry.abstract,
                "doi": entry.doi,
                "arxiv_id": entry.arxiv_id,
                "url": entry.url,
            },
            pdf_path=item.pdf.path if item.pdf else None,
            pdf_sha256=item.pdf.sha256 if item.pdf else None,
            collections=entry.collections,
            notes=entry.notes,
            tags=entry.tags,
            plan=item.plan.value,
            plan_reason=item.reason,
            matches_entry_id=ids[item.same_as] if item.same_as is not None else None,
            outcome=EntryOutcome.PENDING.value,
            document_id=item.paper.id if item.paper else None,
        )
        session.add(row)
        rows.append(row)
    await session.commit()
    await session.refresh(library_import)
    return summary(library_import, rows, categories)


def summary(
    library_import: LibraryImport,
    rows: list[LibraryImportEntry],
    categories: list[LibraryCategory],
) -> ImportSummaryRead:
    """The summary, from the stored entries, so a later read gives the same."""
    rows = sorted(rows, key=lambda row: row.position)
    plans = [
        EntryPlanned(ParsedEntry(collections=row.collections, tags=row.tags), EntryPlan(row.plan))
        for row in rows
    ]
    planned = plan_categories(plans, categories)
    counts = {plan.value: 0 for plan in EntryPlan}
    for row in rows:
        counts[row.plan] += 1
    importable = [r for r in rows if r.plan != EntryPlan.CANNOT_IMPORT]
    return ImportSummaryRead(
        id=library_import.id,
        source_name=library_import.source_name,
        format=library_import.format,
        status=library_import.status,
        counts=ImportCountsRead(entries=len(rows), **counts),
        to_process=counts[EntryPlan.EXPORT_PDF] + counts[EntryPlan.FIND_ONLINE],
        categories=[
            ImportCategoryRead(
                name=c.name, parent=c.parent, exists=c.existing_id is not None, papers=c.papers
            )
            for c in planned.categories
        ],
        folded=[ImportFoldedRead(path=path, into=list(into)) for path, into in planned.folded],
        has_folders=planned.has_folders,
        unfiled_entries=sum(1 for r in importable if not r.collections),
        cannot_import=[entry_read(r) for r in rows if r.plan == EntryPlan.CANNOT_IMPORT],
        needed_files=_unique(
            r.pdf_path for r in rows if r.plan == EntryPlan.EXPORT_PDF and r.pdf_path
        ),
    )


def entry_read(row: LibraryImportEntry) -> ImportEntryRead:
    return ImportEntryRead(
        id=row.id,
        position=row.position,
        title=row.title,
        plan=row.plan,
        plan_reason=row.plan_reason,
        outcome=row.outcome,
        outcome_reason=row.outcome_reason,
        document_id=row.document_id,
        doi=(row.details or {}).get("doi"),
        arxiv_id=(row.details or {}).get("arxiv_id"),
    )


def _unique(paths) -> list[str]:
    seen, out = set(), []
    for path in paths:
        if path not in seen:
            seen.add(path)
            out.append(path)
    return out


async def import_rows(session: AsyncSession, import_id: uuid.UUID) -> list[LibraryImportEntry]:
    """One import's entries, in file order. Filtered in SQL (an import can
    have 10,000) and again in Python, as the fake session ignores WHERE."""
    result = await session.execute(
        select(LibraryImportEntry).where(LibraryImportEntry.import_id == import_id)
    )
    rows = [row for row in result.scalars().all() if row.import_id == import_id]
    return sorted(rows, key=lambda row: row.position)


async def get_import_or_404(session: AsyncSession, import_id: uuid.UUID) -> LibraryImport:
    library_import = await session.get(LibraryImport, import_id)
    if library_import is None:
        raise HTTPException(status_code=404, detail="Import not found")
    return library_import


def _conflict(error: str, message: str) -> JSONResponse:
    return JSONResponse(status_code=409, content={"error": error, "message": message})


def progress_of(rows: list[LibraryImportEntry]) -> ImportProgressRead:
    counts = {outcome.value: 0 for outcome in EntryOutcome}
    for row in rows:
        counts[row.outcome] += 1
    return ImportProgressRead(**counts)


async def detail(session: AsyncSession, library_import: LibraryImport) -> ImportDetailRead:
    rows = await import_rows(session, library_import.id)
    _, categories = await _library(session)
    return ImportDetailRead(
        **summary(library_import, rows, categories).model_dump(),
        created_at=library_import.created_at,
        started_at=library_import.started_at,
        finished_at=library_import.finished_at,
        unfiled_target=library_import.unfiled_target,
        progress=progress_of(rows),
        entries=[entry_read(row) for row in rows],
    )


@router.put("/imports/{import_id}/files")
async def upload_import_file(
    import_id: uuid.UUID,
    path: str = Form(...),
    file: UploadFile = File(...),
    session: AsyncSession = Depends(get_session),
):
    """One PDF the summary asked for, checked against what the browser listed."""
    library_import = await get_import_or_404(session, import_id)
    if library_import.status != ImportStatus.SUMMARISED:
        return _conflict("not_summarised", "This import has already started.")
    rows = await import_rows(session, import_id)
    wanting = [r for r in rows if r.plan == EntryPlan.EXPORT_PDF and r.pdf_path == path]
    if not wanting:
        return _refuse("not_needed", "This file isn't one the import needs.")
    data = await file.read(MAX_PDF_BYTES + 1)
    if len(data) > MAX_PDF_BYTES:
        return _refuse("file_too_large", "This PDF is larger than 20 MB, the most a paper can be.")
    if not data.startswith(PDF_SIGNATURE):
        return _refuse("not_a_pdf", "This file isn't a PDF.")
    if hashlib.sha256(data).hexdigest() != wanting[0].pdf_sha256:
        return _refuse(
            "file_changed",
            "This isn't the file that was listed: it may have changed since. "
            "Choose the folder again.",
        )
    for row in wanting:
        target = entry_file(import_id, row.id)
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(data)
    remaining = {
        r.pdf_path
        for r in rows
        if r.plan == EntryPlan.EXPORT_PDF and not entry_file(import_id, r.id).is_file()
    }
    return {"path": path, "remaining": len(remaining)}


async def _clean_target(session: AsyncSession, raw: dict | None) -> dict | None | JSONResponse:
    if raw is None:
        return None
    if set(raw) == {"category_id"}:
        try:
            category_id = uuid.UUID(str(raw["category_id"]))
        except ValueError:
            category_id = None
        if category_id is None or await session.get(Category, category_id) is None:
            return _refuse("invalid_target", "That category no longer exists.")
        return {"category_id": str(category_id)}
    if set(raw) == {"new_category"}:
        name = " ".join(str(raw["new_category"] or "").split())
        if not name or len(name) > MAX_CATEGORY_NAME:
            return _refuse(
                "invalid_target", "Give the new category a name of up to 100 characters."
            )
        return {"new_category": name}
    return _refuse("invalid_target", "Choose a category, name a new one, or leave them unfiled.")


@router.post("/imports/{import_id}/start", response_model=ImportDetailRead)
async def start_import(
    import_id: uuid.UUID, body: ImportStart, session: AsyncSession = Depends(get_session)
):
    """Starts the import in the background (FR-009). Entries that can't be
    imported are settled now; a PDF that wasn't uploaded falls back to a free
    copy when the entry has an identifier."""
    library_import = await get_import_or_404(session, import_id)
    if library_import.status != ImportStatus.SUMMARISED:
        return _conflict("not_summarised", "This import has already started.")
    target = await _clean_target(session, body.unfiled_target)
    if isinstance(target, JSONResponse):
        return target

    now = datetime.now(UTC)
    for row in await import_rows(session, import_id):
        if row.plan == EntryPlan.CANNOT_IMPORT:
            row.outcome = EntryOutcome.NOT_IMPORTED.value
            row.outcome_reason = row.plan_reason
            row.finished_at = now
        elif row.plan == EntryPlan.EXPORT_PDF and not entry_file(import_id, row.id).is_file():
            details = row.details or {}
            row.pdf_path = None
            if details.get("doi") or details.get("arxiv_id"):
                row.plan = EntryPlan.FIND_ONLINE.value
                row.plan_reason = "Its PDF wasn't uploaded: a free copy will be looked for."
            else:
                row.outcome = EntryOutcome.NOT_IMPORTED.value
                row.outcome_reason = (
                    "Its PDF wasn't uploaded, and there's no DOI or arXiv ID to find one."
                )
                row.finished_at = now
    library_import.status = ImportStatus.RUNNING.value
    library_import.started_at = now
    library_import.unfiled_target = target
    await session.commit()
    await enqueue_import(library_import.id)
    return await detail(session, library_import)


@router.post("/imports/{import_id}/cancel", response_model=ImportDetailRead)
async def cancel_import(import_id: uuid.UUID, session: AsyncSession = Depends(get_session)):
    """Stops entries not yet started; papers already added stay. A running
    import stops before its next entry (the job checks)."""
    library_import = await get_import_or_404(session, import_id)
    if library_import.status in (ImportStatus.FINISHED, ImportStatus.CANCELLED):
        return _conflict("already_finished", "This import has already finished.")
    was_running = library_import.status == ImportStatus.RUNNING
    now = datetime.now(UTC)
    for row in await import_rows(session, import_id):
        if row.outcome == EntryOutcome.PENDING:
            row.outcome = EntryOutcome.NOT_STARTED.value
            row.finished_at = now
    library_import.status = ImportStatus.CANCELLED.value
    library_import.finished_at = now
    await session.commit()
    if not was_running:
        # A running import's job removes them, after the entry it's on.
        remove_import_files(import_id)
    return await detail(session, library_import)


@router.get("/imports", response_model=list[ImportListItemRead])
async def list_imports(session: AsyncSession = Depends(get_session)):
    imports = (await session.execute(select(LibraryImport))).scalars().all()
    items = []
    for library_import in sorted(imports, key=lambda i: i.created_at, reverse=True):
        rows = await import_rows(session, library_import.id)
        items.append(
            ImportListItemRead(
                id=library_import.id,
                source_name=library_import.source_name,
                format=library_import.format,
                status=library_import.status,
                created_at=library_import.created_at,
                started_at=library_import.started_at,
                finished_at=library_import.finished_at,
                entries=len(rows),
                progress=progress_of(rows),
            )
        )
    return items


@router.get("/imports/{import_id}", response_model=ImportDetailRead)
async def get_import(import_id: uuid.UUID, session: AsyncSession = Depends(get_session)):
    return await detail(session, await get_import_or_404(session, import_id))
