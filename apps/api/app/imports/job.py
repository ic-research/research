"""Running an import (specs/015-reference-manager-import, plan.md decisions 4
to 7): `run_import` on the arq worker adds each pending entry in file order,
committing each one, so a restart resumes at the first entry still pending.

An entry becomes a library paper through the same path an upload takes
(`store_and_enqueue`), or is matched to the paper already there. Either way
the paper is filed into the import's categories and gets the entry's notes.
"""

import json
import logging
import uuid
from datetime import UTC, datetime
from hashlib import sha256
from pathlib import PurePosixPath

from fastapi.responses import JSONResponse
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.documents import find_duplicate, store_and_enqueue
from app.api.imports import import_rows
from app.imports.files import enqueue_import, entry_file, remove_import_files
from app.imports.parse import ParsedEntry
from app.imports.plan import TAGS_CATEGORY, EntryPlanned, LibraryCategory, fold, plan_categories
from app.ingestion.importer import (
    ImportFailed,
    download_import,
    import_deadline,
    parse_import_reference,
    resolve_import,
    within,
)
from app.models.category import Category, PaperCategory
from app.models.document import Document
from app.models.library_import import (
    EntryOutcome,
    EntryPlan,
    ImportStatus,
    LibraryImport,
    LibraryImportEntry,
)
from app.models.paper_note import PaperNote

logger = logging.getLogger("ic_research.imports")

# (parent name or None, name), lower-cased: a category's place in the tree.
CategoryKey = tuple[str | None, str]


class EntryRefused(Exception):
    """This entry isn't imported; the message says why."""


async def run_import(ctx: dict, import_id: str) -> None:
    from app.ingestion.job import get_session_for_job

    async for session in get_session_for_job():
        await process_import(session, uuid.UUID(import_id))


async def resume_imports(ctx: dict) -> None:
    """The worker's start: imports still running when it stopped are queued
    again (FR-009). Each resumes at its first pending entry."""
    from app.ingestion.job import get_session_for_job

    async for session in get_session_for_job():
        imports = (await session.execute(select(LibraryImport))).scalars().all()
        for library_import in imports:
            if library_import.status == ImportStatus.RUNNING:
                logger.info("Resuming import %s", library_import.id)
                await enqueue_import(library_import.id)
        # An import cancelled while no worker ran never got to tidy up.
        await tidy_categories(session)


async def process_import(session: AsyncSession, import_id: uuid.UUID) -> None:
    library_import = await session.get(LibraryImport, import_id)
    if library_import is None:
        return
    if library_import.status != ImportStatus.RUNNING:
        if library_import.status == ImportStatus.CANCELLED:
            remove_import_files(import_id)
            await tidy_categories(session)
        return

    rows = await import_rows(session, import_id)
    by_id = {row.id: row for row in rows}
    categories = await _ensure_categories(session, library_import, rows)

    for row in rows:
        # Cancelled meanwhile: the route has marked what's left not started.
        await session.refresh(library_import)
        if library_import.status != ImportStatus.RUNNING:
            break
        await session.refresh(row)
        if row.outcome != EntryOutcome.PENDING:
            continue
        row_id = row.id
        try:
            document, outcome = await _add(session, row, by_id)
            row.document_id = document.id
            row.outcome = outcome.value
            await _file(session, library_import, row, document.id, categories)
            await _add_notes(session, library_import, row, document.id)
            # Written here, so the database refusing it fails this entry only.
            await session.flush()
        except EntryRefused as exc:
            row.outcome = EntryOutcome.NOT_IMPORTED.value
            row.outcome_reason = str(exc)
        except Exception:  # noqa: BLE001 - one entry's failure doesn't stop the rest
            logger.exception("Import %s: entry %s failed", import_id, row_id)
            await session.rollback()
            row = await session.get(LibraryImportEntry, row_id)
            row.outcome = EntryOutcome.NOT_IMPORTED.value
            row.outcome_reason = "Something went wrong adding this entry."
        row.finished_at = datetime.now(UTC)
        await session.commit()

    await session.refresh(library_import)
    if library_import.status == ImportStatus.RUNNING:
        library_import.status = ImportStatus.FINISHED.value
        library_import.finished_at = datetime.now(UTC)
        await session.commit()
    remove_import_files(import_id)
    status = library_import.status
    await tidy_categories(session)
    logger.info("Import %s %s", import_id, status)


# --- Adding a paper ------------------------------------------------------------------


