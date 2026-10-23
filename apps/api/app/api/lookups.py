import uuid
from datetime import UTC, datetime

from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.document import Document, IngestionStatus
from app.models.project import Project
from app.models.project_paper import ProjectPaper
from app.models.source_excerpt import SourceExcerpt


async def rows_for(session: AsyncSession, model, attr: str, value) -> list:
    """Python-filter after select(): FakeAsyncSession ignores SQL WHERE."""
    items = (await session.execute(select(model))).scalars().all()
    return [item for item in items if getattr(item, attr, None) == value]


async def first_for(session: AsyncSession, model, attr: str, value):
    matches = await rows_for(session, model, attr, value)
    return matches[0] if matches else None


async def get_project_or_404(session: AsyncSession, project_id: uuid.UUID) -> Project:
    project = await session.get(Project, project_id)
    if project is None:
        raise HTTPException(status_code=404, detail="Project not found")
    return project


async def get_document_or_404(session: AsyncSession, document_id: uuid.UUID) -> Document:
    document = await session.get(Document, document_id)
    if document is None:
        raise HTTPException(status_code=404, detail="Document not found")
    return document


async def documents_for_project(session: AsyncSession, project_id: uuid.UUID) -> list[Document]:
    """A project's papers: the library papers it holds (specs/014-paper-library)."""
    member_ids = {
        row.document_id for row in await rows_for(session, ProjectPaper, "project_id", project_id)
    }
    if not member_ids:
        return []
    documents = (await session.execute(select(Document))).scalars().all()
    return [document for document in documents if document.id in member_ids]


async def project_ids_for(session: AsyncSession, document_id: uuid.UUID) -> list[uuid.UUID]:
    """The projects a paper is in, oldest membership first."""
    rows = await rows_for(session, ProjectPaper, "document_id", document_id)
    return [row.project_id for row in sorted(rows, key=_added)]


async def project_ids_by_document(session: AsyncSession) -> dict[uuid.UUID, list[uuid.UUID]]:
    """Every paper's projects, in one query, for lists."""
    rows = (await session.execute(select(ProjectPaper))).scalars().all()
    by_document: dict[uuid.UUID, list[uuid.UUID]] = {}
    for row in sorted(rows, key=_added):
        by_document.setdefault(row.document_id, []).append(row.project_id)
    return by_document


def _added(row: ProjectPaper):
    return row.added_at or datetime.min.replace(tzinfo=UTC)


async def is_in_project(
    session: AsyncSession, project_id: uuid.UUID, document_id: uuid.UUID
) -> bool:
    return any(
        row.document_id == document_id
        for row in await rows_for(session, ProjectPaper, "project_id", project_id)
    )


async def add_to_project(
    session: AsyncSession, project_id: uuid.UUID, document_id: uuid.UUID
) -> bool:
    """Add a library paper to a project (not committed). False if it was already there."""
    if await is_in_project(session, project_id, document_id):
        return False
    session.add(ProjectPaper(project_id=project_id, document_id=document_id))
    return True


async def remove_from_project(
    session: AsyncSession, project_id: uuid.UUID, document_id: uuid.UUID
) -> bool:
    """Take a paper out of a project only; it stays in the library (not committed)."""
    removed = False
    for row in await rows_for(session, ProjectPaper, "project_id", project_id):
        if row.document_id == document_id:
            await session.delete(row)
            removed = True
    return removed


async def ready_documents_for_project(
    session: AsyncSession, project_id: uuid.UUID
) -> list[Document]:
    return [
        document
        for document in await documents_for_project(session, project_id)
        if document.ingestion_status == IngestionStatus.READY
    ]


async def excerpts_for_project(session: AsyncSession, project_id: uuid.UUID) -> list[SourceExcerpt]:
    return await rows_for(session, SourceExcerpt, "project_id", project_id)
