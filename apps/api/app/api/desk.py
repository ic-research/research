from datetime import datetime, timezone

from fastapi import APIRouter, Depends
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.lookups import documents_for_project
from app.db.session import get_session
from app.models.article import Article
from app.models.document import Document, IngestionStatus
from app.models.note import Note
from app.models.project import Project
from app.models.schemas import DeskProject, DeskRead

router = APIRouter()


@router.get("/desk", response_model=DeskRead)
async def get_desk(session: AsyncSession = Depends(get_session)):
    """Single round-trip for the home desk: counts plus each project's flags."""
    projects = (await session.execute(select(Project))).scalars().all()
    notes = (await session.execute(select(Note))).scalars().all()
    articles = (await session.execute(select(Article))).scalars().all()

    notes_by_project = {note.project_id: note for note in notes}
    articles_by_project = {article.project_id: article for article in articles}
    now = datetime.now(timezone.utc)

    items: list[DeskProject] = []
    papers = 0
    ready = 0
    notes_started = 0
    articles_drafted = 0

    # The library's papers, each once, wherever they are (specs/014-paper-library).
    library = (await session.execute(select(Document))).scalars().all()
    papers = len(library)
    ready = sum(1 for document in library if document.ingestion_status == IngestionStatus.READY)

    for project in projects:
        documents = await documents_for_project(session, project.id)
        paper_count = len(documents)
        ready_count = sum(1 for document in documents if document.ingestion_status == IngestionStatus.READY)

        note = notes_by_project.get(project.id)
        has_notes = bool(note and note.content.strip())
        if has_notes:
            notes_started += 1

        article = articles_by_project.get(project.id)
        has_article = bool(article and (article.content.strip() or article.title.strip()))
        if has_article:
            articles_drafted += 1

        items.append(
            DeskProject(
                id=project.id,
                title=project.title,
                paper_count=paper_count,
                ready_count=ready_count,
                last_opened_at=project.last_opened_at,
                created_at=project.created_at or now,
                has_notes=has_notes,
                has_article=has_article,
            )
        )

    items.sort(
        key=lambda item: (
            item.last_opened_at.timestamp() if item.last_opened_at else 0,
            item.created_at.timestamp(),
        ),
        reverse=True,
    )

    return DeskRead(
        projects=len(projects),
        papers=papers,
        ready=ready,
        notes_started=notes_started,
        articles_drafted=articles_drafted,
        items=items,
    )
