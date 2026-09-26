import uuid

from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.document import Document, IngestionStatus
from app.models.project import Project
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
    return await rows_for(session, Document, "project_id", project_id)


async def ready_documents_for_project(session: AsyncSession, project_id: uuid.UUID) -> list[Document]:
    return [
        document
        for document in await documents_for_project(session, project_id)
        if document.ingestion_status == IngestionStatus.READY
    ]


async def excerpts_for_project(session: AsyncSession, project_id: uuid.UUID) -> list[SourceExcerpt]:
    return await rows_for(session, SourceExcerpt, "project_id", project_id)
