"""Imports from reference managers (specs/015-reference-manager-import,
plan.md decision 8). POST /imports reads an export and plans every entry
before anything is added to the library."""

import json
import uuid

from fastapi import APIRouter, Depends, File, Form, UploadFile
from fastapi.responses import JSONResponse
from pydantic import ValidationError
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.lookups import rows_for
from app.db.session import get_session
from app.imports.parse import ParsedEntry, UnreadableExport, UnsupportedFormat, parse_export
from app.imports.plan import (
    ChosenFile,
    EntryPlanned,
    LibraryCategory,
    LibraryPaper,
    plan_categories,
    plan_import,
)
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
    ImportEntryRead,
    ImportFileListed,
    ImportFoldedRead,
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
    return await rows_for(session, LibraryImportEntry, "import_id", import_id)