async def _add(
    session: AsyncSession, row: LibraryImportEntry, by_id: dict
) -> tuple[Document, EntryOutcome]:
    """The entry's paper: one already in the library, or a new one."""
    details = row.details or {}
    doi, arxiv_id = details.get("doi"), details.get("arxiv_id")

    if row.plan == EntryPlan.MATCHES_ENTRY:
        earlier = by_id.get(row.matches_entry_id)
        if earlier is not None:
            # Expired if an entry failed and the session rolled back since.
            await session.refresh(earlier)
        if earlier is not None and earlier.document_id:
            document = await session.get(Document, earlier.document_id)
            if document is not None:
                return document, EntryOutcome.MATCHED

    # Checked again: the library may have changed since the summary.
    duplicate = await find_duplicate(session, arxiv_id, doi, row.pdf_sha256)
    if duplicate is not None:
        return duplicate, EntryOutcome.MATCHED

    if row.plan == EntryPlan.EXPORT_PDF:
        path = entry_file(row.import_id, row.id)
        if not path.is_file():
            raise EntryRefused("Its PDF wasn't uploaded.")
        data = path.read_bytes()
        name = PurePosixPath((row.pdf_path or "paper.pdf").replace("\\", "/")).name
        return await _store(session, row, data, name, fetched=None), EntryOutcome.IMPORTED

    if doi or arxiv_id:
        return await _store_found_online(session, row, doi, arxiv_id)
    if row.plan in (EntryPlan.MATCHES_LIBRARY, EntryPlan.MATCHES_ENTRY):
        raise EntryRefused(
            "The paper it matched is no longer in your library, and there's no DOI or "
            "arXiv ID to find it."
        )
    raise EntryRefused("No PDF in the export, and no DOI or arXiv ID to find one.")


async def _store_found_online(
    session: AsyncSession, row: LibraryImportEntry, doi: str | None, arxiv_id: str | None
) -> tuple[Document, EntryOutcome]:
    """A free copy, as an arXiv or DOI link finds one (spec 009)."""
    reference = parse_import_reference(arxiv_id or doi)
    if reference is None:
        raise EntryRefused("Its DOI or arXiv ID isn't one a copy can be found from.")
    deadline = import_deadline()
    try:
        plan = await within(deadline, resolve_import(reference))
        duplicate = await find_duplicate(session, plan.arxiv_id, plan.doi)
        if duplicate is not None:
            return duplicate, EntryOutcome.MATCHED
        fetched = await within(deadline, download_import(plan))
    except ImportFailed as exc:
        raise EntryRefused(exc.message) from exc
    duplicate = await find_duplicate(session, None, None, sha256(fetched.data).hexdigest())
    if duplicate is not None:
        return duplicate, EntryOutcome.MATCHED
    document = await _store(session, row, fetched.data, fetched.filename, fetched=fetched)
    return document, EntryOutcome.IMPORTED


async def _store(session: AsyncSession, row, data: bytes, filename: str, fetched) -> Document:
    """Stored and queued for processing like an upload, with the export's
    details first; a fetched copy's fill only what the export lacked, and
    lookups the rest (FR-003)."""
    details = row.details or {}

    def pick(field: str):
        value = details.get(field)
        if value in (None, "", []):
            value = getattr(fetched, field, None) if fetched else None
        return value if value not in ("", []) else None

    stored = await store_and_enqueue(
        session,
        data,
        filename,
        row.title or (fetched.title if fetched else filename),
        None,
        arxiv_id=pick("arxiv_id"),
        doi=pick("doi"),
        authors=pick("authors"),
        year=pick("year"),
        venue=pick("venue"),
        abstract=pick("abstract"),
        content_sha256=sha256(data).hexdigest(),
    )
    if isinstance(stored, JSONResponse):
        raise EntryRefused(json.loads(stored.body).get("message", "This PDF couldn't be added."))
    return await session.get(Document, stored.id)


# --- Categories ---------------------------------------------------------------------------


async def _ensure_categories(
    session: AsyncSession, library_import: LibraryImport, rows: list[LibraryImportEntry]
) -> dict[CategoryKey, uuid.UUID]:
    """Makes the planned categories that don't exist yet, reusing those that
    do (by name, ignoring case, at the same level), and the unfiled target."""
    # Read before any category is made: a clash rolls back, expiring them.
    existing = [
        LibraryCategory(c.id, c.name, c.parent_id)
        for c in (await session.execute(select(Category))).scalars().all()
    ]
    target = library_import.unfiled_target or {}
    planned = plan_categories(
        [
            EntryPlanned(ParsedEntry(collections=r.collections, tags=r.tags), EntryPlan(r.plan))
            for r in rows
        ],
        existing,
    )
    ids: dict[CategoryKey, uuid.UUID] = {}
    for category in planned.categories:  # top-level ones come before their subcategories
        parent_key = (None, category.parent.lower()) if category.parent else None
        key = (category.parent.lower() if category.parent else None, category.name.lower())
        ids[key] = category.existing_id or await _make_category(
            session, library_import, category.name, ids[parent_key] if parent_key else None
        )

    if target.get("category_id"):
        found = await session.get(Category, uuid.UUID(target["category_id"]))
        if found is not None:
            ids[("unfiled", "")] = found.id
    elif target.get("new_category"):
        name = target["new_category"]
        found = next(
            (c for c in existing if c.parent_id is None and c.name.lower() == name.lower()), None
        )
        ids[("unfiled", "")] = (
            found.id if found else await _make_category(session, library_import, name, None)
        )
    await session.commit()
    return ids


async def _make_category(
    session: AsyncSession, library_import: LibraryImport, name: str, parent_id
) -> uuid.UUID:
    category = Category(id=uuid.uuid4(), name=name, parent_id=parent_id)
    session.add(category)
    # Kept with the category, in the same commit: one the import made.
    library_import.made_category_ids = [
        *(library_import.made_category_ids or []),
        str(category.id),
    ]
    try:
        # Each its own commit, so a clash rolls back only this one.
        await session.commit()
    except IntegrityError:
        # Made meanwhile (in the library's side column): use that one. It
        # isn't the import's, so it's never removed for being empty.
        await session.rollback()
        await session.refresh(library_import)
        for found in (await session.execute(select(Category))).scalars().all():
            if found.parent_id == parent_id and found.name.lower() == name.lower():
                return found.id
        raise
    return category.id


async def tidy_categories(session: AsyncSession) -> None:
    """Removes the categories imports made that are still empty: made from
    the plan before each paper was fetched, they stay empty when a paper
    never comes. Only once no import is running, since one still running
    may yet file into a category another made; the last to finish tidies
    for all. A category with papers or subcategories stays, as does any the
    import reused. Afterwards the imports forget what they made, so a
    category emptied by hand later is never removed."""
    imports = (await session.execute(select(LibraryImport))).scalars().all()
    if any(i.status == ImportStatus.RUNNING for i in imports):
        return
    done = [i for i in imports if i.made_category_ids]
    if not done:
        return
    made = {uuid.UUID(id_) for i in done for id_ in i.made_category_ids}
    categories = (await session.execute(select(Category))).scalars().all()
    links = (
        (await session.execute(select(PaperCategory).where(PaperCategory.category_id.in_(made))))
        .scalars()
        .all()
    )
    filed = {link.category_id for link in links if link.category_id in made}
    removed: set[uuid.UUID] = set()
    # Subcategories first, so a parent left with none can go too.
    for category in sorted(categories, key=lambda c: c.parent_id is None):
        if category.id not in made or category.id in filed:
            continue
        if any(c.parent_id == category.id and c.id not in removed for c in categories):
            continue
        await session.delete(category)
        removed.add(category.id)
    for library_import in done:
        library_import.made_category_ids = []
    await session.commit()
    if removed:
        logger.info("Removed %d empty categories made by imports", len(removed))


async def _file(
    session: AsyncSession,
    library_import: LibraryImport,
    row: LibraryImportEntry,
    document_id: uuid.UUID,
    categories: dict[CategoryKey, uuid.UUID],
) -> None:
    wanted: list[uuid.UUID] = []
    for path in row.collections:
        first, second = fold(path)
        if not first:
            continue
        key = (first.lower(), second.lower()) if second else (None, first.lower())
        if key in categories:
            wanted.append(categories[key])
    for tag in row.tags:
        key = (TAGS_CATEGORY.lower(), tag[:100].strip().lower())
        if key in categories:
            wanted.append(categories[key])
    if not row.collections and ("unfiled", "") in categories:
        wanted.append(categories[("unfiled", "")])
    for category_id in dict.fromkeys(wanted):
        if await session.get(PaperCategory, (document_id, category_id)) is None:
            session.add(PaperCategory(document_id=document_id, category_id=category_id))


# --- Notes ---------------------------------------------------------------------------------


def _source_line(library_import: LibraryImport) -> str:
    when = library_import.started_at or datetime.now(UTC)
    return f"From {library_import.source_name} (imported {when.day} {when:%b %Y})"


async def _add_notes(
    session: AsyncSession,
    library_import: LibraryImport,
    row: LibraryImportEntry,
    document_id: uuid.UUID,
) -> None:
    """The entry's notes, at the end of the paper's own, once (FR-007)."""
    if not row.notes:
        return
    body = "\n\n".join(row.notes)
    note = await session.get(PaperNote, document_id)
    if note is not None and body in note.content:
        return
    block = f"{_source_line(library_import)}\n\n{body}\n"
    if note is None:
        session.add(PaperNote(document_id=document_id, content=block))
    else:
        note.content = f"{note.content.rstrip()}\n\n{block}" if note.content.strip() else block
